import { useState, useRef, useEffect, useCallback } from 'react';
import { useAutoResize } from '@/hooks/useAutoResize';
import { useLocation } from 'wouter';
import { 
  useStartResearch, 
  useGetResearch, 
  useListResearch, 
  useGetSettings,
  getGetResearchQueryKey,
  ResearchReport
} from '@workspace/api-client-react';
import { FileText, Loader2, Play, AlertCircle, RefreshCw, BarChart, FileJson, ChevronRight, ChevronLeft, MessageSquare, TrendingUp, Clock, ShieldAlert, Target, Quote, Send, Upload, History, CheckCircle2, XCircle, ChevronDown, ChevronUp } from 'lucide-react';
import { formatMultiplier, formatPercent } from '@/lib/format';
import { LineChart, Line, BarChart as ReBarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip, ResponsiveContainer } from 'recharts';
import { AIChatPanel, type AIChatPanelHandle } from '@/components/chat/AIChatPanel';
import { useToast } from '@/hooks/use-toast';

// ─── Types ────────────────────────────────────────────────────────────────────
type WikiPushRecord = {
  id: string;
  report_id: string;
  report_title: string;
  pushed_by: string;
  pushed_at: string;
  status: 'success' | 'error';
  error_message: string | null;
};

// Quick prompts that link to the research report content
const RESEARCH_PROMPTS = [
  { icon: TrendingUp, label: '买入时机', prompt: '结合这份深度研究报告，请评估当前的买入时机是否合适？从估值、基本面趋势和催化剂角度分析。' },
  { icon: Target, label: '目标价位', prompt: '基于这份研究报告的财务数据和估值分析，请给出合理的目标价区间和估值依据。' },
  { icon: ShieldAlert, label: '核心风险', prompt: '这份研究报告揭示了哪些核心投资风险？请重点分析行业竞争、财务健康和宏观因素。' },
  { icon: Clock, label: '持仓周期', prompt: '根据这份报告的分析，适合什么样的持仓周期？是短线、中线还是长线配置？理由是什么？' },
];

