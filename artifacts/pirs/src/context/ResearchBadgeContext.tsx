import { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';

const PENDING_RESEARCH_KEY = 'pirs:pendingResearch';
const BADGE_CLEARED_KEY = 'pirs:badgeClearedAt';
const COMPLETED_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface PendingResearchItem {
  reportId: string;
  code: string;
  stockName?: string;
  status?: 'pending' | 'error' | 'completed';
  completedAt?: number;
  startedAt?: number;
}

interface ResearchBadgeContextValue {
  /** Number of completed research items not yet seen by the user */
  badgeCount: number;
  /** Call when the user visits the Tongtianxiao page to dismiss the badge */
  clearBadge: () => void;
}

const ResearchBadgeContext = createContext<ResearchBadgeContextValue>({
  badgeCount: 0,
  clearBadge: () => {},
});

function readBadgeCount(): number {
  try {
    const raw = localStorage.getItem(PENDING_RESEARCH_KEY);
    if (!raw) return 0;
    const items: PendingResearchItem[] = JSON.parse(raw);
    const clearedAt = Number(localStorage.getItem(BADGE_CLEARED_KEY) ?? '0');
    const now = Date.now();
    return items.filter(item =>
      item.status === 'completed' &&
      item.completedAt !== undefined &&
      item.completedAt > clearedAt &&
      (now - item.completedAt) < COMPLETED_TTL_MS
    ).length;
  } catch {
    return 0;
  }
}

export function ResearchBadgeProvider({ children }: { children: React.ReactNode }) {
  const [badgeCount, setBadgeCount] = useState<number>(() => readBadgeCount());
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(() => {
    setBadgeCount(readBadgeCount());
  }, []);

  useEffect(() => {
    // Poll every 3 seconds to catch updates written by the Tongtianxiao page
    intervalRef.current = setInterval(refresh, 3000);
    // Also listen for storage events (cross-tab)
    const onStorage = (e: StorageEvent) => {
      if (e.key === PENDING_RESEARCH_KEY || e.key === BADGE_CLEARED_KEY) refresh();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      window.removeEventListener('storage', onStorage);
    };
  }, [refresh]);

  const clearBadge = useCallback(() => {
    localStorage.setItem(BADGE_CLEARED_KEY, String(Date.now()));
    setBadgeCount(0);
  }, []);

  return (
    <ResearchBadgeContext.Provider value={{ badgeCount, clearBadge }}>
      {children}
    </ResearchBadgeContext.Provider>
  );
}

export function useResearchBadge() {
  return useContext(ResearchBadgeContext);
}
