import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Pipeline,
  type PipelineJob,
  type PipelineResult,
  type PipelineRunner,
  type Tier,
} from '@/content/pipeline';

function job(n: number, overrides: Partial<PipelineJob> = {}): PipelineJob {
  return { id: `j${n}`, signature: `sig${n}`, tier: 'instant', text: `text ${n}`, lang: 'es', ...overrides };
}

function okResult(j: PipelineJob, text = `EN ${j.text}`): PipelineResult {
  return { id: j.id, ok: true, text, engine: j.tier === 'perfect' ? 'perfect' : 'cloud' };
}

function deferredRunner() {
  const calls: Array<{
    tier: Tier;
    jobs: PipelineJob[];
    resolve: (results: PipelineResult[]) => void;
    reject: (error: unknown) => void;
  }> = [];
  const runner: PipelineRunner = (tier, jobs) =>
    new Promise<PipelineResult[]>((resolve, reject) => {
      calls.push({ tier, jobs, resolve, reject });
    });
  return { runner, calls };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Pipeline', () => {
  it('sends the newest instant jobs first, batched', async () => {
    vi.useFakeTimers();
    const { runner, calls } = deferredRunner();
    const results: Array<{ id: string; ok: boolean }> = [];
    const pipeline = new Pipeline({
      runner,
      onResult: (j, r) => results.push({ id: j.id, ok: r.ok }),
      concurrency: 1,
    });

    pipeline.enqueue(job(1));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.tier).toBe('instant');
    expect(calls[0]!.jobs.map((j) => j.id)).toEqual(['j1']);

    pipeline.enqueue(job(2));
    pipeline.enqueue(job(3));
    expect(calls).toHaveLength(1);

    calls[0]!.resolve(calls[0]!.jobs.map((j) => okResult(j)));
    await vi.advanceTimersByTimeAsync(0);

    expect(calls).toHaveLength(2);
    expect(calls[1]!.jobs.map((j) => j.id)).toEqual(['j3', 'j2']);

    calls[1]!.resolve(calls[1]!.jobs.map((j) => okResult(j)));
    await vi.advanceTimersByTimeAsync(0);

    expect(results.map((r) => r.id).sort()).toEqual(['j1', 'j2', 'j3']);
    expect(pipeline.getStats().completed).toBe(3);
  });

  it('caps the pending queue and drops the oldest pending jobs', async () => {
    vi.useFakeTimers();
    const { runner, calls } = deferredRunner();
    const results: PipelineResult[] = [];
    const pipeline = new Pipeline({
      runner,
      onResult: (_j, r) => results.push(r),
      concurrency: 1,
      maxQueue: 3,
    });

    pipeline.enqueue(job(1)); // in flight
    pipeline.enqueue(job(2));
    pipeline.enqueue(job(3));
    pipeline.enqueue(job(4));
    pipeline.enqueue(job(5)); // queue is full → j2 is dropped

    expect(pipeline.pendingCount()).toBe(3);
    const dropped = results.find((r) => r.id === 'j2');
    expect(dropped).toMatchObject({ ok: false, error: { code: 'dropped' } });
    expect(pipeline.getStats().dropped).toBe(1);

    calls[0]!.resolve(calls[0]!.jobs.map((j) => okResult(j)));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.jobs.map((j) => j.id)).toEqual(['j5', 'j4', 'j3']);
    pipeline.clear();
  });

  it('evicts off-screen queued jobs before visible ones when the queue is full', async () => {
    vi.useFakeTimers();
    const { runner } = deferredRunner();
    const results: PipelineResult[] = [];
    const pipeline = new Pipeline({
      runner,
      onResult: (_j, r) => results.push(r),
      concurrency: 1,
      maxQueue: 2,
    });

    pipeline.enqueue(job(1)); // in flight
    pipeline.enqueue(job(2, { isVisible: () => true }));
    pipeline.enqueue(job(3, { isVisible: () => false }));
    pipeline.enqueue(job(4, { isVisible: () => true })); // queue full → j3 (off-screen) goes first

    expect(results.find((r) => r.id === 'j3')).toMatchObject({ ok: false, error: { code: 'dropped' } });
    expect(results.find((r) => r.id === 'j2')).toBeUndefined();
    expect(pipeline.pendingCount()).toBe(2);
    pipeline.clear();
  });

  it('drop() detaches tasks before delivering, so a listener may drop again safely', () => {
    const { runner } = deferredRunner();
    const dropped: string[] = [];
    let reentered = 0;
    const pipeline = new Pipeline({
      runner,
      onResult: (j, r) => {
        if (r.error?.code !== 'dropped') return;
        dropped.push(j.id);
        reentered += 1;
        pipeline.drop((job) => job.row === j.row);
      },
      concurrency: 1,
    });
    const rowA = {} as Element;
    const rowB = {} as Element;
    pipeline.enqueue(job(1, { row: rowA })); // in flight
    pipeline.enqueue(job(2, { row: rowA }));
    pipeline.enqueue(job(3, { row: rowB }));

    pipeline.drop(() => true);

    expect(dropped.sort()).toEqual(['j2', 'j3']);
    expect(reentered).toBe(2);
    expect(pipeline.pendingCount()).toBe(0);
    pipeline.clear();
  });

  it('caches completed translations by tier and signature', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const runner: PipelineRunner = async (_tier, jobs) => {
      calls += 1;
      return jobs.map((j) => okResult(j));
    };
    const results: Array<{ id: string; ok: boolean }> = [];
    const pipeline = new Pipeline({
      runner,
      onResult: (j, r) => results.push({ id: j.id, ok: r.ok }),
    });

    pipeline.enqueue(job(1));
    await vi.advanceTimersByTimeAsync(0);
    pipeline.enqueue(job(1, { id: 'again' }));

    expect(calls).toBe(1);
    expect(results.map((r) => r.id)).toEqual(['j1', 'again']);
    expect(pipeline.getStats().cached).toBe(1);

    // A different tier is not a cache hit.
    pipeline.enqueue(job(1, { id: 'perfect', tier: 'perfect' }));
    await vi.advanceTimersByTimeAsync(300);
    expect(calls).toBe(2);
  });

  it('shares one in-flight translation between identical signatures', async () => {
    vi.useFakeTimers();
    const { runner, calls } = deferredRunner();
    const results: Array<{ id: string; ok: boolean }> = [];
    const pipeline = new Pipeline({
      runner,
      onResult: (j, r) => results.push({ id: j.id, ok: r.ok }),
    });

    pipeline.enqueue(job(1, { id: 'a' }));
    pipeline.enqueue(job(1, { id: 'b' }));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.jobs).toHaveLength(1);

    calls[0]!.resolve([okResult(calls[0]!.jobs[0]!)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(results.map((r) => r.id).sort()).toEqual(['a', 'b']);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  it('retries transient errors with exponential backoff and then succeeds', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const runner: PipelineRunner = async (_tier, jobs) => {
      calls += 1;
      if (calls === 1) {
        return jobs.map((j) => ({ id: j.id, ok: false, error: { code: 'rate-limit', message: 'slow down' } }));
      }
      return jobs.map((j) => okResult(j));
    };
    const results: PipelineResult[] = [];
    const pipeline = new Pipeline({ runner, onResult: (_j, r) => results.push(r) });

    pipeline.enqueue(job(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    expect(results).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(2);
    expect(results[0]).toMatchObject({ id: 'j1', ok: true });
  });

  it('gives up after one retry', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const runner: PipelineRunner = async (_tier, jobs) => {
      calls += 1;
      return jobs.map((j) => ({ id: j.id, ok: false, error: { code: 'server', message: 'boom' } }));
    };
    const results: PipelineResult[] = [];
    const pipeline = new Pipeline({ runner, onResult: (_j, r) => results.push(r) });

    pipeline.enqueue(job(1));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000); // the single retry
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toBe(2);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ ok: false, error: { code: 'server' } });
    expect(pipeline.getStats().failed).toBe(1);
  });

  it('does not retry fatal errors', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const runner: PipelineRunner = async (_tier, jobs) => {
      calls += 1;
      return jobs.map((j) => ({ id: j.id, ok: false, error: { code: 'auth', message: 'bad key', fatal: true } }));
    };
    const results: PipelineResult[] = [];
    const pipeline = new Pipeline({ runner, onResult: (_j, r) => results.push(r) });

    pipeline.enqueue(job(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    expect(results[0]!.error!.code).toBe('auth');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls).toBe(1);
  });

  it('parks jobs whose on-device model is not ready and resumes them later', async () => {
    vi.useFakeTimers();
    let calls = 0;
    let phase = 0;
    const runner: PipelineRunner = async (_tier, jobs) => {
      calls += 1;
      if (phase === 0) {
        return jobs.map((j) => ({ id: j.id, ok: false, error: { code: 'model-not-ready', message: 'click to enable' } }));
      }
      return jobs.map((j) => okResult(j));
    };
    const results: PipelineResult[] = [];
    const pipeline = new Pipeline({ runner, onResult: (_j, r) => results.push(r) });

    pipeline.enqueue(job(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(results).toHaveLength(0);
    expect(pipeline.status().parked).toBe(1);
    expect(pipeline.pendingCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toBe(1);

    phase = 1;
    pipeline.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(2);
    expect(results).toEqual([expect.objectContaining({ id: 'j1', ok: true })]);
    expect(pipeline.status().parked).toBe(0);
  });

  it('drops invisible pending jobs and never sends them', async () => {
    vi.useFakeTimers();
    let visible = false;
    const { runner, calls } = deferredRunner();
    const results: PipelineResult[] = [];
    const pipeline = new Pipeline({ runner, onResult: (_j, r) => results.push(r) });

    pipeline.enqueue(job(1, { isVisible: () => visible }));
    expect(calls).toHaveLength(0);
    expect(results[0]).toMatchObject({ id: 'j1', ok: false, error: { code: 'dropped' } });

    visible = true;
    pipeline.enqueue(job(1, { id: 'retry', isVisible: () => visible }));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.jobs[0]!.id).toBe('retry');
  });

  it('drop() cancels pending jobs by predicate, and they can be queued again', async () => {
    vi.useFakeTimers();
    const { runner, calls } = deferredRunner();
    const results: PipelineResult[] = [];
    const pipeline = new Pipeline({
      runner,
      onResult: (j, r) => results.push({ ...r, id: j.id }),
      concurrency: 1,
    });

    pipeline.enqueue(job(1)); // active
    pipeline.enqueue(job(2)); // pending
    pipeline.drop((j) => j.id === 'j2');
    expect(results.find((r) => r.id === 'j2')?.error?.code).toBe('dropped');

    pipeline.enqueue(job(2, { id: 'j2b' }));
    expect(calls).toHaveLength(1);

    calls[0]!.resolve([okResult(calls[0]!.jobs[0]!)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.jobs.map((j) => j.id)).toEqual(['j2b']);
  });

  it('holds perfect jobs for up to 300 ms and batches them', async () => {
    vi.useFakeTimers();
    const { runner, calls } = deferredRunner();
    const results: PipelineResult[] = [];
    const pipeline = new Pipeline({
      runner,
      onResult: (j, r) => results.push({ ...r, id: j.id }),
    });

    pipeline.enqueue(job(1, { tier: 'perfect' }));
    pipeline.enqueue(job(2, { tier: 'perfect' }));
    expect(calls).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(299);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.tier).toBe('perfect');
    expect(calls[0]!.jobs.map((j) => j.id).sort()).toEqual(['j1', 'j2']);

    calls[0]!.resolve(calls[0]!.jobs.map((j) => okResult(j)));
    await vi.advanceTimersByTimeAsync(0);
    expect(results).toHaveLength(2);
  });

  it('flushes a full perfect batch without waiting', async () => {
    vi.useFakeTimers();
    const { runner, calls } = deferredRunner();
    const pipeline = new Pipeline({ runner, onResult: () => {} });

    for (let i = 0; i < 10; i += 1) pipeline.enqueue(job(i, { tier: 'perfect' }));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.jobs).toHaveLength(10);
  });

  it('sends an over-long perfect job alone and immediately', async () => {
    vi.useFakeTimers();
    const { runner, calls } = deferredRunner();
    const pipeline = new Pipeline({ runner, onResult: () => {} });

    pipeline.enqueue(job(1, { tier: 'perfect', text: 'x'.repeat(2000) }));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.jobs).toHaveLength(1);
    expect(calls[0]!.jobs[0]!.text.length).toBe(2000);
  });

  it('clear() ignores late results from before the reset', async () => {
    vi.useFakeTimers();
    const { runner, calls } = deferredRunner();
    const results: PipelineResult[] = [];
    const pipeline = new Pipeline({ runner, onResult: (_j, r) => results.push(r) });

    pipeline.enqueue(job(1));
    expect(calls).toHaveLength(1);
    pipeline.clear();
    calls[0]!.resolve([okResult(calls[0]!.jobs[0]!)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(results).toHaveLength(0);

    pipeline.enqueue(job(2));
    expect(calls).toHaveLength(2);
  });
});
