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
  /** Number of research items currently in progress (pending) */
  pendingCount: number;
  /** Number of research items that ended with an error */
  errorCount: number;
  /** Call when the user visits the Tongtianxiao page to dismiss the badge */
  clearBadge: () => void;
}

const ResearchBadgeContext = createContext<ResearchBadgeContextValue>({
  badgeCount: 0,
  pendingCount: 0,
  errorCount: 0,
  clearBadge: () => {},
});

function readCounts(): { badgeCount: number; pendingCount: number; errorCount: number } {
  try {
    const raw = localStorage.getItem(PENDING_RESEARCH_KEY);
    if (!raw) return { badgeCount: 0, pendingCount: 0, errorCount: 0 };
    const items: PendingResearchItem[] = JSON.parse(raw);
    const clearedAt = Number(localStorage.getItem(BADGE_CLEARED_KEY) ?? '0');
    const now = Date.now();
    const badgeCount = items.filter(item =>
      item.status === 'completed' &&
      item.completedAt !== undefined &&
      item.completedAt > clearedAt &&
      (now - item.completedAt) < COMPLETED_TTL_MS
    ).length;
    const pendingCount = items.filter(item =>
      !item.status || item.status === 'pending'
    ).length;
    const errorCount = items.filter(item =>
      item.status === 'error'
    ).length;
    return { badgeCount, pendingCount, errorCount };
  } catch {
    return { badgeCount: 0, pendingCount: 0, errorCount: 0 };
  }
}

export function ResearchBadgeProvider({ children }: { children: React.ReactNode }) {
  const [counts, setCounts] = useState<{ badgeCount: number; pendingCount: number; errorCount: number }>(() => readCounts());
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(() => {
    setCounts(readCounts());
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
    // Clear completed badge and remove error items from localStorage
    localStorage.setItem(BADGE_CLEARED_KEY, String(Date.now()));
    try {
      const raw = localStorage.getItem(PENDING_RESEARCH_KEY);
      if (raw) {
        const items: PendingResearchItem[] = JSON.parse(raw);
        const filtered = items.filter(item => item.status !== 'error');
        localStorage.setItem(PENDING_RESEARCH_KEY, JSON.stringify(filtered));
      }
    } catch {
      // ignore
    }
    setCounts(prev => ({ ...prev, badgeCount: 0, errorCount: 0 }));
  }, []);

  return (
    <ResearchBadgeContext.Provider value={{ badgeCount: counts.badgeCount, pendingCount: counts.pendingCount, errorCount: counts.errorCount, clearBadge }}>
      {children}
    </ResearchBadgeContext.Provider>
  );
}

export function useResearchBadge() {
  return useContext(ResearchBadgeContext);
}
