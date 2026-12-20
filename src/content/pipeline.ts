export type Tier = 'instant' | 'perfect';

export interface PipelineJob {
  id: string;
  signature: string;
  tier: Tier;
  text: string;
  lang: string | null;
  /** The chat row this job belongs to (used by the controller for visibility and drop). */
  row?: Element | null;
  /** Pending jobs report false here when their row has left the viewport. */
  isVisible?: () => boolean;
}

export interface PipelineResult {
  id: string;
  ok: boolean;
  text?: string;
  lang?: string;
  note?: string;
  engine?: 'ondevice' | 'cloud' | 'perfect';
  error?: { code: string; message: string; fatal?: boolean; retryAfterMs?: number };
}

export type PipelineRunner = (tier: Tier, jobs: PipelineJob[]) => Promise<PipelineResult[]>;

export interface PipelineOptions {
  runner: PipelineRunner;
  onResult: (job: PipelineJob, result: PipelineResult) => void;
  onStatus?: (status: PipelineStatus) => void;
  maxQueue?: number;
  concurrency?: number;
  maxAttempts?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  perfectWindowMs?: number;
  perfectBatchSize?: number;
  perfectBatchChars?: number;
  instantBatchSize?: number;
  cacheSize?: number;
  now?: () => number;
}

export interface PipelineStats {
  completed: number;
  failed: number;
  dropped: number;
  cached: number;
}

export interface PipelineStatus {
  pending: number;
  active: number;
  parked: number;
  pausedUntil: number;
  stats: PipelineStats;
}

interface Task {
  job: PipelineJob;
  key: string;
  attempts: number;
  enqueuedAt: number;
  waiters: PipelineJob[];
}

const FATAL_CODES = new Set(['auth', 'config', 'unsupported', 'bad-request']);

export class Pipeline {
  private readonly opts: PipelineOptions;
  private readonly maxQueue: number;
  private readonly concurrency: number;
  private readonly maxAttempts: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly perfectWindowMs: number;
  private readonly perfectBatchSize: number;
  private readonly perfectBatchChars: number;
  private readonly instantBatchSize: number;
  private readonly cacheSize: number;
  private readonly now: () => number;

  private queue: Task[] = [];
  private parked: Task[] = [];
  private readonly byKey = new Map<string, Task>();
  private readonly cache = new Map<string, PipelineResult>();
  private active = 0;
  private generation = 0;
  private pausedUntil = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly stats: PipelineStats = { completed: 0, failed: 0, dropped: 0, cached: 0 };

  constructor(options: PipelineOptions) {
    this.opts = options;
    this.maxQueue = options.maxQueue ?? 40;
    this.concurrency = options.concurrency ?? 2;
    this.maxAttempts = options.maxAttempts ?? 2; // one attempt + one retry
    this.baseBackoffMs = options.baseBackoffMs ?? 1000;
    this.maxBackoffMs = options.maxBackoffMs ?? 30_000;
    this.perfectWindowMs = options.perfectWindowMs ?? 300;
    this.perfectBatchSize = options.perfectBatchSize ?? 10;
    this.perfectBatchChars = options.perfectBatchChars ?? 1500;
    this.instantBatchSize = options.instantBatchSize ?? 8;
    this.cacheSize = options.cacheSize ?? 1500;
    this.now = options.now ?? (() => Date.now());
  }

  enqueue(job: PipelineJob): void {
    const key = `${job.tier}|${job.signature}`;

    const cached = this.cacheGet(key);
    if (cached) {
      this.stats.cached += 1;
      this.deliver(job, cached);
      this.emitStatus();
      return;
    }

    const existing = this.byKey.get(key);
    if (existing) {
      existing.waiters.push(job);
      this.emitStatus();
      return;
    }

    while (this.queue.length >= this.maxQueue) {
      // Off-screen work is evicted first; a visible row is only evicted when nothing else is waiting.
      const offscreen = this.queue.findIndex((task) => !!task.job.isVisible && !task.job.isVisible());
      const [victim] = this.queue.splice(offscreen >= 0 ? offscreen : 0, 1);
      if (victim) this.dropTask(victim);
    }

    const task: Task = { job, key, attempts: 0, enqueuedAt: this.now(), waiters: [] };
    this.byKey.set(key, task);
    this.queue.push(task);
    this.pump();
  }

