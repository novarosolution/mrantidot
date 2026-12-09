import { useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';
import { getMutationVersion } from '@/lib/apiCache';

/**
 * Refetch on focus when the data is older than staleMs (default 30s) — or right away when anything was
 * saved or deleted since the last load (e.g. coming back from an edit screen). Skips the first focus (mount).
 */
export function useStaleFocusRefresh(effect: () => void | Promise<void>, staleMs = 30_000) {
  const lastRun = useRef(0);
  const seenVersion = useRef(0);
  const skippedFirst = useRef(false);
  const effectRef = useRef(effect);
  effectRef.current = effect;

  useFocusEffect(
    useCallback(() => {
      const version = getMutationVersion();
      if (!skippedFirst.current) {
        skippedFirst.current = true;
        lastRun.current = Date.now();
        seenVersion.current = version;
        return;
      }
      const now = Date.now();
      if (version === seenVersion.current && now - lastRun.current < staleMs) return;
      lastRun.current = now;
      seenVersion.current = version;
      void effectRef.current();
    }, [staleMs]),
  );
}
