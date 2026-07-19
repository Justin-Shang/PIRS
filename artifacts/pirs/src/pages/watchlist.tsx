import { useGetWatchlist, useRemoveFromWatchlist, useSyncStock, useBatchSyncStocks } from '@workspace/api-client-react';
import { formatPercent, formatMultiplier, formatMarketCap } from '@/lib/format';
import { ArrowUp, ArrowDown, Minus, Trash2, Search, ExternalLink, RefreshCw } from 'lucide-react';
import { useState, useCallback, useRef } from 'react';
import { Link } from 'wouter';
import { useToast } from '@/hooks/use-toast';
import { AIChatPanel, type AIChatPanelHandle } from '@/components/chat/AIChatPanel';

interface StockContext {
  code: string;
  name: string;
  metricLabel?: string;
  metricValue?: string;
}

const METRIC_LABELS: Record<string, string> = {
  pe_ttm: 'PE(TTM)',
  pb: 'PB',
  roe: 'ROE',
  gross_margin: '毛利率',
  market_cap: '市值',
};

const METRIC_PROMPTS: Record<string, (name: string, value: string) => string> = {
  pe_ttm: (name, val) => `${name} 当前市盈率（PE TTM）为 ${val}，请分析该估值水平是否合理？与历史均值和行业相比如何？`,
  pb: (name, val) => `${name} 当前市净率（PB）为 ${val}，请分析该估值水平，结合 ROE 判断是否具有投资价值？`,
  roe: (name, val) => `${name} 当前净资产收益率（ROE）为 ${val}，请评估其盈利能力质量，趋势如何？`,
  gross_margin: (name, val) => `${name} 当前毛利率为 ${val}，请分析其盈利能力，与行业平均水平相比是高还是低？`,
  market_cap: (name, val) => `${name} 当前市值为 ${val}，请结合基本面分析当前市值是否合理？`,
};

