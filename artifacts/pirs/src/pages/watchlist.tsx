import { useGetWatchlist, useRemoveFromWatchlist } from '@workspace/api-client-react';
import { formatPercent, formatMultiplier, formatMarketCap, getAlertColorClass } from '@/lib/format';
import { ArrowUp, ArrowDown, Minus, Trash2, Search, SlidersHorizontal, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';

export default function Watchlist() {
  const { data: watchlist, isLoading, refetch } = useGetWatchlist();
  const removeMutation = useRemoveFromWatchlist();
  const [search, setSearch] = useState('');

  const filteredWatchlist = watchlist?.filter(item => 
    item.code.includes(search) || item.name.includes(search)
  ) || [];

  const handleRemove = async (code: string) => {
    if (confirm(`Remove ${code} from watchlist?`)) {
      await removeMutation.mutateAsync({ code });
      refetch();
    }
  };

  const getStatusIcon = (status: string) => {
    // "improving=绿色/向上箭头，deteriorating=红色/向下箭头，stable=灰色/横线"
    if (status === 'improving') return <ArrowUp className="w-4 h-4 text-green-500" />;
    if (status === 'deteriorating') return <ArrowDown className="w-4 h-4 text-destructive" />;
    return <Minus className="w-4 h-4 text-muted-foreground" />;
  };

  const getStatusColor = (status: string) => {
    if (status === 'improving') return 'text-green-500';
    if (status === 'deteriorating') return 'text-destructive';
    return 'text-muted-foreground';
  };

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      <div className="flex items-end justify-between border-b border-border pb-4">
        <div>
          <h1 className="text-2xl font-bold font-mono tracking-tight uppercase">Watchlist</h1>
          <p className="text-muted-foreground mt-1">Core Monitor Pool</p>
        </div>
        <div className="flex items-center gap-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <input 
              type="text" 
              placeholder="Search code/name..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="bg-card border border-border pl-9 pr-4 py-1.5 text-sm font-mono focus:outline-none focus:border-primary transition-colors w-64"
            />
          </div>
          <button className="flex items-center gap-2 px-3 py-1.5 border border-border bg-card text-muted-foreground hover:text-foreground transition-colors font-mono text-sm">
            <SlidersHorizontal className="w-4 h-4" />
            FILTER
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex py-12 items-center justify-center font-mono text-muted-foreground animate-pulse">LOADING WATCHLIST...</div>
      ) : (
        <div className="border border-border bg-card overflow-hidden">
          <table className="w-full text-sm text-left">
            <thead className="bg-muted/30 border-b border-border font-mono text-xs text-muted-foreground uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3 font-medium">Stock</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Alerts</th>
                <th className="px-4 py-3 font-medium text-right">PE (TTM)</th>
                <th className="px-4 py-3 font-medium text-right">PB</th>
                <th className="px-4 py-3 font-medium text-right">ROE</th>
                <th className="px-4 py-3 font-medium text-right">Gross Mgn</th>
                <th className="px-4 py-3 font-medium text-right">Mkt Cap</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredWatchlist.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-muted-foreground font-mono">
                    NO STOCKS IN WATCHLIST
                  </td>
                </tr>
              ) : (
                filteredWatchlist.map((item) => (
                  <tr key={item.code} className="hover:bg-muted/20 transition-colors group">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-foreground">{item.code}</span>
                        <span className="text-muted-foreground">{item.name}</span>
                      </div>
                      <div className="text-[10px] text-muted-foreground mt-0.5 uppercase tracking-wider font-mono">
                        {item.market} · {item.industry}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className={`flex items-center gap-1.5 font-mono text-xs uppercase ${getStatusColor(item.status)}`}>
                        {getStatusIcon(item.status)}
                        {item.status}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {item.alert_count > 0 ? (
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full ${item.latest_alert_level === 'red' ? 'bg-destructive' : item.latest_alert_level === 'yellow' ? 'bg-[#eab308]' : 'bg-[#3b82f6]'}`} />
                          <span className="font-mono font-medium text-foreground">{item.alert_count}</span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground font-mono">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-foreground/90">
                      {formatMultiplier(item.metrics?.pe_ttm)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-foreground/90">
                      {formatMultiplier(item.metrics?.pb)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-foreground/90">
                      {formatPercent(item.metrics?.roe)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-foreground/90">
                      {formatPercent(item.metrics?.gross_margin)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-foreground/90">
                      {formatMarketCap(item.metrics?.market_cap)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                        <Link 
                          href={`/research?code=${item.code}`}
                          className="p-1.5 text-muted-foreground hover:text-primary transition-colors border border-transparent hover:border-border"
                          title="Deep Research"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </Link>
                        <button 
                          onClick={() => handleRemove(item.code)}
                          className="p-1.5 text-muted-foreground hover:text-destructive transition-colors border border-transparent hover:border-border"
                          title="Remove"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