  /**
   * Cancels pending and parked jobs matching the predicate (row left the viewport, removed, etc.).
   * Lists are updated before any result is delivered: a listener may call drop() again (row cleanup
   * does), and delivering from inside the old filter callback re-entered on the same task until the
   * stack overflowed.
   */
  drop(predicate: (job: PipelineJob) => boolean): void {
    const matches = (task: Task): boolean => {
      try {
        return predicate(task.job);
      } catch {
        return false;
      }
    };
    const dropped: Task[] = [];
    const queue: Task[] = [];
    for (const task of this.queue) (matches(task) ? dropped : queue).push(task);
    this.queue = queue;
    const parked: Task[] = [];
    for (const task of this.parked) (matches(task) ? dropped : parked).push(task);
    this.parked = parked;
    for (const task of dropped) this.dropTask(task);
    this.emitStatus();
  }

  /** Re-queues jobs that were parked while their on-device model was not ready. */
  resume(): void {
    if (this.parked.length === 0) return;
    const tasks = this.parked;
    this.parked = [];
    const visible: Task[] = [];
    for (const task of tasks) {
      if (task.job.isVisible && !task.job.isVisible()) this.dropTask(task);
      else visible.push(task);
    }
    if (visible.length === 0) {
      this.emitStatus();
      return;
    }
    this.queue.unshift(...visible);
    this.pump();
  }

  /** Drops everything pending and ignores results from requests already in flight. */
  clear(): void {
    this.generation += 1;
    this.queue = [];
    this.parked = [];
    this.byKey.clear();
    this.pausedUntil = 0;
    this.active = 0;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.emitStatus();
  }

  /** Forgets cached translations (options → "Clear cache"). */
  clearCache(): void {
    this.cache.clear();
  }

  pendingCount(): number {
    return this.queue.length + this.parked.length;
  }

  /** True when nothing is queued, parked or in flight. */
  idle(): boolean {
    return this.queue.length === 0 && this.parked.length === 0 && this.active === 0;
  }

  /** True when a job with this tier and signature is queued, parked or in flight. */
  has(signature: string, tier: Tier): boolean {
    return this.byKey.has(`${tier}|${signature}`);
  }

  getStats(): PipelineStats {
    return { ...this.stats };
  }

  status(): PipelineStatus {
    return {
      pending: this.queue.length,
      active: this.active,
      parked: this.parked.length,
      pausedUntil: this.pausedUntil,
      stats: { ...this.stats },
    };
  }

  private deliver(job: PipelineJob, result: PipelineResult): void {
    this.opts.onResult(job, { ...result, id: job.id });
  }

  private cacheGet(key: string): PipelineResult | undefined {
    const hit = this.cache.get(key);
    if (!hit) return undefined;
    this.cache.delete(key);
    this.cache.set(key, hit);
    return hit;
  }

