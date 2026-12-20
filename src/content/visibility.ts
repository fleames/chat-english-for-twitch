export interface VisibilityTracker {
  /** true / false once known, null while the first observation is pending. */
  visible(el: Element): boolean | null;
  watch(el: Element, callback: (visible: boolean) => void): () => void;
  reset(): void;
  destroy(): void;
}

/**
 * Shared IntersectionObserver with a 120px vertical preload margin. Without
 * IntersectionObserver (jsdom, old engines) every row counts as visible.
 */
export function createVisibilityTracker(): VisibilityTracker {
  const Observer = (globalThis as { IntersectionObserver?: typeof IntersectionObserver }).IntersectionObserver;

  if (!Observer) {
    return {
      visible: () => true,
      watch(_el, callback) {
        callback(true);
        return () => {};
      },
      reset() {},
      destroy() {},
    };
  }

  const states = new Map<Element, boolean>();
  const watchers = new Map<Element, Set<(visible: boolean) => void>>();

  const observer = new Observer(
    (entries) => {
      for (const entry of entries) {
        const el = entry.target;
        const visible = entry.isIntersecting;
        states.set(el, visible);
        const callbacks = watchers.get(el);
        if (!callbacks) continue;
        for (const callback of [...callbacks]) callback(visible);
      }
    },
    { root: null, rootMargin: '120px 0px', threshold: 0 },
  );

  return {
    visible(el) {
      return states.has(el) ? states.get(el)! : null;
    },
    watch(el, callback) {
      let set = watchers.get(el);
      if (!set) {
        set = new Set();
        watchers.set(el, set);
        observer.observe(el);
      }
      set.add(callback);
      return () => {
        const current = watchers.get(el);
        if (!current) return;
        current.delete(callback);
        if (current.size === 0) {
          watchers.delete(el);
          states.delete(el);
          observer.unobserve(el);
        }
      };
    },
    reset() {
      observer.disconnect();
      watchers.clear();
      states.clear();
    },
    destroy() {
      observer.disconnect();
      watchers.clear();
      states.clear();
    },
  };
}