export default function Watchlist() {
  const { data: watchlist, isLoading, refetch } = useGetWatchlist();
  const removeMutation = useRemoveFromWatchlist();
  const syncMutation = useSyncStock();
  const batchSyncMutation = useBatchSyncStocks();
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [syncingCode, setSyncingCode] = useState<string | null>(null);
  const [selectedStock, setSelectedStock] = useState<StockContext | null>(null);
  const chatPanelRef = useRef<AIChatPanelHandle>(null);

  const filteredWatchlist = watchlist?.filter(item =>
    item.code.includes(search) || item.name.includes(search)
  ) || [];

  const handleRemove = async (code: string) => {
    if (confirm(`Remove ${code} from watchlist?`)) {
      await removeMutation.mutateAsync({ code });
      refetch();
      if (selectedStock?.code === code) {
        setSelectedStock(null);
      }
    }
  };

  const handleSelectStock = useCallback((code: string, name: string) => {
    setSelectedStock(prev =>
      prev?.code === code && !prev.metricLabel ? null : { code, name }
    );
  }, []);

  const handleSelectMetric = useCallback((
    code: string,
    name: string,
    metricKey: string,
    metricValue: string
  ) => {
    // Set context on the panel
    setSelectedStock({ code, name, metricLabel: METRIC_LABELS[metricKey] || metricKey, metricValue });
    // Auto-send the metric-specific analysis prompt
    const promptFn = METRIC_PROMPTS[metricKey];
    if (promptFn) {
      // Small delay so the selectedStock state (with metric context) is applied before sendMessage reads it
      setTimeout(() => {
        chatPanelRef.current?.sendMessage(promptFn(name, metricValue));
      }, 50);
    }
  }, []);

  const handleClearStock = useCallback(() => {
    setSelectedStock(null);
  }, []);

  const handleSyncStock = async (e: React.MouseEvent, code: string) => {
    e.stopPropagation();
    setSyncingCode(code);
    try {
      await syncMutation.mutateAsync(code);
      toast({ title: `${code} 数据已更新` });
      refetch();
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message || '同步失败';
      toast({ title: `${code} 同步失败`, description: msg, variant: 'destructive' });
    } finally {
      setSyncingCode(null);
    }
  };

  const handleBatchSync = async () => {
    const codes = filteredWatchlist.map(s => s.code);
    if (codes.length === 0) return;
    try {
      const result = await batchSyncMutation.mutateAsync(codes);
      toast({ title: `批量同步完成：${result.succeeded}/${result.total} 成功` });
      refetch();
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message || '批量同步失败';
      toast({ title: '批量同步失败', description: msg, variant: 'destructive' });
    }
  };

  const getStatusIcon = (status: string) => {
    if (status === 'improving') return <ArrowUp className="w-4 h-4 text-green-500" />;
    if (status === 'deteriorating') return <ArrowDown className="w-4 h-4 text-destructive" />;
    return <Minus className="w-4 h-4 text-muted-foreground" />;
  };

  const getStatusColor = (status: string) => {
    if (status === 'improving') return 'text-green-500';
    if (status === 'deteriorating') return 'text-destructive';
    return 'text-muted-foreground';
  };

  // A metric cell that stops row-click propagation and sends an analysis prompt
  const MetricCell = ({
    code, name, metricKey, value, formatted
  }: {
    code: string; name: string; metricKey: string; value: number | null | undefined; formatted: string;
  }) => {
    const isActive =
      selectedStock?.code === code && selectedStock?.metricLabel === METRIC_LABELS[metricKey];

    const handleClick = (e: React.MouseEvent) => {
      e.stopPropagation(); // prevent row click from overwriting metric context
      if (value != null) {
        handleSelectMetric(code, name, metricKey, formatted);
      }
    };

    return (
      <td className="px-4 py-3 text-right" onClick={e => e.stopPropagation()}>
        <button
          onClick={handleClick}
          disabled={value == null}
          className={`font-mono text-sm transition-colors ${
            value == null
              ? 'text-muted-foreground cursor-default'
              : isActive
                ? 'text-amber-400 underline underline-offset-2 decoration-dotted'
                : 'text-foreground/90 hover:text-primary hover:underline hover:underline-offset-2 hover:decoration-dotted cursor-pointer'
          }`}
          title={value != null ? `快速分析 ${METRIC_LABELS[metricKey] || metricKey}` : undefined}
        >
          {formatted}
        </button>
      </td>
    );
  };

  return (
    <div className="flex -m-6 overflow-hidden" style={{ height: 'calc(100vh - 0px)', minHeight: 0 }}>
      {/* Left: Stock List */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden p-6">
        {/* Header */}
        <div className="flex items-end justify-between border-b border-border pb-4 flex-shrink-0">
          <div>
            <h1 className="text-2xl font-bold font-mono tracking-tight uppercase">Watchlist</h1>
            <p className="text-muted-foreground mt-1 text-sm">Core Monitor Pool · 点击股票行选中，点击指标发起快速 AI 分析</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search code/name..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="bg-card border border-border pl-9 pr-4 py-1.5 text-sm font-mono focus:outline-none focus:border-primary transition-colors w-52"
              />
            </div>
            <button
              onClick={handleBatchSync}
              disabled={batchSyncMutation.isPending || filteredWatchlist.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 border border-border text-sm font-mono text-muted-foreground hover:text-primary hover:border-primary transition-colors disabled:opacity-50"
              title="从数据源批量更新所有股票行情"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${batchSyncMutation.isPending ? 'animate-spin' : ''}`} />
              {batchSyncMutation.isPending ? '同步中...' : '同步数据'}
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto mt-4">
          {isLoading ? (
            <div className="flex py-12 items-center justify-center font-mono text-muted-foreground animate-pulse">
              LOADING WATCHLIST...
            </div>
          ) : (
            <div className="border border-border bg-card overflow-hidden">
              <table className="w-full text-sm text-left">
                <thead className="bg-muted/30 border-b border-border font-mono text-xs text-muted-foreground uppercase tracking-wider sticky top-0 z-10">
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
                    filteredWatchlist.map((item) => {
                      const isSelected = selectedStock?.code === item.code;
                      return (
                        <tr
                          key={item.code}
                          className={`hover:bg-muted/20 transition-colors group cursor-pointer ${isSelected ? 'bg-primary/5 border-l-2 border-l-primary' : ''}`}
                          onClick={() => handleSelectStock(item.code, item.name)}
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <span className={`font-mono font-bold ${isSelected ? 'text-primary' : 'text-foreground'}`}>
                                {item.code}
                              </span>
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
                          <MetricCell
                            code={item.code}
                            name={item.name}
                            metricKey="pe_ttm"
                            value={item.metrics?.pe_ttm}
                            formatted={formatMultiplier(item.metrics?.pe_ttm)}
                          />
                          <MetricCell
                            code={item.code}
                            name={item.name}
                            metricKey="pb"
                            value={item.metrics?.pb}
                            formatted={formatMultiplier(item.metrics?.pb)}
                          />
                          <MetricCell
                            code={item.code}
                            name={item.name}
                            metricKey="roe"
                            value={item.metrics?.roe}
                            formatted={formatPercent(item.metrics?.roe)}
                          />
                          <MetricCell
                            code={item.code}
                            name={item.name}
                            metricKey="gross_margin"
                            value={item.metrics?.gross_margin}
                            formatted={formatPercent(item.metrics?.gross_margin)}
                          />
                          <MetricCell
                            code={item.code}
                            name={item.name}
                            metricKey="market_cap"
                            value={item.metrics?.market_cap}
                            formatted={formatMarketCap(item.metrics?.market_cap)}
                          />
                          <td className="px-4 py-3 text-right" onClick={e => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button
                                onClick={(e) => handleSyncStock(e, item.code)}
                                disabled={syncingCode === item.code}
                                className="p-1.5 text-muted-foreground hover:text-primary transition-colors border border-transparent hover:border-border disabled:opacity-50"
                                title="从数据源更新行情"
                              >
                                <RefreshCw className={`w-4 h-4 ${syncingCode === item.code ? 'animate-spin' : ''}`} />
                              </button>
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
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Right: AI Chat Panel */}
      <div className="w-[380px] flex-shrink-0 flex flex-col overflow-hidden">
        <AIChatPanel
          ref={chatPanelRef}
          selectedStock={selectedStock}
          onClearStock={handleClearStock}
          apiBase=""
        />
      </div>
    </div>
  );
}
