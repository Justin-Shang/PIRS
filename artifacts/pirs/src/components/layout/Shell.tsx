import { Link, useLocation } from 'wouter';
import { useClerk, useUser } from '@clerk/react';
import { 
  LayoutDashboard, 
  List, 
  Search, 
  BookOpen, 
  Network, 
  Settings,
  ScrollText,
  BrainCircuit,
  LogOut,
} from 'lucide-react';
import { useResearchBadge } from '@/context/ResearchBadgeContext';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

const NAV_ITEMS = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/watchlist', label: 'Watchlist', icon: List },
  { href: '/screen', label: 'Screening', icon: Search },
  { href: '/research', label: 'Deep Research', icon: BookOpen },
  { href: '/frameworks', label: 'Frameworks', icon: Network },
  { href: '/tongtianxiao', label: 'AI 对话', icon: BrainCircuit },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const { signOut } = useClerk();
  const { user } = useUser();
  const { badgeCount, pendingCount, errorCount } = useResearchBadge();

  return (
    <div className="flex h-screen w-full bg-background overflow-hidden text-sm">
      {/* Sidebar */}
      <div className="w-64 border-r border-border bg-sidebar flex flex-col shrink-0">
        <div className="h-16 flex items-center px-6 border-b border-border shrink-0">
          <div className="flex items-center gap-2 text-primary font-mono font-bold tracking-tight text-lg">
            <div className="w-2 h-4 bg-primary" />
            PIRS<span className="text-muted-foreground/50 text-xs ml-2 font-sans tracking-normal">AGENT TERMINAL</span>
          </div>
        </div>
        
        <div className="flex-1 overflow-y-auto py-4 px-3 flex flex-col gap-1">
          {NAV_ITEMS.map((item) => {
            const isActive = location === item.href || (item.href !== '/' && location.startsWith(item.href));
            const isTongtianxiao = item.href === '/tongtianxiao';
            const showCompletedBadge = isTongtianxiao && badgeCount > 0;
            const showPendingBadge = isTongtianxiao && pendingCount > 0;
            const showErrorBadge = isTongtianxiao && errorCount > 0;
            return (
              <Link 
                key={item.href} 
                href={item.href}
                className={`flex items-center gap-3 px-3 py-2 transition-colors ${
                  isActive 
                    ? 'bg-primary/10 text-primary' 
                    : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                }`}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                <span className="font-medium flex-1">{item.label}</span>
                {(showCompletedBadge || showPendingBadge || showErrorBadge) && (
                  <span className="ml-auto flex items-center gap-1 shrink-0">
                    {showPendingBadge && (
                      <span
                        title={`${pendingCount} 研究进行中`}
                        className="w-[18px] h-[18px] flex items-center justify-center"
                      >
                        <span
                          className="w-[14px] h-[14px] rounded-full animate-spin"
                          style={{
                            border: '2px solid',
                            borderColor: 'rgb(251 191 36 / 0.25)',
                            borderTopColor: 'rgb(251 191 36)',
                            animationDuration: '0.9s',
                          }}
                        />
                      </span>
                    )}
                    {showErrorBadge && (
                      <span
                        title={`${errorCount} 研究失败`}
                        className="min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full bg-destructive text-destructive-foreground font-mono font-bold text-[10px] leading-none"
                      >
                        !
                      </span>
                    )}
                    {showCompletedBadge && (
                      <span
                        title={`${badgeCount} 研究已完成`}
                        className="min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full bg-primary text-primary-foreground font-mono font-bold text-[10px] leading-none"
                      >
                        {badgeCount > 9 ? '9+' : badgeCount}
                      </span>
                    )}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
        
        <div className="p-4 border-t border-border shrink-0 space-y-2">
          <Link
            href="/activity"
            className={`flex items-center gap-2 text-xs text-muted-foreground/50 hover:text-muted-foreground transition-colors ${location === '/activity' ? 'text-muted-foreground' : ''}`}
          >
            <ScrollText className="w-3 h-3" />
            <span className="font-mono">活动日志</span>
          </Link>
          {user && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground/60 font-mono truncate">
              <span className="truncate">{user.primaryEmailAddress?.emailAddress ?? user.fullName}</span>
            </div>
          )}
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-mono">SYS: ONLINE</span>
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
              <button
                onClick={() => signOut({ redirectUrl: `${basePath}/sign-in` })}
                className="text-muted-foreground/50 hover:text-muted-foreground transition-colors"
                title="退出登录"
              >
                <LogOut className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col overflow-hidden relative">
        {/* Top ambient noise/glow for terminal feel */}
        <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-primary/5 via-background to-background" />
        <div className="flex-1 overflow-y-auto p-6 z-10 relative">
          {children}
        </div>
      </div>
    </div>
  );
}
