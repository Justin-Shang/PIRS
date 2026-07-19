import { useState } from 'react';
import { useGetHistory } from '@workspace/api-client-react';
import { FileText, Search, Bell, Activity, ScrollText } from 'lucide-react';

const TYPES = ['all', 'research', 'screening', 'alert', 'watchlist_action'];

function typeIcon(type: string) {
  switch (type) {
    case 'research':        return <FileText className="w-3.5 h-3.5 text-blue-400" />;
    case 'screening':       return <Search className="w-3.5 h-3.5 text-primary" />;
    case 'alert':           return <Bell className="w-3.5 h-3.5 text-yellow-400" />;
    case 'watchlist_action':return <Activity className="w-3.5 h-3.5 text-green-400" />;
    default:                return <Activity className="w-3.5 h-3.5 text-muted-foreground" />;
  }
}

export default function ActivityLog() {
  const [filter, setFilter] = useState('all');
  const { data, isLoading } = useGetHistory({
    limit: 100,
    type: filter === 'all' ? undefined : filter,
  });

  return (
    <div className="max-w-[720px] mx-auto space-y-6 pb-12">
      <div className="flex items-center gap-3">
        <ScrollText className="w-5 h-5 text-muted-foreground" />
        <div>
          <h1 className="text-lg font-bold font-mono tracking-tight uppercase">活动日志</h1>
          <p className="text-xs text-muted-foreground font-mono">操作审计轨迹</p>
        </div>
      </div>

      {/* Filter */}
      <div className="flex gap-1.5">
        {TYPES.map(t => (
          <button
            key={t}
            onClick={() => setFilter(t)}
            className={`px-2.5 py-1 font-mono text-[10px] uppercase border transition-colors ${
              filter === t
                ? 'border-primary text-primary bg-primary/10'
                : 'border-border text-muted-foreground hover:border-muted-foreground'
            }`}
          >
            {t === 'watchlist_action' ? 'WATCHLIST' : t}
          </button>
        ))}
      </div>

      {/* Timeline */}
      {isLoading ? (
        <div className="font-mono text-xs text-muted-foreground animate-pulse py-8 text-center">LOADING...</div>
      ) : !data?.items.length ? (
        <div className="font-mono text-xs text-muted-foreground py-12 text-center border border-dashed border-border">
          NO ACTIVITY RECORDED
        </div>
      ) : (
        <div className="relative border-l border-border ml-3 space-y-6 pb-4">
          {data.items.map(entry => (
            <div key={entry.id} className="relative pl-6">
              <div className="absolute -left-3.5 top-1 w-7 h-7 bg-background border border-border flex items-center justify-center">
                {typeIcon(entry.type)}
              </div>
              <div className="flex items-center gap-2 mb-1">
                <span className="font-mono text-[10px] text-muted-foreground">
                  {new Date(entry.created_at).toLocaleString('zh-CN')}
                </span>
                {entry.triggered_by === 'agent' && (
                  <span className="text-[9px] px-1 border border-primary text-primary font-mono">AGENT</span>
                )}
              </div>
              <div className="border border-border bg-card p-3">
                <div className="flex items-center gap-2 mb-1">
                  {entry.code && <span className="font-mono text-xs font-bold">{entry.code}</span>}
                  {entry.stock_name && <span className="text-xs text-muted-foreground">{entry.stock_name}</span>}
                  <span className="text-[9px] font-mono px-1.5 bg-muted text-muted-foreground uppercase">{entry.type}</span>
                </div>
                <p className="text-xs text-foreground/80">{entry.description}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