  private cacheSet(key: string, result: PipelineResult): void {
    this.cache.set(key, result);
    if (this.cache.size > this.cacheSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
  }

  private finishTask(task: Task, result: PipelineResult): void {
    if (this.byKey.get(task.key) === task) this.byKey.delete(task.key);
    this.deliver(task.job, result);
    for (const waiter of task.waiters) this.deliver(waiter, result);
    task.waiters = [];
  }

  private dropTask(task: Task): void {
    this.stats.dropped += 1;
    if (this.byKey.get(task.key) === task) this.byKey.delete(task.key);
    const dropped: PipelineResult = {
      id: task.job.id,
      ok: false,
      error: { code: 'dropped', message: 'dropped' },
    };
    this.deliver(task.job, dropped);
    for (const waiter of task.waiters) this.deliver(waiter, dropped);
    task.waiters = [];
  }

  private pruneInvisible(): void {
    if (this.queue.length === 0) return;
    const dropped: Task[] = [];
    const keep: Task[] = [];
    for (const task of this.queue) {
      (task.job.isVisible && !task.job.isVisible() ? dropped : keep).push(task);
    }
    this.queue = keep;
    for (const task of dropped) this.dropTask(task);
  }

  private handleResults(tasks: Task[], results: PipelineResult[]): void {
    const byId = new Map<string, PipelineResult>();
    for (const result of results) byId.set(result.id, result);

    for (const task of tasks) {
      const result =
        byId.get(task.job.id) ??
        ({
          id: task.job.id,
          ok: false,
          error: { code: 'internal', message: 'missing result' },
        } satisfies PipelineResult);

      if (result.ok) {
        this.stats.completed += 1;
        this.cacheSet(task.key, result);
        this.finishTask(task, result);
        continue;
      }

      const error = result.error ?? { code: 'internal', message: 'unknown error' };

      if (error.code === 'model-not-ready') {
        this.parked.push(task);
        continue;
      }

      const fatal = error.fatal === true || FATAL_CODES.has(error.code);
      if (!fatal) {
        task.attempts += 1;
        if (task.attempts < this.maxAttempts) {
          const delay = Math.min(
            this.maxBackoffMs,
            error.retryAfterMs ?? this.baseBackoffMs * 2 ** (task.attempts - 1),
          );
          this.pausedUntil = Math.max(this.pausedUntil, this.now() + Math.max(0, delay));
          this.queue.unshift(task);
          continue;
        }
      }

      this.stats.failed += 1;
      this.finishTask(task, result);
    }
  }

  private schedulePump(delayMs: number): void {
    if (this.timer !== null) return;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.pump();
      },
      Math.max(0, delayMs),
    );
  }

  private takeInstantBatch(): Task[] {
    const tasks: Task[] = [];
    for (let i = this.queue.length - 1; i >= 0 && tasks.length < this.instantBatchSize; i -= 1) {
      const task = this.queue[i]!;
      if (task.job.tier !== 'instant') continue;
      tasks.push(task);
      this.queue.splice(i, 1);
    }
    return tasks;
  }

  private takePerfectBatch(now: number): Task[] | 'wait' {
    const perfect = this.queue.filter((task) => task.job.tier === 'perfect');
    if (perfect.length === 0) return [];

    const newestFirst = [...perfect].reverse();
    const batch: Task[] = [];
    let chars = 0;
    let oversized = false;

    for (const task of newestFirst) {
      if (batch.length >= this.perfectBatchSize) break;
      const length = task.job.text.length;
      if (batch.length > 0 && chars + length > this.perfectBatchChars) continue;
      batch.push(task);
      chars += length;
      if (length > this.perfectBatchChars) {
        oversized = true;
        break;
      }
      if (chars >= this.perfectBatchChars) break;
    }

    const full = oversized || batch.length >= this.perfectBatchSize || chars >= this.perfectBatchChars;
    const oldest = Math.min(...perfect.map((task) => task.enqueuedAt));

    if (!full && now - oldest < this.perfectWindowMs) {
      this.schedulePump(this.perfectWindowMs - (now - oldest));
      return 'wait';
    }

    const chosen = new Set(batch);
    this.queue = this.queue.filter((task) => !chosen.has(task));
    return batch;
  }

  private fire(tier: Tier, tasks: Task[]): void {
    const generation = this.generation;
    this.active += 1;
    const jobs = tasks.map((task) => task.job);

    let runnerPromise: Promise<PipelineResult[]>;
    try {
      runnerPromise = Promise.resolve(this.opts.runner(tier, jobs));
    } catch (error) {
      runnerPromise = Promise.reject(error);
    }

    runnerPromise
      .then(
        (results) => {
          if (generation !== this.generation) return;
          this.handleResults(tasks, Array.isArray(results) ? results : []);
        },
        (error: unknown) => {
          if (generation !== this.generation) return;
          const message = error instanceof Error ? error.message : String(error);
          this.handleResults(
            tasks,
            tasks.map((task) => ({
              id: task.job.id,
              ok: false,
              error: { code: 'runner', message },
            })),
          );
        },
      )
      .finally(() => {
        if (generation !== this.generation) return;
        this.active -= 1;
        this.pump();
      });
  }

  private pump(): void {
    const now = this.now();

    if (this.pausedUntil > now) {
      this.schedulePump(this.pausedUntil - now);
      this.emitStatus();
      return;
    }
    if (this.pausedUntil !== 0) this.pausedUntil = 0;

    this.pruneInvisible();

    let guard = 0;
    while (this.active < this.concurrency && guard < 64) {
      guard += 1;
      const instant = this.takeInstantBatch();
      if (instant.length > 0) {
        this.fire('instant', instant);
        continue;
      }
      const perfect = this.takePerfectBatch(now);
      if (perfect === 'wait') break;
      if (perfect.length > 0) {
        this.fire('perfect', perfect);
        continue;
      }
      break;
    }

    this.emitStatus();
  }

  private emitStatus(): void {
    this.opts.onStatus?.(this.status());
  }
}
