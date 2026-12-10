import { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';

/**
 * Reactive Dexie query for React 19.
 *
 * `dexie-react-hooks` subscribes inside `useMemo`, which React 19 no longer
 * flushes reliably, so live updates silently stop. This hook keeps a single
 * subscription per dependency change and always re-renders on new values.
 */
export function useLive<T>(querier: () => T | Promise<T>, deps: unknown[], initial: T): T {
  const [value, setValue] = useState<T>(initial);
  const querierRef = useRef(querier);
  querierRef.current = querier;

  useEffect(() => {
    let alive = true;
    const subscription = liveQuery(() => querierRef.current()).subscribe({
      next: (next) => {
        if (alive) setValue(next);
      },
      error: (error) => {
        console.error('liveQuery error', error);
      },
    });
    return () => {
      alive = false;
      subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return value;
}