export default function Research() {
  const [location] = useLocation();
  const params = new URLSearchParams(window.location.search);
  const initialCode = params.get('code') || '';
  const initialId = params.get('id') || '';

  const [code, setCode] = useState(initialCode);
  const [question, setQuestion] = useState('Deep dive into recent financials and competitive landscape');
  const [activeReportId, setActiveReportId] = useState<string | null>(initialId || null);
  const [chatOpen, setChatOpen] = useState(true);

  const chatPanelRef = useRef<AIChatPanelHandle>(null);
  const questionRef = useRef<HTMLTextAreaElement>(null);
  useAutoResize(questionRef, question, 160);
  const { toast } = useToast();

  const startMutation = useStartResearch();
  const { data: historyList, refetch: refetchHistory } = useListResearch();
  const { data: settings } = useGetSettings();
  const wikiUrl = (settings as any)?.hermes_config?.wiki_url as string | undefined;

  const [wikiPushing, setWikiPushing] = useState(false);
  const [wikiPushHistory, setWikiPushHistory] = useState<WikiPushRecord[]>([]);

  // Fetch push history when active report changes
  useEffect(() => {
    if (!activeReportId) {
      setWikiPushHistory([]);
      return;
    }
    fetch(`/api/wiki/push-history/${activeReportId}`)
      .then(r => r.json())
      .then(data => Array.isArray(data) ? setWikiPushHistory(data) : setWikiPushHistory([]))
      .catch(() => setWikiPushHistory([]));
  }, [activeReportId]);

  const handleWikiPush = async (reportId: string, skipDuplicateCheck = false) => {
    setWikiPushing(true);
    try {
      const apiKey = localStorage.getItem('pirs_api_key') || '';
      const resp = await fetch('/api/wiki/push-ui', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ report_id: reportId, skip_duplicate_check: skipDuplicateCheck }),
      });
      const data = await resp.json();
      if (data.ok) {
        toast({ title: '推送成功', description: '报告已写入 Wiki' });
        // Refresh push history
        fetch(`/api/wiki/push-history/${reportId}`)
          .then(r => r.json())
          .then(d => Array.isArray(d) ? setWikiPushHistory(d) : null)
          .catch(() => null);
      } else if (data.duplicate) {
        // Duplicate warning — let user force-push
        toast({
          title: '近期已推送',
          description: data.error + '。如需重新推送请再次点击"强制推送"。',
          variant: 'destructive',
          action: (
            <button
              onClick={() => handleWikiPush(reportId, true)}
              className="text-xs underline font-mono whitespace-nowrap"
            >
              强制推送
            </button>
          ),
        } as any);
      } else {
        toast({ title: '推送失败', description: data.error || '未知错误', variant: 'destructive' });
      }
    } catch (e) {
      toast({ title: '推送失败', description: String(e), variant: 'destructive' });
    } finally {
      setWikiPushing(false);
    }
  };
  
  // Use polling if report is active and not done
  const { data: activeReport } = useGetResearch(activeReportId || '', {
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

  // Derive chat stock context from the active report
  const selectedStock = activeReport && activeReport.status === 'done'
    ? { code: activeReport.code, name: activeReport.stock_name || activeReport.code }
    : null;

  const handleResearchPrompt = (prompt: string) => {
    if (!chatOpen) setChatOpen(true);
    // Small delay to let panel open first if it was closed
    setTimeout(() => {
      chatPanelRef.current?.sendMessage(prompt);
    }, 50);
  };

  const handleQuoteIntoChat = (quotedText: string) => {
    if (!chatOpen) setChatOpen(true);
    // Small delay to let panel open/render first if it was closed
    setTimeout(() => {
      chatPanelRef.current?.quoteIntoInput(quotedText);
    }, 50);
  };

  const handleDirectSend = (message: string) => {
    if (!chatOpen) setChatOpen(true);
    // Small delay to let panel open/render first if it was closed
    setTimeout(() => {
      chatPanelRef.current?.sendMessage(message);
    }, 50);
  };

  return (
    <div className="flex h-[calc(100vh-3rem)] max-w-[1800px] mx-auto overflow-hidden gap-0">
      {/* Left Sidebar: History & Input */}
      <div className="w-[320px] flex flex-col gap-5 shrink-0 border-r border-border px-5 pb-6 overflow-y-auto">
        <div className="pt-5">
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
              ref={questionRef}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary transition-colors resize-none"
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
          <div className="flex-1 overflow-y-auto space-y-2 pr-1">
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

      {/* Center: Report Viewer */}
      <div className="flex-1 flex flex-col min-w-0 bg-card border-r border-border overflow-hidden relative">
        {activeReportId ? (
          !activeReport ? (
            <div className="flex-1 flex items-center justify-center font-mono text-muted-foreground animate-pulse">
              LOADING REPORT...
            </div>
          ) : (
            <ReportViewer
              report={activeReport}
              onResearchPrompt={activeReport.status === 'done' ? handleResearchPrompt : undefined}
              onQuoteSection={activeReport.status === 'done' ? handleQuoteIntoChat : undefined}
              onDirectSend={activeReport.status === 'done' ? handleDirectSend : undefined}
              onWikiPush={activeReport.status === 'done' && wikiUrl ? () => handleWikiPush(activeReport.id) : undefined}
              wikiPushing={wikiPushing}
              wikiPushHistory={wikiPushHistory}
            />
          )
        ) : (
          <div className="flex-1 flex items-center justify-center font-mono text-muted-foreground/50">
            SELECT A REPORT FROM HISTORY OR INITIATE NEW ANALYSIS
          </div>
        )}

        {/* Chat toggle button (anchored to right edge of report) */}
        <button
          onClick={() => setChatOpen(o => !o)}
          className="absolute top-1/2 -translate-y-1/2 right-0 z-10 flex flex-col items-center gap-1 py-3 px-1 bg-card border border-border border-r-0 text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors"
          title={chatOpen ? '收起 AI 对话' : '展开 AI 对话'}
        >
          {chatOpen ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
          <MessageSquare className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Right: AI Chat Panel (collapsible) */}
      <div
        className={`flex-shrink-0 flex flex-col overflow-hidden transition-all duration-300 ${
          chatOpen ? 'w-[360px]' : 'w-0'
        }`}
      >
        {chatOpen && (
          <AIChatPanel
            ref={chatPanelRef}
            selectedStock={selectedStock}
            apiBase=""
            reportId={activeReportId}
          />
        )}
      </div>
    </div>
  );
}

interface SelectionBubble {
  text: string;
  /** viewport x/y — we'll use fixed positioning */
  x: number;
  y: number;
}

interface ReportViewerProps {
  report: ResearchReport;
  onResearchPrompt?: (prompt: string) => void;
  onQuoteSection?: (text: string) => void;
  onDirectSend?: (message: string) => void;
  onWikiPush?: () => void;
  wikiPushing?: boolean;
  wikiPushHistory?: WikiPushRecord[];
}

function ReportViewer({ report, onResearchPrompt, onQuoteSection, onDirectSend, onWikiPush, wikiPushing, wikiPushHistory = [] }: ReportViewerProps) {
  const [showWikiHistory, setShowWikiHistory] = useState(false);
  const [selectionBubble, setSelectionBubble] = useState<SelectionBubble | null>(null);
  const [bubbleExpanded, setBubbleExpanded] = useState(false);
  const [bubbleInput, setBubbleInput] = useState('');
  const bubbleInputRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Section-level quote bubble state
  const [sectionBubble, setSectionBubble] = useState<{ text: string; right: number; top: number } | null>(null);
  const [sectionBubbleInput, setSectionBubbleInput] = useState('');
  const sectionBubbleInputRef = useRef<HTMLTextAreaElement>(null);

  // Detect text selection within the report container
  const handleMouseUp = useCallback(() => {
    if (!onQuoteSection) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      setSelectionBubble(null);
      setBubbleExpanded(false);
      setBubbleInput('');
      return;
    }
    const selectedText = sel.toString().trim();
    if (!selectedText || selectedText.length < 2) {
      setSelectionBubble(null);
      setBubbleExpanded(false);
      setBubbleInput('');
      return;
    }
    // Ensure the selection is within our container
    if (containerRef.current) {
      const range = sel.getRangeAt(0);
      const ancestor = range.commonAncestorContainer;
      if (!containerRef.current.contains(ancestor)) {
        setSelectionBubble(null);
        setBubbleExpanded(false);
        setBubbleInput('');
        return;
      }
      // Position bubble above the end of the selection
      const rect = range.getBoundingClientRect();
      setBubbleExpanded(false);
      setBubbleInput('');
      setSelectionBubble({
        text: selectedText,
        x: rect.left + rect.width / 2,
        y: rect.top - 8,
      });
    }
  }, [onQuoteSection]);

  // Focus the bubble input when it expands
  useEffect(() => {
    if (bubbleExpanded) {
      setTimeout(() => bubbleInputRef.current?.focus(), 30);
    }
  }, [bubbleExpanded]);

  // Focus the section bubble input when it appears
  useEffect(() => {
    if (sectionBubble) {
      setTimeout(() => sectionBubbleInputRef.current?.focus(), 30);
    }
  }, [sectionBubble]);

  // Dismiss bubble when clicking outside or starting a new selection
  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      // If clicking the selection bubble itself, don't dismiss
      const bubbleEl = document.getElementById('selection-quote-bubble');
      if (bubbleEl && bubbleEl.contains(e.target as Node)) return;
      // If bubble was expanded (user had started typing), fall back to fill-input behavior
      if (bubbleExpanded && selectionBubble && onQuoteSection) {
        onQuoteSection(selectionBubble.text);
      }
      setSelectionBubble(null);
      setBubbleExpanded(false);
      setBubbleInput('');

      // Dismiss section bubble if clicking outside it
      const sectionBubbleEl = document.getElementById('section-quote-bubble');
      if (sectionBubbleEl && sectionBubbleEl.contains(e.target as Node)) return;
      if (sectionBubble && onQuoteSection && sectionBubbleInput.trim() === '') {
        // No input typed yet — just dismiss silently
      } else if (sectionBubble && onQuoteSection && sectionBubbleInput.trim()) {
        // Had typed something — fall back to fill-input
        onQuoteSection(sectionBubble.text);
      }
      setSectionBubble(null);
      setSectionBubbleInput('');
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [bubbleExpanded, selectionBubble, onQuoteSection, sectionBubble, sectionBubbleInput]);

  // Expand the bubble to show the inline input form
  const handleBubbleExpand = () => {
    if (!selectionBubble) return;
    setBubbleExpanded(true);
  };

  // Fallback: fill input box and dismiss
  const dismissWithFallback = () => {
    if (selectionBubble && onQuoteSection) {
      onQuoteSection(selectionBubble.text);
    }
    setSelectionBubble(null);
    setBubbleExpanded(false);
    setBubbleInput('');
    window.getSelection()?.removeAllRanges();
  };

  // Send directly from the bubble
  const handleBubbleSend = () => {
    if (!selectionBubble || !bubbleInput.trim()) return;
    const formatted = `关于以下内容：\n\n> ${selectionBubble.text.trim()}\n\n${bubbleInput.trim()}`;
    if (onDirectSend) {
      onDirectSend(formatted);
    } else if (onQuoteSection) {
      onQuoteSection(selectionBubble.text);
    }
    setSelectionBubble(null);
    setBubbleExpanded(false);
    setBubbleInput('');
    window.getSelection()?.removeAllRanges();
  };

  const handleBubbleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (bubbleInput.trim()) {
        handleBubbleSend();
      }
    } else if (e.key === 'Escape') {
      dismissWithFallback();
    }
  };

  // Open section bubble anchored to the clicked button
  const handleSectionQuoteClick = (e: React.MouseEvent<HTMLButtonElement>, text: string) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    setSectionBubbleInput('');
    setSectionBubble({ text, right: window.innerWidth - rect.right, top: rect.bottom + 4 });
  };

  // Send from section bubble
  const handleSectionBubbleSend = () => {
    if (!sectionBubble || !sectionBubbleInput.trim()) return;
    const formatted = `关于以下内容：\n\n> ${sectionBubble.text.trim()}\n\n${sectionBubbleInput.trim()}`;
    if (onDirectSend) {
      onDirectSend(formatted);
    } else if (onQuoteSection) {
      onQuoteSection(sectionBubble.text);
    }
    setSectionBubble(null);
    setSectionBubbleInput('');
  };

  // Keyboard handler for section bubble
  const handleSectionBubbleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (sectionBubbleInput.trim()) handleSectionBubbleSend();
    } else if (e.key === 'Escape') {
      if (onQuoteSection && sectionBubble) onQuoteSection(sectionBubble.text);
      setSectionBubble(null);
      setSectionBubbleInput('');
    }
  };

  // Bubble textarea max height: ~4 rows of 11px text (line-height ~16px) + padding
  const BUBBLE_MAX_HEIGHT = 72;
  useAutoResize(bubbleInputRef, bubbleInput, BUBBLE_MAX_HEIGHT);
  useAutoResize(sectionBubbleInputRef, sectionBubbleInput, BUBBLE_MAX_HEIGHT);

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
    <div ref={containerRef} onMouseUp={handleMouseUp} className="flex-1 overflow-y-auto">
      {/* Section-level quote bubble (anchored to button) */}
      {sectionBubble && (
        <div
          id="section-quote-bubble"
          style={{
            position: 'fixed',
            right: sectionBubble.right,
            top: sectionBubble.top,
            zIndex: 50,
          }}
        >
          <div className="flex flex-col gap-1.5 bg-card border border-primary/60 shadow-lg p-2 min-w-[260px]">
            {/* Quoted text preview */}
            <div className="text-[10px] font-mono text-muted-foreground border-l-2 border-primary/40 pl-1.5 line-clamp-2 leading-relaxed">
              {sectionBubble.text.length > 80
                ? sectionBubble.text.slice(0, 80) + '…'
                : sectionBubble.text}
            </div>
            {/* Input row */}
            <div className="flex items-start gap-1.5">
              <textarea
                ref={sectionBubbleInputRef}
                rows={1}
                value={sectionBubbleInput}
                onChange={(e) => { setSectionBubbleInput(e.target.value); }}
                onKeyDown={handleSectionBubbleKeyDown}
                placeholder="输入你的问题…"
                className="flex-1 bg-background border border-border px-2 py-1 text-[11px] font-mono text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary transition-colors resize-none overflow-hidden"
              />
              <button
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleSectionBubbleSend}
                disabled={!sectionBubbleInput.trim()}
                className="flex items-center justify-center w-6 h-6 bg-primary text-primary-foreground disabled:opacity-40 hover:bg-primary/90 transition-colors flex-shrink-0"
                title="发送 (Enter)"
              >
                <Send className="w-3 h-3" />
              </button>
            </div>
            <p className="text-[9px] font-mono text-muted-foreground/50">Esc 或点击外部 → 填入输入框</p>
          </div>
        </div>
      )}

      {/* Text-selection quote bubble */}
      {selectionBubble && onQuoteSection && (
        <div
          id="selection-quote-bubble"
          style={{
            position: 'fixed',
            left: selectionBubble.x,
            top: selectionBubble.y,
            transform: 'translate(-50%, -100%)',
            zIndex: 50,
          }}
        >
          {!bubbleExpanded ? (
            /* Collapsed: single button */
            <button
              onMouseDown={(e) => e.preventDefault()} // prevent selection loss
              onClick={handleBubbleExpand}
              className="flex items-center gap-1.5 px-2.5 py-1.5 bg-card border border-primary/60 text-foreground text-[11px] font-mono shadow-lg hover:bg-primary/10 hover:border-primary transition-colors whitespace-nowrap"
            >
              <Quote className="w-3 h-3 text-primary flex-shrink-0" />
              引用追问
            </button>
          ) : (
            /* Expanded: inline input form */
            <div className="flex flex-col gap-1.5 bg-card border border-primary/60 shadow-lg p-2 min-w-[240px]">
              {/* Quoted text preview */}
              <div className="text-[10px] font-mono text-muted-foreground border-l-2 border-primary/40 pl-1.5 line-clamp-2 leading-relaxed">
                {selectionBubble.text.length > 80
                  ? selectionBubble.text.slice(0, 80) + '…'
                  : selectionBubble.text}
              </div>
              {/* Input row */}
              <div className="flex items-start gap-1.5">
                <textarea
                  ref={bubbleInputRef}
                  rows={1}
                  value={bubbleInput}
                  onChange={(e) => { setBubbleInput(e.target.value); }}
                  onKeyDown={handleBubbleKeyDown}
                  placeholder="输入你的问题…"
                  className="flex-1 bg-background border border-border px-2 py-1 text-[11px] font-mono text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary transition-colors resize-none overflow-hidden"
                />
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleBubbleSend}
                  disabled={!bubbleInput.trim()}
                  className="flex items-center justify-center w-6 h-6 bg-primary text-primary-foreground disabled:opacity-40 hover:bg-primary/90 transition-colors flex-shrink-0"
                  title="发送 (Enter)"
                >
                  <Send className="w-3 h-3" />
                </button>
              </div>
              <p className="text-[9px] font-mono text-muted-foreground/50">Esc 或点击外部 → 填入输入框</p>
            </div>
          )}
          {/* Small caret */}
          <div className="absolute left-1/2 -translate-x-1/2 top-full w-0 h-0 border-l-4 border-r-4 border-t-4 border-l-transparent border-r-transparent border-t-primary/60" />
        </div>
      )}

      {/* Header */}
      <div className="p-6 border-b border-border bg-muted/20">
        <div className="flex items-center gap-4 mb-4">
          <h2 className="text-3xl font-mono font-bold text-foreground">{report.code}</h2>
          <span className="text-xl text-muted-foreground">{report.stock_name}</span>
          <span className="ml-auto text-sm font-mono text-muted-foreground">
            {new Date(report.created_at).toLocaleString()}
          </span>
          {(onWikiPush || wikiPushHistory.length > 0) && (
            <div className="flex flex-col items-end gap-1 shrink-0">
              <div className="flex items-center gap-2">
                {/* Last push badge */}
                {wikiPushHistory.length > 0 && (
                  <button
                    onClick={() => setShowWikiHistory(v => !v)}
                    className="flex items-center gap-1 text-[10px] font-mono text-muted-foreground hover:text-foreground transition-colors"
                    title="查看推送历史"
                  >
                    {wikiPushHistory[0].status === 'success'
                      ? <CheckCircle2 className="w-3 h-3 text-green-500 flex-shrink-0" />
                      : <XCircle className="w-3 h-3 text-destructive flex-shrink-0" />
                    }
                    {new Date(wikiPushHistory[0].pushed_at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    {showWikiHistory ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>
                )}
                {onWikiPush && (
                  <button
                    onClick={onWikiPush}
                    disabled={wikiPushing}
                    className="flex items-center gap-1.5 px-3 py-1.5 border border-border text-muted-foreground hover:border-primary hover:text-primary font-mono text-xs uppercase transition-colors disabled:opacity-50"
                    title="将此报告推送到 Wiki"
                  >
                    {wikiPushing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    {wikiPushing ? '推送中...' : '推送到 Wiki'}
                  </button>
                )}
              </div>
              {/* Push history dropdown */}
              {showWikiHistory && wikiPushHistory.length > 0 && (
                <div className="w-[300px] border border-border bg-card shadow-lg z-10">
                  <div className="flex items-center gap-1.5 px-3 py-2 border-b border-border">
                    <History className="w-3.5 h-3.5 text-primary" />
                    <span className="font-mono text-xs text-muted-foreground uppercase">推送历史</span>
                  </div>
                  <div className="max-h-[200px] overflow-y-auto">
                    {wikiPushHistory.map(record => (
                      <div key={record.id} className="flex items-start gap-2 px-3 py-2 border-b border-border/50 last:border-0">
                        {record.status === 'success'
                          ? <CheckCircle2 className="w-3.5 h-3.5 text-green-500 flex-shrink-0 mt-0.5" />
                          : <XCircle className="w-3.5 h-3.5 text-destructive flex-shrink-0 mt-0.5" />
                        }
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[10px] text-foreground">
                              {record.pushed_by === 'hermes' ? 'Hermes' : '手动'}
                            </span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {new Date(record.pushed_at).toLocaleString('zh-CN')}
                            </span>
                          </div>
                          {record.error_message && (
                            <div className="text-[10px] text-destructive mt-0.5 truncate" title={record.error_message}>
                              {record.error_message}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="bg-background border border-border p-4 font-mono text-sm text-foreground/80">
          <span className="text-primary mr-2">Q:</span> {report.question}
        </div>
        {report.summary && (
          <div className="mt-4 text-base leading-relaxed text-foreground/90">
            {report.summary}
          </div>
        )}

        {/* Research-linked quick prompts */}
        {onResearchPrompt && (
          <div className="mt-4 flex flex-wrap gap-2">
            <span className="text-[10px] font-mono text-muted-foreground uppercase self-center mr-1">快问：</span>
            {RESEARCH_PROMPTS.map((rp) => (
              <button
                key={rp.label}
                onClick={() => onResearchPrompt(rp.prompt)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 border border-border bg-background hover:border-primary/50 hover:bg-primary/5 transition-colors text-xs font-mono text-muted-foreground hover:text-foreground"
              >
                <rp.icon className="w-3 h-3 text-primary flex-shrink-0" />
                {rp.label}
              </button>
            ))}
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
          <div className="border border-border group/section">
            <div className="bg-muted/30 border-b border-border p-3 flex items-center justify-between">
              <h3 className="font-mono font-bold text-sm uppercase">MD&A Analysis</h3>
              {onQuoteSection && (
                <button
                  onClick={(e) => handleSectionQuoteClick(e, report.mda_analysis!)}
                  className="opacity-0 group-hover/section:opacity-100 flex items-center gap-1.5 px-2 py-1 border border-border bg-background hover:border-primary/50 hover:bg-primary/5 transition-all text-[10px] font-mono text-muted-foreground hover:text-foreground"
                  title="引用这段内容追问 AI"
                >
                  <Quote className="w-3 h-3 text-primary" />
                  引用追问
                </button>
              )}
            </div>
            <div className="p-4 prose prose-sm dark:prose-invert max-w-none font-sans text-foreground/80 leading-relaxed whitespace-pre-wrap">
              {report.mda_analysis}
            </div>
          </div>
        )}

        {report.industry_analysis && (
          <div className="border border-border group/section">
            <div className="bg-muted/30 border-b border-border p-3 flex items-center justify-between">
              <h3 className="font-mono font-bold text-sm uppercase">Industry Dynamics</h3>
              {onQuoteSection && (
                <button
                  onClick={(e) => handleSectionQuoteClick(e, report.industry_analysis!)}
                  className="opacity-0 group-hover/section:opacity-100 flex items-center gap-1.5 px-2 py-1 border border-border bg-background hover:border-primary/50 hover:bg-primary/5 transition-all text-[10px] font-mono text-muted-foreground hover:text-foreground"
                  title="引用这段内容追问 AI"
                >
                  <Quote className="w-3 h-3 text-primary" />
                  引用追问
                </button>
              )}
            </div>
            <div className="p-4 prose prose-sm dark:prose-invert max-w-none font-sans text-foreground/80 leading-relaxed whitespace-pre-wrap">
              {report.industry_analysis}
            </div>
          </div>
        )}

        {report.competition_analysis && (
          <div className="border border-border group/section">
            <div className="bg-muted/30 border-b border-border p-3 flex items-center justify-between">
              <h3 className="font-mono font-bold text-sm uppercase">Competitive Landscape</h3>
              {onQuoteSection && (
                <button
                  onClick={(e) => handleSectionQuoteClick(e, report.competition_analysis!)}
                  className="opacity-0 group-hover/section:opacity-100 flex items-center gap-1.5 px-2 py-1 border border-border bg-background hover:border-primary/50 hover:bg-primary/5 transition-all text-[10px] font-mono text-muted-foreground hover:text-foreground"
                  title="引用这段内容追问 AI"
                >
                  <Quote className="w-3 h-3 text-primary" />
                  引用追问
                </button>
              )}
            </div>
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
