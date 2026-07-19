import { useState, useRef } from 'react';
import { useAutoResize } from '@/hooks/useAutoResize';
import { useRunScreening, useGetFrameworks, useAddToWatchlist, ScreeningInputEnvironment, ScreeningInputTemplate } from '@workspace/api-client-react';
import { Bot, Play, Plus, SlidersHorizontal, Eye } from 'lucide-react';
import { formatMarketCap, formatMultiplier, formatPercent } from '@/lib/format';
import { useToast } from '@/hooks/use-toast';

export default function Screen() {
  const [query, setQuery] = useState('');
  const queryRef = useRef<HTMLTextAreaElement>(null);
  useAutoResize(queryRef, query, 160);
  const [environment, setEnvironment] = useState<ScreeningInputEnvironment>('neutral');
  const [template, setTemplate] = useState<ScreeningInputTemplate | ''>('');
  const [frameworkId, setFrameworkId] = useState<string>('');
  
  const screenMutation = useRunScreening();
  const addWatchlistMutation = useAddToWatchlist();
  const { data: frameworks } = useGetFrameworks();
  const { toast } = useToast();

  const handleRunScreening = async () => {
    if (!query && !template && !frameworkId) return;
    
    try {
      await screenMutation.mutateAsync({
        data: {
          query: query || 'Run template screening',
          environment,
          template: template || undefined,
          framework_id: frameworkId || undefined
        }
      });
    } catch (e) {
      console.error(e);
    }
  };

  const handleAddToWatchlist = async (code: string) => {
    try {
      await addWatchlistMutation.mutateAsync({ data: { code } });
      toast({
        title: 'Added to Watchlist',
        description: `${code} is now being monitored.`
      });
    } catch (e) {
      toast({
        title: 'Error',
        description: 'Failed to add to watchlist.',
        variant: 'destructive'
      });
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-3rem)] max-w-[1600px] mx-auto overflow-hidden">
      <div className="flex items-end justify-between border-b border-border pb-4 shrink-0">
        <div>
          <h1 className="text-2xl font-bold font-mono tracking-tight uppercase">Full-Market Screening</h1>
          <p className="text-muted-foreground mt-1">NL & Framework Based Filtering</p>
        </div>
      </div>

      <div className="flex flex-1 overflow-hidden mt-6 gap-6">
        {/* Left: Controls */}
        <div className="w-[400px] flex flex-col gap-6 shrink-0 overflow-y-auto pr-2 pb-10">
          <div className="border border-border bg-card p-4 space-y-4">
            <h2 className="font-mono font-bold text-sm uppercase flex items-center gap-2">
              <Bot className="w-4 h-4 text-primary" /> NL Query
            </h2>
            <textarea
              ref={queryRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Find companies with ROE > 15% for 3 consecutive years and PE < 20..."
              className="w-full bg-background border border-border p-3 font-mono text-sm focus:outline-none focus:border-primary transition-colors resize-none placeholder:text-muted-foreground/50"
            />
          </div>

          <div className="border border-border bg-card p-4 space-y-4">
            <h2 className="font-mono font-bold text-sm uppercase flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-primary" /> Strategy & Environment
            </h2>
            
            <div className="space-y-2">
              <label className="text-xs font-mono text-muted-foreground uppercase">Template</label>
              <select 
                value={template || ''} 
                onChange={(e) => setTemplate(e.target.value as ScreeningInputTemplate)}
                className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary transition-colors appearance-none"
              >
                <option value="">None</option>
                <option value="value">Deep Value</option>
                <option value="growth">High Growth</option>
                <option value="garp">GARP</option>
                <option value="quality">High Quality</option>
              </select>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-mono text-muted-foreground uppercase">Framework</label>
              <select 
                value={frameworkId} 
                onChange={(e) => setFrameworkId(e.target.value)}
                className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary transition-colors appearance-none"
              >
                <option value="">None</option>
                {frameworks?.map(f => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-mono text-muted-foreground uppercase">Environment Setup</label>
              <div className="grid grid-cols-3 gap-2">
                {(['tight', 'neutral', 'loose'] as const).map(env => (
                  <button
                    key={env}
                    onClick={() => setEnvironment(env)}
                    className={`py-2 text-xs font-mono uppercase border transition-colors ${
                      environment === env 
                        ? 'border-primary text-primary bg-primary/10' 
                        : 'border-border text-muted-foreground hover:border-muted-foreground'
                    }`}
                  >
                    {env}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            onClick={handleRunScreening}
            disabled={screenMutation.isPending}
            className="w-full flex items-center justify-center gap-2 py-3 bg-primary text-primary-foreground font-mono font-bold uppercase hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {screenMutation.isPending ? (
              <><span className="animate-pulse">SCANNING...</span></>
            ) : (
              <><Play className="w-4 h-4 fill-current" /> EXECUTE SCREENING</>
            )}
          </button>
        </div>

        {/* Right: Results */}
        <div className="flex-1 border border-border bg-card flex flex-col min-w-0 overflow-hidden">
          <div className="p-3 border-b border-border bg-muted/30 flex justify-between items-center shrink-0">
            <span className="font-mono text-xs text-muted-foreground uppercase">
              {screenMutation.data ? `FOUND: ${screenMutation.data.total_scanned} MATCHES` : 'AWAITING INPUT'}
            </span>
            {screenMutation.isPending && (
              <span className="font-mono text-xs text-primary animate-pulse flex items-center gap-2">
                <div className="w-2 h-2 bg-primary rounded-full" />
                ANALYZING MARKET DATA...
              </span>
            )}
          </div>
          
          <div className="flex-1 overflow-auto">
            {screenMutation.data ? (
              <table className="w-full text-sm text-left">
                <thead className="bg-background sticky top-0 border-b border-border font-mono text-xs text-muted-foreground uppercase tracking-wider z-10">
                  <tr>
                    <th className="px-4 py-3 font-medium">Stock</th>
                    <th className="px-4 py-3 font-medium text-right">Score</th>
                    <th className="px-4 py-3 font-medium text-right">PE (TTM)</th>
                    <th className="px-4 py-3 font-medium text-right">PB</th>
                    <th className="px-4 py-3 font-medium text-right">ROE</th>
                    <th className="px-4 py-3 font-medium text-right">Rev YoY</th>
                    <th className="px-4 py-3 font-medium text-right">Mkt Cap</th>
                    <th className="px-4 py-3 font-medium text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {screenMutation.data.candidates.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground font-mono">
                        NO RESULTS FOUND
                      </td>
                    </tr>
                  ) : (
                    screenMutation.data.candidates.map((item) => (
                      <tr key={item.code} className="hover:bg-muted/20 transition-colors">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-foreground">{item.code}</span>
                            <span className="text-muted-foreground">{item.name}</span>
                          </div>
                          <div className="flex gap-1 mt-1">
                            {item.tags?.slice(0,2).map((tag, i) => (
                              <span key={i} className="text-[9px] font-mono border border-border px-1 text-muted-foreground uppercase">
                                {tag}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-primary">
                          {item.score != null ? item.score.toFixed(1) : '-'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-foreground/90">{formatMultiplier(item.pe_ttm)}</td>
                        <td className="px-4 py-3 text-right font-mono text-foreground/90">{formatMultiplier(item.pb)}</td>
                        <td className="px-4 py-3 text-right font-mono text-foreground/90">{formatPercent(item.roe)}</td>
                        <td className="px-4 py-3 text-right font-mono text-foreground/90">{formatPercent(item.revenue_yoy)}</td>
                        <td className="px-4 py-3 text-right font-mono text-foreground/90">{formatMarketCap(item.market_cap)}</td>
                        <td className="px-4 py-3 text-center">
                          <button 
                            onClick={() => handleAddToWatchlist(item.code)}
                            className="inline-flex items-center justify-center p-1.5 border border-border text-muted-foreground hover:text-primary hover:border-primary transition-colors"
                            title="Add to Watchlist"
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            ) : (
              <div className="h-full flex items-center justify-center font-mono text-muted-foreground/50 p-6 text-center">
                CONFIGURE PARAMETERS AND EXECUTE SCREENING TO VIEW RESULTS
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
