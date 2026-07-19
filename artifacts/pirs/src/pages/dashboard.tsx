import { useGetDashboard } from '@workspace/api-client-react';
import { getAlertColorClass } from '@/lib/format';
import { Activity, AlertTriangle, ArrowRight, ArrowUpRight, BarChart3, Clock, Eye } from 'lucide-react';
import { Link } from 'wouter';

export default function Dashboard() {
  const { data, isLoading, error } = useGetDashboard();

  if (isLoading) {
    return <div className="flex h-full items-center justify-center font-mono text-muted-foreground animate-pulse">LOADING DASHBOARD...</div>;
  }

  if (error || !data) {
    return <div className="flex h-full items-center justify-center font-mono text-destructive">SYS ERR: FAILED TO LOAD DATA</div>;
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex items-end justify-between border-b border-border pb-4">
        <div>
          <h1 className="text-2xl font-bold font-mono tracking-tight uppercase">Terminal Dashboard</h1>
          <p className="text-muted-foreground mt-1">System Overview & Agent Intel</p>
        </div>
        <div className="text-right font-mono text-xs text-muted-foreground">
          <p>DATE: {new Date().toISOString().split('T')[0]}</p>
          <p>MARKET: CLOSED</p>
        </div>
      </div>

      {/* Top Metrics Row */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="p-4 border border-border bg-card">
          <div className="flex items-center justify-between text-muted-foreground mb-2">
            <span className="font-mono text-xs uppercase">Watchlist</span>
            <Eye className="w-4 h-4" />
          </div>
          <div className="text-3xl font-mono text-foreground">{data.watchlist_count}</div>
          <div className="mt-2 text-xs font-mono text-muted-foreground flex gap-2">
            <span className="text-green-500">↑{data.watchlist_by_status.improving}</span>
            <span className="text-destructive">↓{data.watchlist_by_status.deteriorating}</span>
            <span>-{data.watchlist_by_status.stable}</span>
          </div>
        </div>

        <div className="p-4 border border-border bg-card">
          <div className="flex items-center justify-between text-muted-foreground mb-2">
            <span className="font-mono text-xs uppercase">Candidates</span>
            <BarChart3 className="w-4 h-4" />
          </div>
          <div className="text-3xl font-mono text-foreground">{data.candidate_count}</div>
        </div>

        <div className="p-4 border border-border bg-card">
          <div className="flex items-center justify-between text-muted-foreground mb-2">
            <span className="font-mono text-xs uppercase">Unread Alerts</span>
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="text-3xl font-mono text-foreground">{data.unread_alert_count}</div>
          <div className="mt-2 text-xs font-mono text-muted-foreground flex gap-2">
            <span className="text-destructive">🔴 {data.alert_summary.red}</span>
            <span className="text-[#eab308]">🟡 {data.alert_summary.yellow}</span>
            <span className="text-[#3b82f6]">🔵 {data.alert_summary.blue}</span>
          </div>
        </div>

        <div className="p-4 border border-border bg-card">
          <div className="flex items-center justify-between text-muted-foreground mb-2">
            <span className="font-mono text-xs uppercase">Agent Intel</span>
            <Activity className="w-4 h-4" />
          </div>
          <div className="text-3xl font-mono text-primary">{data.agent_pushes_today}</div>
          <div className="mt-2 text-xs font-mono text-muted-foreground">
            PUSHES TODAY
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Alerts */}
        <div className="border border-border bg-card flex flex-col">
          <div className="p-4 border-b border-border flex justify-between items-center bg-muted/30">
            <h2 className="font-mono text-sm uppercase tracking-wider font-semibold">Priority Alerts</h2>
            <Link href="/watchlist" className="text-xs font-mono text-primary hover:underline flex items-center gap-1">
              VIEW ALL <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="p-0 divide-y divide-border">
            {data.recent_alerts.length === 0 ? (
              <div className="p-6 text-center text-muted-foreground font-mono text-sm">NO NEW ALERTS</div>
            ) : (
              data.recent_alerts.slice(0, 5).map(alert => (
                <div key={alert.id} className="p-4 flex gap-4 hover:bg-muted/20 transition-colors">
                  <div className={`mt-1 w-2 h-2 rounded-full shrink-0 ${alert.level === 'red' ? 'bg-destructive' : alert.level === 'yellow' ? 'bg-[#eab308]' : 'bg-[#3b82f6]'}`} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-foreground">{alert.code}</span>
                        <span className="text-muted-foreground">{alert.stock_name}</span>
                        {alert.pushed_by_agent && (
                          <span className="text-[10px] px-1.5 py-0.5 border border-primary/30 text-primary bg-primary/10 uppercase tracking-wider">Agent</span>
                        )}
                      </div>
                      <span className="text-xs text-muted-foreground font-mono">
                        {new Date(alert.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p className="text-sm text-foreground/90 truncate">{alert.description}</p>
                    <div className="flex items-center gap-2 mt-2">
                      <span className={`text-[10px] px-1.5 py-0.5 border uppercase font-mono ${getAlertColorClass(alert.level)}`}>
                        {alert.signal_type}
                      </span>
                      <span className="text-[10px] text-muted-foreground">{alert.source}</span>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Recent Research */}
        <div className="border border-border bg-card flex flex-col">
          <div className="p-4 border-b border-border flex justify-between items-center bg-muted/30">
            <h2 className="font-mono text-sm uppercase tracking-wider font-semibold">Research Log</h2>
            <Link href="/research" className="text-xs font-mono text-primary hover:underline flex items-center gap-1">
              RESEARCH <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="p-0 divide-y divide-border">
            {data.recent_research.length === 0 ? (
              <div className="p-6 text-center text-muted-foreground font-mono text-sm">NO RESEARCH LOGS</div>
            ) : (
              data.recent_research.slice(0, 5).map(report => (
                <div key={report.id} className="p-4 hover:bg-muted/20 transition-colors flex items-start gap-4">
                  <div className="p-2 border border-border bg-muted/30 text-muted-foreground shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-mono font-bold text-foreground">{report.code}</span>
                      <span className="text-muted-foreground">{report.stock_name}</span>
                      <span className={`text-[10px] px-1.5 py-0.5 border uppercase font-mono ${
                        report.status === 'done' ? 'text-green-500 border-green-500/30' : 
                        report.status === 'running' ? 'text-primary border-primary/30 animate-pulse' : 
                        'text-muted-foreground border-border'
                      }`}>
                        {report.status}
                      </span>
                    </div>
                    <p className="text-sm text-foreground/80 truncate">{report.question}</p>
                  </div>
                  <Link href={`/research?id=${report.id}`} className="p-2 text-muted-foreground hover:text-primary transition-colors shrink-0">
                    <ArrowUpRight className="w-4 h-4" />
                  </Link>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
