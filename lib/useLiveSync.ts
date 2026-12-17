"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const LIVE_SYNC_STORAGE_KEY = "alab_live_sync_enabled_v1";
const LIVE_SYNC_TOGGLE_EVENT = "alab:live-sync-toggle";
const LIVE_SYNC_TICK_EVENT = "alab:live-sync-tick";

export function readLiveSyncEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = localStorage.getItem(LIVE_SYNC_STORAGE_KEY);
    if (raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

export function writeLiveSyncEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LIVE_SYNC_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // ignore storage quota errors
  }
  window.dispatchEvent(new CustomEvent<boolean>(LIVE_SYNC_TOGGLE_EVENT, { detail: enabled }));
}

export function emitLiveSyncTick(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<number>(LIVE_SYNC_TICK_EVENT, { detail: Date.now() }));
}

/**
 * Global toggle + last-synced timestamp hook for the top header LIVE pill.
 */
export function useLiveSyncPreference() {
  const [enabled, setEnabledState] = useState<boolean>(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setEnabledState(readLiveSyncEnabled());
    }, 0);

    function onToggle(e: Event) {
      const ce = e as CustomEvent<boolean>;
      if (typeof ce.detail === "boolean") setEnabledState(ce.detail);
      else setEnabledState(readLiveSyncEnabled());
    }
    function onTick(e: Event) {
      const ce = e as CustomEvent<number>;
      setLastSyncedAt(typeof ce.detail === "number" ? ce.detail : Date.now());
    }
    function onStorage(e: StorageEvent) {
      if (e.key === LIVE_SYNC_STORAGE_KEY) {
        setEnabledState(readLiveSyncEnabled());
      }
    }

    window.addEventListener(LIVE_SYNC_TOGGLE_EVENT, onToggle);
    window.addEventListener(LIVE_SYNC_TICK_EVENT, onTick);
    window.addEventListener("storage", onStorage);
    return () => {
      clearTimeout(t);
      window.removeEventListener(LIVE_SYNC_TOGGLE_EVENT, onToggle);
      window.removeEventListener(LIVE_SYNC_TICK_EVENT, onTick);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
    writeLiveSyncEnabled(next);
  }, []);

  const toggle = useCallback(() => {
    const next = !readLiveSyncEnabled();
    setEnabledState(next);
    writeLiveSyncEnabled(next);
  }, []);

  return { enabled, setEnabled, toggle, lastSyncedAt };
}

interface UseLiveSyncOptions {
  /** Silent background refresh callback (must avoid flashing full-page loading states). */
  onRefresh: () => Promise<unknown> | void;
  /** Polling interval in milliseconds (default: 20_000). */
  intervalMs?: number;
  /** Pause syncing while user is editing a modal/form or when view is inactive. */
  paused?: boolean;
  /** Minimum gap (ms) before a visibility/focus catch-up triggers (default: 5_000). */
  minFocusGapMs?: number;
}

/**
 * Smart real-time background sync hook:
 * - Respects the global LIVE toggle in the dashboard header
 * - Automatically pauses when tab is hidden, offline, or `paused` is true (e.g. open modal)
 * - Immediately catches up when user returns to tab or reconnects online
 * - Prevents overlapping concurrent requests
 */
export function useLiveSync({
  onRefresh,
  intervalMs = 20_000,
  paused = false,
  minFocusGapMs = 5_000,
}: UseLiveSyncOptions): void {
  const { enabled } = useLiveSyncPreference();
  const refreshRef = useRef(onRefresh);
  const inFlightRef = useRef(false);
  const lastRunRef = useRef(0);

  useEffect(() => {
    refreshRef.current = onRefresh;
  }, [onRefresh]);

  useEffect(() => {
    if (!enabled || paused) return;

    async function runSilent(forceGapCheck: boolean) {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      if (inFlightRef.current) return;

      const now = Date.now();
      if (forceGapCheck && now - lastRunRef.current < minFocusGapMs) return;

      inFlightRef.current = true;
      lastRunRef.current = now;
      try {
        await refreshRef.current();
        emitLiveSyncTick();
      } catch {
        // Silent background sync must never interrupt user UI
      } finally {
        inFlightRef.current = false;
      }
    }

    const timer = window.setInterval(() => {
      void runSilent(false);
    }, Math.max(5_000, intervalMs));

    function onVisibilityChange() {
      if (document.visibilityState === "visible") {
        void runSilent(true);
      }
    }

    function onFocus() {
      void runSilent(true);
    }

    function onOnline() {
      void runSilent(false);
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
    };
  }, [enabled, paused, intervalMs, minFocusGapMs]);
}
