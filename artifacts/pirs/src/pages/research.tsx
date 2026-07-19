import { useState, useEffect } from 'react';
import { useLocation } from 'wouter';
import { 
  useStartResearch, 
  useGetResearch, 
  useListResearch, 
  getGetResearchQueryKey,
  ResearchReport
} from '@workspace/api-client-react';
import { FileText, Loader2, Play, AlertCircle, RefreshCw, BarChart, FileJson } from 'lucide-react';
import { formatMultiplier, formatPercent } from '@/lib/format';
import { LineChart, Line, BarChart as ReBarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer } from 'recharts';

export default function Research() {
  const [location] = useLocation();
  const params = new URLSearchParams(window.location.search);
  const initialCode = params.get('code') || '';
  const initialId = params.get('id') || '';

  const [code, setCode] = useState(initialCode);
  const [question, setQuestion] = useState('Deep dive into recent financials and competitive landscape');
  const [activeReportId, setActiveReportId] = useState<string | null>(initialId || null);

  const startMutation = useStartResearch();
  const { data: historyList, refetch: refetchHistory } = useListResearch();
  
  // Use polling if report is active and not done
  const { data: activeReport, refetch: refetchReport } = useGetResearch(activeReportId || '', {
    query: {
      queryKey: getGetResearchQueryKey(activeReportId || ''),
      enabled: !!activeReportId,
      refetchInterval: (query) => {
        const status = query.state.data?.status;
        if (status === 'queued' || status === 'running') return 3000;
        return false;
      }
    }
  });

  const handleStart = async () => {
    if (!code || !question) return;
    try {
      const job = await startMutation.mutateAsync({
        data: {
          code,
          question,
          triggered_by: 'user'
        }
      });
      setActiveReportId(job.id);
      refetchHistory();
    } catch (e) {
      console.error(e);
    }
  };

  return (
    <div className="flex h-[calc(100vh-3rem)] max-w-[1600px] mx-auto overflow-hidden gap-6">
      {/* Left Sidebar: History & Input */}
      <div className="w-[350px] flex flex-col gap-6 shrink-0 border-r border-border pr-6 pb-6 overflow-y-auto">
        <div>
          <h1 className="text-2xl font-bold font-mono tracking-tight uppercase">Deep Research</h1>
          <p className="text-muted-foreground mt-1 text-sm">AI-Driven Fundamental Analysis</p>
        </div>

        <div className="space-y-4 border border-border p-4 bg-card">
          <div className="space-y-2">
            <label className="text-xs font-mono text-muted-foreground uppercase">Stock Code</label>
            <input 
              type="text" 
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="e.g. 600519"
              className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary transition-colors"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-mono text-muted-foreground uppercase">Inquiry Focus</label>
            <textarea 
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full h-24 bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary transition-colors resize-none"
            />
          </div>
          <button 
            onClick={handleStart}
            disabled={startMutation.isPending || !code || !question}
            className="w-full flex items-center justify-center gap-2 py-2 bg-primary text-primary-foreground font-mono font-bold uppercase hover:bg-primary/90 transition-colors disabled:opacity-50"
          >
            {startMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}
            INITIATE ANALYSIS
          </button>
        </div>

        <div className="flex-1 flex flex-col min-h-0">
          <h2 className="font-mono text-xs uppercase text-muted-foreground mb-3 flex items-center gap-2">
            <FileText className="w-4 h-4" /> Research History
          </h2>
          <div className="flex-1 overflow-y-auto space-y-2 pr-2">
            {historyList?.map(item => (
              <button
                key={item.id}
                onClick={() => setActiveReportId(item.id)}
                className={`w-full text-left p-3 border transition-colors ${activeReportId === item.id ? 'border-primary bg-primary/5' : 'border-border bg-card hover:border-primary/50'}`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="font-mono font-bold text-foreground text-sm">{item.code}</span>
                  <span className={`text-[10px] px-1.5 py-0.5 border uppercase font-mono ${
                    item.status === 'done' ? 'text-green-500 border-green-500/30 bg-green-500/10' : 
                    item.status === 'running' || item.status === 'queued' ? 'text-primary border-primary/30 bg-primary/10 animate-pulse' : 
                    'text-destructive border-destructive/30 bg-destructive/10'
                  }`}>
                    {item.status}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground line-clamp-2">{item.question}</div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right Content: Report Viewer */}
      <div className="flex-1 flex flex-col min-w-0 bg-card border border-border overflow-hidden relative">
        {activeReportId ? (
          !activeReport ? (
            <div className="flex-1 flex items-center justify-center font-mono text-muted-foreground animate-pulse">
              LOADING REPORT...
            </div>
          ) : (
            <ReportViewer report={activeReport} />
          )
        ) : (
          <div className="flex-1 flex items-center justify-center font-mono text-muted-foreground/50">
            SELECT A REPORT FROM HISTORY OR INITIATE NEW ANALYSIS
          </div>
        )}
      </div>
    </div>
  );
}

function ReportViewer({ report }: { report: ResearchReport }) {
  if (report.status === 'queued' || report.status === 'running') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center space-y-6 text-primary">
        <RefreshCw className="w-12 h-12 animate-spin" />
        <div className="font-mono space-y-2 text-center">
          <p className="font-bold text-lg tracking-widest uppercase">ANALYSIS IN PROGRESS</p>
          <p className="text-sm text-primary/70">AGENT IS PROCESSING DATA FOR {report.code}</p>
        </div>
        <div className="w-64 h-1 bg-primary/20 overflow-hidden">
          <div className="h-full bg-primary animate-pulse" style={{ width: '60%' }} />
        </div>
      </div>
    );
  }

  if (report.status === 'error') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center space-y-4 text-destructive">
        <AlertCircle className="w-12 h-12" />
        <div className="font-mono text-center">
          <p className="font-bold uppercase tracking-widest">ANALYSIS FAILED</p>
          <p className="text-sm mt-2">{report.error_message || 'Unknown error occurred during agent execution.'}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto">
      {/* Header */}
      <div className="p-6 border-b border-border bg-muted/20">
        <div className="flex items-center gap-4 mb-4">
          <h2 className="text-3xl font-mono font-bold text-foreground">{report.code}</h2>
          <span className="text-xl text-muted-foreground">{report.stock_name}</span>
          <span className="ml-auto text-sm font-mono text-muted-foreground">
            {new Date(report.created_at).toLocaleString()}
          </span>
        </div>
        <div className="bg-background border border-border p-4 font-mono text-sm text-foreground/80">
          <span className="text-primary mr-2">Q:</span> {report.question}
        </div>
        {report.summary && (
          <div className="mt-4 text-base leading-relaxed text-foreground/90">
            {report.summary}
          </div>
        )}
      </div>

      <div className="p-6 space-y-8">
        {/* Financials & Valuation block */}
        {(report.financials || report.valuation) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {report.financials && (
              <div className="border border-border p-4">
                <h3 className="font-mono font-bold text-sm uppercase mb-4 flex items-center gap-2">
                  <BarChart className="w-4 h-4 text-primary" /> Financial Trends
                </h3>
                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ReBarChart data={report.financials as unknown as any[]}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="year" stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                      <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} tickFormatter={(val) => `${val/100000000}亿`} />
                      <RechartsTooltip 
                        contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', color: 'hsl(var(--foreground))' }}
                        itemStyle={{ color: 'hsl(var(--primary))' }}
                      />
                      <Bar dataKey="revenue" fill="hsl(var(--chart-1))" name="Revenue" />
                      <Bar dataKey="profit" fill="hsl(var(--chart-3))" name="Net Profit" />
                    </ReBarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
            
            {report.valuation && (
              <div className="border border-border p-4">
                <h3 className="font-mono font-bold text-sm uppercase mb-4 flex items-center gap-2">
                  <BarChart className="w-4 h-4 text-primary" /> Valuation History
                </h3>
                <div className="h-[250px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={report.valuation as unknown as any[]}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                      <XAxis dataKey="date" stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                      <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                      <RechartsTooltip 
                        contentStyle={{ backgroundColor: 'hsl(var(--card))', borderColor: 'hsl(var(--border))', color: 'hsl(var(--foreground))' }}
                      />
                      <Line type="monotone" dataKey="pe" stroke="hsl(var(--chart-4))" name="PE (TTM)" strokeWidth={2} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Text Analyses */}
        {report.mda_analysis && (
          <div className="border border-border">
            <h3 className="bg-muted/30 border-b border-border p-3 font-mono font-bold text-sm uppercase">MD&A Analysis</h3>
            <div className="p-4 prose prose-sm dark:prose-invert max-w-none font-sans text-foreground/80 leading-relaxed whitespace-pre-wrap">
              {report.mda_analysis}
            </div>
          </div>
        )}

        {report.industry_analysis && (
          <div className="border border-border">
            <h3 className="bg-muted/30 border-b border-border p-3 font-mono font-bold text-sm uppercase">Industry Dynamics</h3>
            <div className="p-4 prose prose-sm dark:prose-invert max-w-none font-sans text-foreground/80 leading-relaxed whitespace-pre-wrap">
              {report.industry_analysis}
            </div>
          </div>
        )}

        {report.competition_analysis && (
          <div className="border border-border">
            <h3 className="bg-muted/30 border-b border-border p-3 font-mono font-bold text-sm uppercase">Competitive Landscape</h3>
            <div className="p-4 prose prose-sm dark:prose-invert max-w-none font-sans text-foreground/80 leading-relaxed whitespace-pre-wrap">
              {report.competition_analysis}
            </div>
          </div>
        )}

        {report.framework_diagnosis && (
          <div className="border border-border">
            <h3 className="bg-muted/30 border-b border-border p-3 font-mono font-bold text-sm uppercase flex items-center gap-2">
              <FileJson className="w-4 h-4 text-primary" /> Framework Diagnosis
            </h3>
            <div className="p-4 bg-background font-mono text-sm overflow-x-auto">
              <pre className="text-foreground/80">{JSON.stringify(report.framework_diagnosis, null, 2)}</pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
