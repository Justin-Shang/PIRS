import { useState, useEffect, useRef, useCallback } from 'react';
import { useAutoResize } from '@/hooks/useAutoResize';
import { useNotificationPrefs, playNotificationSound } from '@/hooks/useNotificationPrefs';
import { Link } from 'wouter';
import { useResearchBadge } from '@/context/ResearchBadgeContext';
import {
  Bot, Plus, Send, Square, MessageSquare, Loader2,
  ChevronDown, ChevronRight, Wrench, CheckCircle2, Clock,
  FileText, X, Search, ExternalLink, RefreshCw, Microscope, RotateCcw, MoreHorizontal,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark } from 'react-syntax-highlighter/dist/esm/styles/prism';

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');

function apiFetch(path: string, opts?: RequestInit) {
  return fetch(`${BASE}/api${path}`, {
    ...opts,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(opts?.headers || {}),
    },
  });
}

interface Conversation {
  id: string;
  title: string;
  status: string;
  reportId?: string | null;
  stockCode?: string | null;
  stockName?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ReportOption {
  id: string;
  code: string;
  stockName: string;
  question: string;
  status: string;
  createdAt: string;
}

interface ToolCall {
  callId: string;
  name: string;
  status: 'running' | 'done';
  input?: string;
  output?: string;
  collapsed: boolean;
}

interface Message {
  id?: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  streaming?: boolean;
  toolCalls?: ToolCall[];
  /** Discriminates ephemeral system notice bubbles (not persisted to DB) */
  systemKind?: 'research-pending' | 'research-done' | 'research-error' | 'report-switch' | 'session-reset';
  /** ISO timestamp from DB — only present on persisted messages */
  createdAt?: string;
}

// ── Report picker modal ──
function ReportPickerModal({
  reports,
  onSelect,
  onClose,
  onTriggerResearch,
}: {
  reports: ReportOption[];
  onSelect: (report: ReportOption | null) => void;
  onClose: () => void;
  onTriggerResearch?: (code: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [newResearchCode, setNewResearchCode] = useState('');
  const filtered = reports.filter(r =>
    !query ||
    r.stockName.includes(query) ||
    r.code.includes(query) ||
    r.question.includes(query)
  );

  const handleTrigger = () => {
    const code = newResearchCode.trim().toUpperCase();
    if (!code) return;
    onTriggerResearch?.(code);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onClose}>
      <div
        className="bg-card border border-border w-full max-w-lg mx-4 flex flex-col shadow-xl"
        style={{ maxHeight: '85vh' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <span className="font-mono font-bold text-sm uppercase text-foreground flex items-center gap-2">
            <FileText className="w-4 h-4 text-primary" /> 关联研究报告
          </span>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Trigger new research */}
        {onTriggerResearch && (
          <div className="px-4 py-3 border-b border-border bg-primary/5">
            <div className="font-mono text-[10px] uppercase text-muted-foreground mb-2 flex items-center gap-1.5">
              <Microscope className="w-3 h-3" /> 发起新研究
            </div>
            <div className="flex gap-2">
              <input
                value={newResearchCode}
                onChange={e => setNewResearchCode(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') handleTrigger(); }}
                placeholder="输入股票代码，如 000001.SZ"
                className="flex-1 bg-background border border-border px-3 py-1.5 font-mono text-xs text-foreground placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary"
              />
              <button
                onClick={handleTrigger}
                disabled={!newResearchCode.trim()}
                className="shrink-0 px-3 py-1.5 bg-primary text-primary-foreground font-mono text-xs uppercase font-bold disabled:opacity-40 hover:bg-primary/90 transition-colors"
              >
                发起
              </button>
            </div>
            <p className="font-mono text-[10px] text-muted-foreground/60 mt-1.5">
              研究完成后将自动关联到本次对话
            </p>
          </div>
        )}

        {/* Search */}
        <div className="px-4 py-3 border-b border-border">
          <div className="flex items-center gap-2 border border-border bg-background px-3 py-2">
            <Search className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <input
              autoFocus
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="搜索已有报告：股票名称、代码或问题…"
              className="flex-1 bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground/50 focus:outline-none"
            />
          </div>
        </div>

        {/* Report list */}
        <div className="flex-1 overflow-y-auto divide-y divide-border/50">
          {/* No report option */}
          <button
            onClick={() => onSelect(null)}
            className="w-full text-left px-4 py-3 hover:bg-muted/40 transition-colors"
          >
            <div className="font-mono text-xs text-muted-foreground italic">不关联报告，直接对话</div>
          </button>

          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center font-mono text-xs text-muted-foreground">
              {reports.length === 0 ? '暂无已完成的研究报告' : '没有匹配的报告'}
            </div>
          ) : (
            filtered.map(r => (
              <button
                key={r.id}
                onClick={() => onSelect(r)}
                className="w-full text-left px-4 py-3 hover:bg-muted/40 transition-colors"
              >
                <div className="flex items-start gap-3">
                  <div className="shrink-0 mt-0.5">
                    <span className="inline-block px-1.5 py-0.5 border border-primary/40 text-primary font-mono text-[10px] font-bold">
                      {r.code}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-xs font-semibold text-foreground">{r.stockName}</div>
                    <div className="font-mono text-[11px] text-muted-foreground mt-0.5 truncate">{r.question}</div>
                    <div className="font-mono text-[10px] text-muted-foreground/50 mt-1">
                      {new Date(r.createdAt).toLocaleDateString('zh-CN')}
                    </div>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

// ── Tool name → Chinese label mapping ──
const TOOL_LABELS: Record<string, string> = {
  web_search: '联网搜索',
  search: '联网搜索',
  brave_search: '联网搜索',
  google_search: '联网搜索',
  code_interpreter: '代码执行',
  python: '代码执行',
  bash: '命令执行',
  shell: '命令执行',
  text_editor: '文件编辑',
  str_replace_editor: '文件编辑',
  read_file: '读取文件',
  write_file: '写入文件',
  computer: '电脑操作',
  screenshot: '截图',
  push_to_wiki: '推送 Wiki',
};

function getToolLabel(name: string): string {
  return TOOL_LABELS[name] ?? TOOL_LABELS[name.toLowerCase()] ?? name;
}

// Produce a short text summary of the tool input for the collapsed header
function summarizeInput(name: string, inputStr?: string): string {
  if (!inputStr) return '';
  try {
    const input = JSON.parse(inputStr);
    const lname = name.toLowerCase();
    if (lname.includes('search')) {
      const q = input.query ?? input.q ?? input.search_query ?? '';
      return typeof q === 'string' ? q.slice(0, 80) : '';
    }
    if (lname === 'code_interpreter' || lname === 'python') {
      const code: string = input.code ?? input.source ?? '';
      return code ? code.split('\n')[0].slice(0, 80) : '';
    }
    if (lname === 'bash' || lname === 'shell') {
      return String(input.command ?? input.cmd ?? '').slice(0, 80);
    }
    if (lname.includes('file') || lname.includes('editor')) {
      return String(input.path ?? input.file_path ?? '').slice(0, 80);
    }
    if (lname === 'push_to_wiki') {
      return String(input.title ?? input.page_title ?? '').slice(0, 80);
    }
    // Generic fallback: first string value
    const firstStr = Object.values(input).find((v): v is string => typeof v === 'string');
    return firstStr ? firstStr.slice(0, 80) : '';
  } catch {
    return inputStr.slice(0, 80);
  }
}

// Produce a short text summary of the tool output for the collapsed header
function summarizeOutput(name: string, outputStr?: string): string {
  if (!outputStr) return '';
  try {
    const output = JSON.parse(outputStr);
    const lname = name.toLowerCase();
    if (lname.includes('search')) {
      const results = Array.isArray(output)
        ? output
        : (output.results ?? output.organic ?? output.items ?? []);
      if (Array.isArray(results) && results.length > 0) {
        const first = results[0];
        const title: string = first.title ?? first.name ?? '';
        return `${results.length} 条结果${title ? ' · ' + title.slice(0, 40) : ''}`;
      }
      if (typeof output === 'string') return output.slice(0, 80);
      return '无结果';
    }
    if (lname === 'code_interpreter' || lname === 'python') {
      const out: string = output.stdout ?? output.output ?? output.result ?? '';
      if (typeof out === 'string') return out.split('\n')[0].slice(0, 80);
      return '';
    }
    if (lname === 'bash' || lname === 'shell') {
      const out: string = output.stdout ?? output.output ?? output.result ?? '';
      if (typeof out === 'string') return out.split('\n')[0].slice(0, 80);
      return '';
    }
    if (lname === 'push_to_wiki') {
      if (output.ok === true) return '已成功推送到 Wiki';
      if (output.ok === false) return `推送失败：${String(output.error || '未知错误').slice(0, 60)}`;
    }
    if (typeof output === 'string') return output.slice(0, 80);
    if (Array.isArray(output)) return `${output.length} 项结果`;
    const firstStr = Object.values(output).find((v): v is string => typeof v === 'string');
    return firstStr ? firstStr.slice(0, 80) : '';
  } catch {
    // Plain string output
    const s = outputStr.trim();
    return s.split('\n')[0].slice(0, 80);
  }
}

// Parse wiki push result from an output string
function parseWikiPushResult(outputStr?: string): { ok: boolean; error?: string } | null {
  if (!outputStr) return null;
  try {
    const parsed = JSON.parse(outputStr);
    if (typeof parsed.ok === 'boolean') return { ok: parsed.ok, error: parsed.error };
  } catch {}
  return null;
}

// ── Tool call collapsible card ──
function ToolCallCard({ call, onToggle }: { call: ToolCall; onToggle: () => void }) {
  const isDone = call.status === 'done';
  const label = getToolLabel(call.name);
  const inputSummary = summarizeInput(call.name, call.input);
  const outputSummary = summarizeOutput(call.name, call.output);
  const isWikiPush = call.name.toLowerCase() === 'push_to_wiki';
  const wikiResult = isWikiPush && isDone ? parseWikiPushResult(call.output) : null;

  return (
    <div className="border border-border/60 bg-background/50 text-xs font-mono mt-2 first:mt-0">
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-muted/30 transition-colors text-left"
      >
        {isDone ? (
          <CheckCircle2 className={`w-3 h-3 shrink-0 ${isWikiPush && wikiResult?.ok === false ? 'text-red-400/70' : 'text-primary/70'}`} />
        ) : (
          <Clock className="w-3 h-3 text-amber-500 shrink-0 animate-pulse" />
        )}
        <Wrench className="w-3 h-3 text-muted-foreground shrink-0" />
        {/* Chinese label */}
        <span className="text-foreground/80 font-semibold shrink-0">{label}</span>
        {/* Raw name if label differs */}
        {label !== call.name && (
          <span className="text-muted-foreground/50 shrink-0">({call.name})</span>
        )}
        {/* Inline summary when collapsed */}
        {call.collapsed && (
          <span className="text-muted-foreground truncate flex-1 min-w-0">
            {isDone && outputSummary
              ? <span className={isWikiPush ? (wikiResult?.ok === false ? 'text-red-400/80' : 'text-primary/70') : 'text-foreground/60'}> · {outputSummary}</span>
              : inputSummary
                ? <span> · {inputSummary}</span>
                : null}
          </span>
        )}
        {!call.collapsed && <span className="flex-1" />}
        {call.collapsed ? (
          <ChevronRight className="w-3 h-3 text-muted-foreground shrink-0" />
        ) : (
          <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" />
        )}
      </button>

      {/* Wiki push result banner — shown inline even when collapsed */}
      {isWikiPush && isDone && wikiResult && (
        <div className={`px-3 py-2 border-t flex items-start gap-2 ${wikiResult.ok ? 'border-primary/20 bg-primary/5' : 'border-red-500/20 bg-red-500/5'}`}>
          {wikiResult.ok ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-primary shrink-0 mt-0.5" />
              <div>
                <span className="text-primary font-semibold">已推送到 Wiki</span>
                {inputSummary && (
                  <span className="text-muted-foreground ml-1.5">· {inputSummary}</span>
                )}
              </div>
            </>
          ) : (
            <>
              <span className="text-red-400 font-semibold shrink-0">推送失败</span>
              <span className="text-red-400/80 break-all">{wikiResult.error || '未知错误'}</span>
            </>
          )}
        </div>
      )}

      {!call.collapsed && (
        <div className="border-t border-border/40 px-3 py-2 space-y-2">
          {call.input && (
            <div>
              <div className="text-muted-foreground/60 text-[10px] uppercase mb-1">输入</div>
              {/* Show human-readable summary first if available */}
              {inputSummary && (
                <div className="text-primary/80 mb-1 truncate">{inputSummary}</div>
              )}
              <pre className="text-muted-foreground whitespace-pre-wrap break-all leading-relaxed max-h-32 overflow-y-auto text-[11px]">
                {tryPrettyJson(call.input)}
              </pre>
            </div>
          )}
          {call.output && (
            <div>
              <div className="text-muted-foreground/60 text-[10px] uppercase mb-1">输出</div>
              {/* Show human-readable summary first if available */}
              {outputSummary && (
                <div className="text-foreground/70 mb-1 truncate">{outputSummary}</div>
              )}
              <pre className="text-foreground/80 whitespace-pre-wrap break-all leading-relaxed max-h-48 overflow-y-auto text-[11px]">
                {tryPrettyJson(call.output)}
              </pre>
            </div>
          )}
          {!isDone && !call.output && (
            <div className="flex items-center gap-2 text-amber-500/80">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>执行中…</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function tryPrettyJson(s: string): string {
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}

// ── Markdown renderer for assistant messages ──
function MarkdownContent({ content, streaming }: { content: string; streaming?: boolean }) {
  return (
    <div className="prose prose-sm prose-invert max-w-none
      prose-p:my-1.5 prose-p:leading-relaxed
      prose-headings:font-mono prose-headings:font-bold prose-headings:text-foreground
      prose-h1:text-base prose-h2:text-sm prose-h3:text-sm
      prose-ul:my-1.5 prose-ol:my-1.5 prose-li:my-0.5
      prose-li:marker:text-primary/60
      prose-strong:text-foreground prose-strong:font-semibold
      prose-em:text-foreground/80
      prose-code:text-primary prose-code:bg-primary/10 prose-code:px-1 prose-code:py-0.5 prose-code:rounded-none prose-code:font-mono prose-code:text-xs prose-code:before:content-none prose-code:after:content-none
      prose-pre:bg-transparent prose-pre:p-0 prose-pre:my-2
      prose-blockquote:border-l-primary/40 prose-blockquote:text-muted-foreground prose-blockquote:not-italic
      prose-hr:border-border
      prose-a:text-primary prose-a:no-underline hover:prose-a:underline
      font-mono text-sm text-foreground"
    >
      <ReactMarkdown
        components={{
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || '');
            const isBlock = !!match;
            if (isBlock) {
              return (
                <SyntaxHighlighter
                  style={oneDark}
                  language={match[1]}
                  PreTag="div"
                  customStyle={{
                    margin: 0,
                    padding: '0.75rem 1rem',
                    fontSize: '0.75rem',
                    lineHeight: '1.5',
                    borderRadius: 0,
                    border: '1px solid hsl(var(--border))',
                    background: 'hsl(var(--background))',
                  }}
                  codeTagProps={{ style: { fontFamily: 'var(--font-mono, monospace)' } }}
                >
                  {String(children).replace(/\n$/, '')}
                </SyntaxHighlighter>
              );
            }
            return (
              <code className={className} {...props}>
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
      {streaming && content && (
        <span className="inline-block w-1 h-4 ml-0.5 bg-primary animate-pulse align-text-bottom" />
      )}
    </div>
  );
}

interface PendingResearch {
  reportId: string;
  code: string;
  stockName?: string;
  /** The conversation ID to link the report to when complete */
  conversationId: string | null;
  /** ID of the ephemeral system notice message injected into the message list */
  noticeId: string;
  /** 'pending' while running; 'error' if failed; 'completed' once done */
  status?: 'pending' | 'error' | 'completed';
  /** Error message from the research pipeline (status === 'error') */
  errorMessage?: string;
  /** Unix ms timestamp when this item was created, used for 30-min expiry */
  startedAt?: number;
  /** Unix ms timestamp when research completed, used for 24-hour expiry of completed banner */
  completedAt?: number;
}

const PENDING_RESEARCH_KEY = 'pirs:pendingResearch';
const PENDING_RESEARCH_TTL_MS = 30 * 60 * 1000; // 30 minutes
const COMPLETED_RESEARCH_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function formatDuration(ms: number): string {
  const totalSecs = Math.round(ms / 1000);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return mins > 0 ? `${mins} 分 ${secs} 秒` : `${secs} 秒`;
}

function loadPendingResearchFromStorage(): PendingResearch[] {
  try {
    const raw = localStorage.getItem(PENDING_RESEARCH_KEY);
    if (!raw) return [];
    const items: PendingResearch[] = JSON.parse(raw);
    const now = Date.now();
    return items.filter(item => {
      // Completed banners expire after 24h
      if (item.status === 'completed') {
        return item.completedAt ? (now - item.completedAt) < COMPLETED_RESEARCH_TTL_MS : false;
      }
      // Pending/error items expire after 30 min
      return !item.startedAt || (now - item.startedAt) < PENDING_RESEARCH_TTL_MS;
    });
  } catch {
    return [];
  }
}

function savePendingResearchToStorage(items: PendingResearch[]) {
  try {
    // Only persist pending/active items (not errors that have already been seen)
    localStorage.setItem(PENDING_RESEARCH_KEY, JSON.stringify(items));
  } catch {
    // storage quota exceeded — silently ignore
  }
}

export default function TongtianxiaoPage() {
  const { clearBadge } = useResearchBadge();
  const { browserPushEnabled, soundEnabled } = useNotificationPrefs();

  // Clear the sidebar badge as soon as the user opens this page
  useEffect(() => {
    clearBadge();
  }, [clearBadge]);

  const [configured, setConfigured] = useState<boolean | null>(null);
  const [configErrorDetail, setConfigErrorDetail] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [showReportPicker, setShowReportPicker] = useState(false);
  const [reportPickerMode, setReportPickerMode] = useState<'new' | 'switch'>('new');
  const [availableReports, setAvailableReports] = useState<ReportOption[]>([]);
  const [loadingReports, setLoadingReports] = useState(false);
  const [pendingResearch, setPendingResearch] = useState<PendingResearch[]>(() => loadPendingResearchFromStorage());
  const [bannerExpanded, setBannerExpanded] = useState(false);
  const [reportSwitchNotice, setReportSwitchNotice] = useState<string | null>(null);
  const [resetSessionLoading, setResetSessionLoading] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const settingsMenuRef = useRef<HTMLDivElement>(null);
  const reportSwitchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const pendingResearchRef = useRef<PendingResearch[]>([]);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useAutoResize(inputRef, input, 120);

  // Check if Hermes is configured
  useEffect(() => {
    apiFetch('/tongtianxiao/check')
      .then(r => r.json())
      .then((d: { configured: boolean; error?: string; detail?: string }) => {
        setConfigured(d.configured);
        if (!d.configured && d.detail) {
          setConfigErrorDetail(d.detail);
        }
      })
      .catch(() => setConfigured(false));
  }, []);

  // Load conversation list
  const loadConversations = useCallback(async () => {
    setLoadingConvs(true);
    try {
      const r = await apiFetch('/tongtianxiao/conversations');
      const data = await r.json();
      setConversations(Array.isArray(data) ? data : []);
    } finally {
      setLoadingConvs(false);
    }
  }, []);

  useEffect(() => { loadConversations(); }, [loadConversations]);

  // Load messages when active conversation changes
  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      setActiveConv(null);
      return;
    }
    setLoadingMsgs(true);

    // Load messages and conversation detail in parallel
    Promise.all([
      apiFetch(`/tongtianxiao/conversations/${activeId}/messages`).then(r => r.json()),
      apiFetch(`/tongtianxiao/conversations/${activeId}`).then(r => r.json()),
    ])
      .then(([msgs, conv]) => {
        const baseMessages: Message[] = Array.isArray(msgs)
          ? msgs.map((m: Message) => {
              if (m.role === 'system' && m.id) {
                // Distinguish persisted system message types by content prefix
                if (typeof m.content === 'string' && m.content.startsWith('已完成') && m.content.includes('的研究并关联')) {
                  return { ...m, systemKind: 'research-done' as const };
                }
                if (typeof m.content === 'string' && m.content.startsWith('已触发') && m.content.includes('的研究分析')) {
                  return { ...m, systemKind: 'research-pending' as const };
                }
                if (typeof m.content === 'string' && m.content === '会话已手动重置') {
                  return { ...m, systemKind: 'session-reset' as const };
                }
                return { ...m, systemKind: 'report-switch' as const };
              }
              return m;
            })
          : [];

        // IDs already present from DB — used to avoid double-rendering persisted notices
        const baseMessageIds = new Set(baseMessages.map(m => m.id).filter(Boolean));

        // Re-inject ephemeral notices for any pending/error/completed research items tied to this
        // conversation that are NOT already represented by a persisted DB message. Items whose
        // noticeId matches a DB message are already rendered via baseMessages (pending or done),
        // EXCEPT for error items whose DB message still shows the original pending content — those
        // must override the DB row so the user sees the error state.
        const now = Date.now();
        const errorOverrideIds = new Set<string>();
        const restored = pendingResearchRef.current.filter(item => {
          if (item.conversationId !== activeId) return false;
          if (item.status === 'error') {
            if (item.noticeId && baseMessageIds.has(item.noticeId)) {
              // Override the DB pending row with the error version
              errorOverrideIds.add(item.noticeId);
            }
            return true;
          }
          // For pending/completed: skip if the DB already has the message (avoids duplicates)
          if (item.noticeId && baseMessageIds.has(item.noticeId)) return false;
          if (!item.status || item.status === 'pending') return true;
          // completed items: restore within 24-hour TTL
          if (item.status === 'completed') {
            return item.completedAt ? (now - item.completedAt) < COMPLETED_RESEARCH_TTL_MS : false;
          }
          return false;
        });
        const notices: Message[] = restored.map(item => {
          if (item.status === 'error') {
            return {
              id: item.noticeId,
              role: 'system' as const,
              content: item.errorMessage
                ? `**${item.code}** 研究失败：${item.errorMessage}`
                : `**${item.code}** 研究失败`,
              systemKind: 'research-error' as const,
            };
          }
          if (item.status === 'completed') {
            return {
              id: item.noticeId,
              role: 'system' as const,
              content: `**${item.code}** 研究已完成，报告已自动关联到本次对话`,
              systemKind: 'research-done' as const,
            };
          }
          return {
            id: item.noticeId,
            role: 'system' as const,
            content: `已触发 **${item.code}** 的研究分析，预计 5 分钟完成，完成后将自动关联到本次对话…`,
            systemKind: 'research-pending' as const,
          };
        });
        // Remove DB rows that are being replaced by error-state overrides
        const effectiveBase = errorOverrideIds.size > 0
          ? baseMessages.filter(m => !m.id || !errorOverrideIds.has(m.id))
          : baseMessages;
        setMessages([...effectiveBase, ...notices]);
        setActiveConv(conv as Conversation);
      })
      .catch(() => {
        setMessages([]);
        setActiveConv(null);
      })
      .finally(() => setLoadingMsgs(false));
  }, [activeId]);

  // Auto-scroll on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Load available reports when picker is opened
  const openReportPicker = async (mode: 'new' | 'switch' = 'new') => {
    setReportPickerMode(mode);
    setShowReportPicker(true);
    // Always refresh report list when opening
    setLoadingReports(true);
    try {
      const r = await apiFetch('/tongtianxiao/reports');
      const data = await r.json();
      setAvailableReports(Array.isArray(data) ? data : []);
    } catch {
      setAvailableReports([]);
    } finally {
      setLoadingReports(false);
    }
  };

  // Keep ref in sync so the polling interval always sees the latest list
  useEffect(() => {
    pendingResearchRef.current = pendingResearch;
  }, [pendingResearch]);

  // Request browser notification permission once on first load
  useEffect(() => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {/* ignore */});
    }
  }, []);

  // Persist pendingResearch to localStorage on every change
  useEffect(() => {
    savePendingResearchToStorage(pendingResearch);
  }, [pendingResearch]);

  // Close settings menu when clicking outside
  useEffect(() => {
    if (!showSettingsMenu) return;
    const handler = (e: MouseEvent) => {
      if (settingsMenuRef.current && !settingsMenuRef.current.contains(e.target as Node)) {
        setShowSettingsMenu(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showSettingsMenu]);

  // Reset the Hermes session (busts server-side cache, re-injects report context on next turn)
  const handleResetSession = useCallback(async () => {
    if (!activeId || resetSessionLoading) return;
    setResetSessionLoading(true);
    try {
      const r = await apiFetch(`/tongtianxiao/conversations/${activeId}/reset-session`, { method: 'POST' });
      if (!r.ok) throw new Error('reset-session API error');
      const data: { ok: boolean; messageId?: string } = await r.json();
      // Append a system message bubble; use the persisted DB ID when available
      setMessages(prev => [
        ...prev,
        {
          ...(data.messageId ? { id: data.messageId } : {}),
          role: 'system' as const,
          content: '会话已手动重置',
          systemKind: 'session-reset' as const,
        },
      ]);
    } catch {
      // best effort — silently ignore
    } finally {
      setResetSessionLoading(false);
    }
  }, [activeId, resetSessionLoading]);

  // Auto-dismiss the report-switch notice after 3 seconds
  useEffect(() => {
    if (!reportSwitchNotice) return;
    if (reportSwitchTimerRef.current) clearTimeout(reportSwitchTimerRef.current);
    reportSwitchTimerRef.current = setTimeout(() => setReportSwitchNotice(null), 3000);
    return () => {
      if (reportSwitchTimerRef.current) clearTimeout(reportSwitchTimerRef.current);
    };
  }, [reportSwitchNotice]);

  // Poll for pending research completion and auto-link to conversation
  const hasActivePending = pendingResearch.some(r => !r.status || r.status === 'pending');
  useEffect(() => {
    if (!hasActivePending) return;
    const interval = setInterval(async () => {
      const items = pendingResearchRef.current.filter(r => !r.status || r.status === 'pending');
      await Promise.all(items.map(async (item) => {
        try {
          const r = await apiFetch(`/research/${item.reportId}`);
          if (!r.ok) return;
          const data = await r.json();
          if (data.status === 'done' || data.status === 'completed') {
            const convId = item.conversationId;
            if (convId) {
              // Link the completed report to the conversation
              try {
                const pr = await apiFetch(`/tongtianxiao/conversations/${convId}`, {
                  method: 'PATCH',
                  body: JSON.stringify({ reportId: item.reportId }),
                });
                const updated = await pr.json();
                setActiveConv(prev => prev && prev.id === convId ? {
                  ...prev,
                  reportId: updated.reportId ?? null,
                  stockCode: updated.stockCode ?? null,
                  stockName: updated.stockName ?? null,
                } : prev);
                loadConversations();
              } catch {
                // best effort
              }
            }
            // Calculate how long the research took (from when polling item was created)
            const durationMs = item.startedAt ? Date.now() - item.startedAt : undefined;
            const durationSuffix = durationMs ? ` · 耗时 ${formatDuration(durationMs)}` : '';
            const stockLabel = item.stockName ? `${item.stockName}（${item.code}）` : item.code;
            const doneContent = `已完成 ${stockLabel} 的研究并关联到本次对话${durationSuffix}`;

            // Update (or insert) the system message in DB so it survives page refresh.
            // Pass pendingMessageId so the backend updates the existing pending row in-place
            // rather than inserting a new row — keeps the timeline clean.
            let persistedId: string | undefined;
            if (convId) {
              try {
                const pm = await apiFetch(`/tongtianxiao/conversations/${convId}/research-complete`, {
                  method: 'POST',
                  body: JSON.stringify({
                    stockName: item.stockName,
                    stockCode: item.code,
                    pendingMessageId: item.noticeId,
                    durationMs,
                  }),
                });
                if (pm.ok) {
                  const pmd = await pm.json();
                  persistedId = pmd.id;
                }
              } catch {
                // best effort — ephemeral bubble remains as fallback
              }
            }
            // Replace ephemeral notice with persisted message (or update content if persist failed)
            setMessages(prev => prev.map(m =>
              m.id === item.noticeId
                ? {
                    ...m,
                    // Use persisted DB id so it won't be re-injected as ephemeral on reload
                    ...(persistedId ? { id: persistedId } : {}),
                    content: doneContent,
                    systemKind: 'research-done' as const,
                  }
                : m
            ));
            // Mark as completed (keeps global banner visible) instead of removing
            setPendingResearch(prev => prev.map(r =>
              r.reportId === item.reportId
                ? { ...r, status: 'completed' as const, completedAt: Date.now() }
                : r
            ));
            // Fire browser notification if permission was granted and user has not opted out
            if (browserPushEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              try {
                const stockLabel = item.stockName ? `${item.stockName}（${item.code}）` : item.code;
                const n = new Notification('研究完成 · PIRS', {
                  body: `${stockLabel} 的深度研究报告已就绪，点击查看。`,
                  icon: `${BASE}/favicon.ico`,
                  tag: `pirs-research-${item.reportId}`,
                });
                n.onclick = () => {
                  window.focus();
                  n.close();
                };
              } catch {
                // Notification may fail in some environments — silently ignore
              }
            }
            // Play sound notification if user has opted in
            if (soundEnabled) {
              playNotificationSound();
            }
          } else if (data.status === 'error') {
            const errMsg: string = data.error_message || '未知错误';
            // Update ephemeral notice to "error" with actual error_message
            setMessages(prev => prev.map(m =>
              m.id === item.noticeId
                ? { ...m, content: `**${item.code}** 研究失败：${errMsg}`, systemKind: 'research-error' as const }
                : m
            ));
            // Mark item as error in the list so the banner shows retry UI
            setPendingResearch(prev => prev.map(r =>
              r.reportId === item.reportId ? { ...r, status: 'error' as const, errorMessage: errMsg } : r
            ));
          }
        } catch {
          // poll silently
        }
      }));
    }, 3000);
    return () => clearInterval(interval);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasActivePending, loadConversations]);

  /**
   * Trigger a new research for the given stock code.
   * Creates/links the conversation, starts research, sets up polling.
   */
  const handleTriggerResearch = useCallback(async (code: string, targetConvId?: string | null) => {
    setShowReportPicker(false);
    const question = `请对 ${code} 进行全面深度分析`;
    let convId = targetConvId ?? activeId;

    try {
      // Create conversation first if needed (new mode)
      if (!convId) {
        const r = await apiFetch('/tongtianxiao/conversations', {
          method: 'POST',
          body: JSON.stringify({}),
        });
        const data: Conversation & { conversationId: string } = await r.json();
        convId = data.conversationId || data.id;
        setActiveId(convId);
        setActiveConv({ ...data, id: convId! });
        await loadConversations();
      }

      // Trigger research
      const rr = await apiFetch('/research', {
        method: 'POST',
        body: JSON.stringify({ code, question, triggered_by: 'tongtianxiao' }),
      });
      if (!rr.ok) throw new Error('Research API error');
      const rd = await rr.json();

      // Persist the pending notice to DB so it survives page refresh
      // Fall back to a synthetic id if the API call fails (ephemeral-only mode)
      let noticeId = `research-notice-${rd.id}`;
      if (convId) {
        try {
          const pm = await apiFetch(`/tongtianxiao/conversations/${convId}/research-pending`, {
            method: 'POST',
            body: JSON.stringify({ stockCode: code, stockName: rd.stock_name }),
          });
          if (pm.ok) {
            const pmd = await pm.json();
            noticeId = pmd.id;
          }
        } catch {
          // best effort — ephemeral-only fallback retains previous behaviour
        }
      }

      // Inject system notice into the message list (uses DB id when available)
      setMessages(prev => [...prev, {
        id: noticeId,
        role: 'system',
        content: `已触发 **${code}** 的研究分析，预计 5 分钟完成，完成后将自动关联到本次对话…`,
        systemKind: 'research-pending',
      }]);

      // Append to pending list so polling starts for this item too
      setPendingResearch(prev => [...prev, {
        reportId: rd.id,
        code,
        stockName: rd.stock_name,
        conversationId: convId,
        noticeId,
        startedAt: Date.now(),
      }]);
    } catch (err) {
      console.error('Failed to trigger research', err);
    }
  }, [activeId, loadConversations]);

  const handleNewConversation = async (reportId?: string) => {
    try {
      const body: Record<string, string> = {};
      if (reportId) body.reportId = reportId;
      const r = await apiFetch('/tongtianxiao/conversations', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const data: Conversation & { conversationId: string } = await r.json();
      const convId = data.conversationId || data.id;
      await loadConversations();
      setActiveId(convId);
      setActiveConv({ ...data, id: convId });
      setMessages([]);
    } catch (err) {
      console.error('Failed to create conversation', err);
    }
  };

  const handleReportSelected = async (report: ReportOption | null) => {
    setShowReportPicker(false);
    if (reportPickerMode === 'switch' && activeId) {
      // PATCH existing conversation with new report
      try {
        const r = await apiFetch(`/tongtianxiao/conversations/${activeId}`, {
          method: 'PATCH',
          body: JSON.stringify({ reportId: report?.id ?? null }),
        });
        const updated = await r.json();
        setActiveConv(prev => prev ? {
          ...prev,
          reportId: updated.reportId ?? null,
          stockCode: updated.stockCode ?? null,
          stockName: updated.stockName ?? null,
        } : prev);
        // Also refresh the sidebar so stock badge updates
        loadConversations();
        // Optimistically inject the switch event as a persisted system message bubble
        if (updated.switchMessage) {
          setMessages(prev => [...prev, {
            role: 'system' as const,
            content: updated.switchMessage as string,
            systemKind: 'report-switch' as const,
          }]);
        }
        // Show transient notice confirming the switch
        if (report) {
          const label = report.stockName
            ? `${report.stockName}（${report.code}）`
            : report.code;
          setReportSwitchNotice(`已切换至 ${label}，下一条消息将基于新报告上下文`);
        } else {
          setReportSwitchNotice('已解除报告关联，下一条消息将不再基于报告上下文');
        }
      } catch (err) {
        console.error('Failed to switch report', err);
      }
    } else {
      await handleNewConversation(report?.id);
    }
  };

  const handleStop = async () => {
    // IMPORTANT: call server-side stop FIRST so the server can read activeRunIds
    // and cancel the Hermes run before the SSE connection close event clears state.
    if (activeId) {
      try {
        await apiFetch(`/tongtianxiao/conversations/${activeId}/stop`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
      } catch {
        // best-effort — still cancel local reader below
      }
    }
    // Then cancel local reader (stream may already be closing server-side)
    if (readerRef.current) {
      try { await readerRef.current.cancel(); } catch {}
      readerRef.current = null;
    }
    setStreaming(false);
    setMessages(prev =>
      prev.map(m => m.streaming ? { ...m, streaming: false } : m)
    );
  };

  // Toggle a tool call's collapsed state within a specific message
  const toggleToolCall = (msgIndex: number, callId: string) => {
    setMessages(prev =>
      prev.map((m, i) => {
        if (i !== msgIndex) return m;
        return {
          ...m,
          toolCalls: (m.toolCalls || []).map(tc =>
            tc.callId === callId ? { ...tc, collapsed: !tc.collapsed } : tc
          ),
        };
      })
    );
  };

  const handleSend = async () => {
    if (!input.trim() || streaming) return;

    // ── Slash command: /research <code> ──
    const researchMatch = input.trim().match(/^\/research\s+(\S+)/i);
    if (researchMatch) {
      const code = researchMatch[1].toUpperCase();
      setInput('');
      await handleTriggerResearch(code, activeId);
      return;
    }

    let convId = activeId;

    // Auto-create conversation if none selected
    if (!convId) {
      try {
        const r = await apiFetch('/tongtianxiao/conversations', { method: 'POST', body: JSON.stringify({}) });
        const data: Conversation & { conversationId: string } = await r.json();
        convId = data.conversationId || data.id;
        setActiveId(convId);
        setActiveConv({ ...data, id: convId! });
        await loadConversations();
      } catch {
        return;
      }
    }

    const userMsg = input.trim();
    setInput('');
    setMessages(prev => [...prev, { role: 'user', content: userMsg }]);

    // Add empty assistant bubble
    setMessages(prev => [...prev, { role: 'assistant', content: '', streaming: true, toolCalls: [] }]);
    setStreaming(true);

    try {
      const resp = await fetch(`${BASE}/api/tongtianxiao/conversations/${convId}/stream`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: userMsg }),
      });

      if (!resp.ok || !resp.body) {
        let errMsg = '未知错误';
        try {
          const errJson = await resp.json() as { error?: string; detail?: string };
          if (errJson.error === 'hermes_config_invalid') {
            errMsg = `请检查 Agent 端点配置：${errJson.detail || '配置不完整'}`;
          } else if (errJson.error === 'hermes_not_configured') {
            errMsg = 'Agent 未启用，请前往设置页面配置';
          } else if (errJson.detail) {
            errMsg = errJson.detail;
          } else if (errJson.error) {
            errMsg = errJson.error;
          }
        } catch {
          errMsg = await resp.text().catch(() => '未知错误');
        }
        setMessages(prev => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last?.streaming) next[next.length - 1] = { ...last, content: `⚠ ${errMsg}`, streaming: false };
          return next;
        });
        setStreaming(false);
        return;
      }

      const reader = resp.body.getReader();
      readerRef.current = reader;
      const decoder = new TextDecoder();
      let buf = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data: ')) continue;
          try {
            const evt = JSON.parse(trimmed.slice(6)) as {
              type: string;
              content?: string;
              message?: string;
              status?: string;
              callId?: string;
              name?: string;
              input?: string;
              output?: string;
            };

            if (evt.type === 'delta' && evt.content) {
              setMessages(prev => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (last?.streaming) next[next.length - 1] = { ...last, content: last.content + evt.content };
                return next;
              });
            } else if (evt.type === 'tool_started') {
              const newCall: ToolCall = {
                callId: evt.callId || String(Date.now()),
                name: evt.name || '工具调用',
                status: 'running',
                input: evt.input,
                collapsed: false,
              };
              setMessages(prev => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (last?.streaming) {
                  next[next.length - 1] = {
                    ...last,
                    toolCalls: [...(last.toolCalls || []), newCall],
                  };
                }
                return next;
              });
            } else if (evt.type === 'tool_done') {
              setMessages(prev => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (last?.streaming && last.toolCalls) {
                  next[next.length - 1] = {
                    ...last,
                    toolCalls: last.toolCalls.map(tc =>
                      tc.callId === evt.callId
                        ? { ...tc, status: 'done', output: evt.output, collapsed: true }
                        : tc
                    ),
                  };
                }
                return next;
              });
            } else if (evt.type === 'run_status') {
              // Status update — no UI change needed beyond what streaming shows
            } else if (evt.type === 'thinking') {
              // Thinking delta — ignored in UI for now
            } else if (evt.type === 'done' || evt.type === 'stopped') {
              setMessages(prev => prev.map(m => m.streaming ? { ...m, streaming: false } : m));
              setStreaming(false);
              loadConversations();
            } else if (evt.type === 'error') {
              setMessages(prev => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (last?.streaming) {
                  next[next.length - 1] = {
                    ...last,
                    content: `⚠ ${evt.message || '未知错误'}`,
                    streaming: false,
                  };
                }
                return next;
              });
              setStreaming(false);
            }
          } catch {}
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name !== 'AbortError') {
        setMessages(prev => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last?.streaming) {
            next[next.length - 1] = {
              ...last,
              content: `⚠ 连接失败：${err.message}`,
              streaming: false,
            };
          }
          return next;
        });
      }
      setStreaming(false);
    } finally {
      readerRef.current = null;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // ── Not configured banner ──
  if (configured === false) {
    const isInvalid = !!configErrorDetail;
    return (
      <div className="flex flex-col items-center justify-center h-full gap-6 text-center px-8">
        <div className="w-16 h-16 rounded-none border border-primary/30 flex items-center justify-center">
          <Bot className="w-8 h-8 text-primary/60" />
        </div>
        <div>
          <h2 className="font-mono font-bold text-xl uppercase text-foreground">
            {isInvalid ? 'Agent 配置不完整' : 'AI 对话未配置'}
          </h2>
          <p className="text-muted-foreground text-sm mt-2 max-w-sm">
            {isInvalid
              ? `请检查 Agent 端点配置：${configErrorDetail}`
              : '请先在设置页面配置 Agent 端点并启用连接，然后再使用 AI 对话功能。'}
          </p>
        </div>
        <Link href="/settings">
          <button className="px-5 py-2.5 bg-primary text-primary-foreground font-mono font-bold text-sm uppercase hover:bg-primary/90">
            前往配置
          </button>
        </Link>
      </div>
    );
  }

  if (configured === null) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="flex h-full -m-6 overflow-hidden">
      {/* ── Report picker modal ── */}
      {showReportPicker && (
        <ReportPickerModal
          reports={loadingReports ? [] : availableReports}
          onSelect={handleReportSelected}
          onClose={() => setShowReportPicker(false)}
          onTriggerResearch={code => handleTriggerResearch(code, reportPickerMode === 'switch' ? activeId : null)}
        />
      )}

      {/* ── Reset session confirmation dialog ── */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={() => setShowResetConfirm(false)}>
          <div
            className="bg-card border border-border w-full max-w-sm mx-4 shadow-xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-border">
              <span className="font-mono font-bold text-sm text-foreground flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-amber-400" /> 重置会话
              </span>
              <button onClick={() => setShowResetConfirm(false)} className="text-muted-foreground hover:text-foreground">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-4 py-4">
              <p className="font-mono text-sm text-foreground leading-relaxed">
                确认清除 AI 的会话记忆并重新注入报告上下文？
              </p>
              <p className="font-mono text-xs text-muted-foreground mt-1.5">
                历史消息不会删除，但 AI 将从空白状态重新理解上下文。
              </p>
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-border">
              <button
                onClick={() => setShowResetConfirm(false)}
                className="px-4 py-1.5 font-mono text-xs text-muted-foreground hover:text-foreground border border-border hover:border-foreground/30 transition-colors"
              >
                取消
              </button>
              <button
                onClick={() => { setShowResetConfirm(false); handleResetSession(); }}
                className="px-4 py-1.5 font-mono text-xs font-bold bg-amber-500/10 text-amber-400 border border-amber-500/30 hover:bg-amber-500/20 transition-colors"
              >
                确认重置
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Left sidebar: conversation list ── */}
      <div className="w-64 border-r border-border bg-card flex flex-col shrink-0">
        <div className="p-4 border-b border-border flex items-center justify-between">
          <span className="font-mono text-xs uppercase font-bold text-muted-foreground flex items-center gap-2">
            <Bot className="w-3.5 h-3.5" /> AI 对话
          </span>
          <button
            onClick={() => openReportPicker()}
            className="flex items-center gap-1 px-2 py-1 border border-primary text-primary hover:bg-primary/10 font-mono text-xs uppercase transition-colors"
            title="新建会话（可关联报告）"
          >
            <Plus className="w-3 h-3" /> 新建
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-2">
          {loadingConvs ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
            </div>
          ) : conversations.length === 0 ? (
            <div className="px-4 py-8 text-center font-mono text-xs text-muted-foreground">
              暂无会话<br />点击"新建"开始
            </div>
          ) : (
            conversations.map(conv => (
              <button
                key={conv.id}
                onClick={() => setActiveId(conv.id)}
                className={`w-full text-left px-4 py-3 border-b border-border/50 transition-colors ${
                  activeId === conv.id
                    ? 'bg-primary/10 text-primary border-l-2 border-l-primary'
                    : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                }`}
              >
                <div className="flex items-start gap-2">
                  <MessageSquare className="w-3 h-3 mt-0.5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-xs truncate font-medium">{conv.title}</div>
                    {/* Stock badge */}
                    {conv.stockCode && (
                      <div className="flex items-center gap-1 mt-1">
                        <span className="inline-block px-1 border border-primary/40 text-primary font-mono text-[9px] font-bold leading-tight">
                          {conv.stockCode}
                        </span>
                        {conv.stockName && (
                          <span className="font-mono text-[10px] text-muted-foreground/70 truncate">
                            {conv.stockName}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="text-[10px] text-muted-foreground/60 mt-0.5 font-mono">
                      {new Date(conv.updatedAt).toLocaleDateString('zh-CN')}
                    </div>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>

      {/* ── Right: chat area ── */}
      <div className="flex-1 flex flex-col overflow-hidden">

        {/* ── Global research notification banners ── */}
        {/* Completed research — visible no matter which conversation is open */}
        {pendingResearch.filter(r => r.status === 'completed').map(item => (
          <div key={item.reportId} className="border-b border-primary/30 bg-primary/8 px-4 py-2 flex items-center gap-3 shrink-0">
            <CheckCircle2 className="w-3.5 h-3.5 text-primary shrink-0" />
            <div className="flex-1 min-w-0 font-mono text-xs text-primary">
              <span className="font-bold">{item.code}</span>
              {item.stockName && <span className="text-primary/70"> · {item.stockName}</span>}
              <span className="text-primary/70"> 研究已完成</span>
              {item.completedAt && (
                <span className="text-primary/50 ml-1.5">
                  · {new Date(item.completedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {item.conversationId && (
                <button
                  onClick={() => setActiveId(item.conversationId)}
                  className="flex items-center gap-1 px-2 py-1 border border-primary/40 text-primary hover:bg-primary/10 font-mono text-[10px] uppercase transition-colors"
                >
                  <ExternalLink className="w-3 h-3" /> 查看对话
                </button>
              )}
              <button
                onClick={() => setPendingResearch(prev => prev.filter(r => r.reportId !== item.reportId))}
                className="text-muted-foreground hover:text-foreground"
                title="关闭通知"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        ))}

        {/* Pending research in other conversations — surface when user is elsewhere */}
        {pendingResearch
          .filter(r => (!r.status || r.status === 'pending') && r.conversationId !== activeId)
          .map(item => (
            <div key={item.reportId} className="border-b border-amber-500/20 bg-amber-500/5 px-4 py-2 flex items-center gap-3 shrink-0">
              <Loader2 className="w-3.5 h-3.5 text-amber-500 animate-spin shrink-0" />
              <div className="flex-1 min-w-0 font-mono text-xs text-amber-600 dark:text-amber-400">
                <span className="font-bold">{item.code}</span>
                {item.stockName && ` · ${item.stockName}`}
                {' '}研究进行中…
              </div>
              {item.conversationId && (
                <button
                  onClick={() => setActiveId(item.conversationId)}
                  className="flex items-center gap-1 text-amber-600 dark:text-amber-400 hover:opacity-70 font-mono text-[10px] uppercase shrink-0 transition-opacity"
                >
                  <ExternalLink className="w-3 h-3" /> 前往对话
                </button>
              )}
              <button
                onClick={() => setPendingResearch(prev => prev.filter(r => r.reportId !== item.reportId))}
                className="text-muted-foreground hover:text-foreground shrink-0"
                title="取消追踪"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))
        }

        {!activeId ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-6 text-center px-8">
            <div className="w-16 h-16 border border-primary/20 flex items-center justify-center">
              <Bot className="w-8 h-8 text-primary/40" />
            </div>
            <div>
              <h2 className="font-mono font-bold text-lg uppercase text-foreground">AI 对话</h2>
              <p className="text-muted-foreground text-sm mt-1">选择左侧会话，或新建一个开始对话</p>
            </div>
            <button
              onClick={() => openReportPicker()}
              className="flex items-center gap-2 px-5 py-2.5 border border-primary text-primary hover:bg-primary/10 font-mono text-sm uppercase transition-colors"
            >
              <Plus className="w-4 h-4" /> 新建会话
            </button>
          </div>
        ) : (
          <>
            {/* ── Conversation header bar with settings menu ── */}
            <div className="border-b border-border px-4 py-2.5 flex items-center gap-2 shrink-0 bg-card">
              <MessageSquare className="w-3.5 h-3.5 text-muted-foreground/50 shrink-0" />
              <span className="flex-1 font-mono text-xs font-medium text-foreground truncate">
                {activeConv?.title || '对话'}
              </span>
              {/* Settings "..." dropdown */}
              <div className="relative shrink-0" ref={settingsMenuRef}>
                <button
                  onClick={() => setShowSettingsMenu(v => !v)}
                  className="p-1 text-muted-foreground hover:text-foreground transition-colors rounded"
                  title="对话设置"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
                {showSettingsMenu && (
                  <div className="absolute right-0 top-full mt-1 z-50 min-w-[160px] bg-card border border-border shadow-lg py-1">
                    <button
                      onClick={() => { setShowSettingsMenu(false); setShowResetConfirm(true); }}
                      disabled={resetSessionLoading}
                      className="w-full flex items-center gap-2 px-3 py-2 text-left font-mono text-xs text-foreground hover:bg-muted/60 disabled:opacity-40 transition-colors"
                      title="清除 AI 的旧记忆，重新注入当前报告上下文"
                    >
                      {resetSessionLoading
                        ? <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                        : <RotateCcw className="w-3.5 h-3.5 shrink-0" />}
                      重置会话
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Report context banner */}
            <div className="border-b border-border bg-primary/5 px-4 py-2 flex items-center gap-3 shrink-0 min-h-[40px]">
              <FileText className="w-3.5 h-3.5 text-primary/50 shrink-0" />
              {activeConv?.reportId ? (
                <>
                  <div className="flex-1 min-w-0 flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-xs text-muted-foreground">已关联</span>
                    {activeConv.stockCode && (
                      <span className="font-mono text-xs font-bold text-primary">{activeConv.stockCode}</span>
                    )}
                    {activeConv.stockName && (
                      <span className="font-mono text-xs text-foreground">{activeConv.stockName}</span>
                    )}
                    <span className="font-mono text-xs text-muted-foreground">· Agent 将基于报告数据回答</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <Link href={`/research/${activeConv.reportId}`}>
                      <button className="flex items-center gap-1 text-primary hover:text-primary/70 transition-colors font-mono text-[10px] uppercase">
                        <ExternalLink className="w-3 h-3" /> 查看
                      </button>
                    </Link>
                    <button
                      onClick={() => openReportPicker('switch')}
                      className="flex items-center gap-1 text-muted-foreground hover:text-foreground transition-colors font-mono text-[10px] uppercase"
                      title="切换关联的研究报告"
                    >
                      <RefreshCw className="w-3 h-3" /> 更换报告
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span className="flex-1 font-mono text-xs text-muted-foreground/60">未关联研究报告</span>
                  <button
                    onClick={() => openReportPicker('switch')}
                    className="flex items-center gap-1 text-primary hover:text-primary/70 transition-colors font-mono text-[10px] uppercase shrink-0"
                    title="关联一份研究报告"
                  >
                    <Plus className="w-3 h-3" /> 关联报告
                  </button>
                </>
              )}
            </div>

            {/* Report-switch transient notice (auto-dismisses after 3 s) */}
            {reportSwitchNotice && (
              <div className="border-b border-primary/40 bg-primary/10 px-4 py-2 flex items-center gap-2.5 shrink-0 animate-in fade-in slide-in-from-top-1 duration-200">
                <RefreshCw className="w-3.5 h-3.5 text-primary shrink-0" />
                <span className="flex-1 font-mono text-xs text-primary">{reportSwitchNotice}</span>
                <button
                  onClick={() => setReportSwitchNotice(null)}
                  className="text-muted-foreground hover:text-foreground shrink-0"
                  title="关闭"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* Research in-progress / error banners — collapsible when > 2 pending items */}
            {(() => {
              const convItems = pendingResearch.filter(r => r.conversationId === activeId);
              const errorItems = convItems.filter(r => r.status === 'error');
              const pendingItems = convItems.filter(r => !r.status || r.status === 'pending');
              const COLLAPSE_THRESHOLD = 2;
              const shouldCollapse = pendingItems.length > COLLAPSE_THRESHOLD;

              // Single row renderer for a pending item
              const renderPendingRow = (item: PendingResearch) => (
                <div key={item.reportId} className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 flex items-center gap-3 shrink-0">
                  <Loader2 className="w-3.5 h-3.5 text-amber-500 animate-spin shrink-0" />
                  <div className="flex-1 min-w-0 font-mono text-xs text-amber-600 dark:text-amber-400">
                    <span className="font-bold">{item.code}</span>
                    {item.stockName && ` · ${item.stockName}`}
                    {' '}研究进行中，完成后将自动关联到本次对话…
                  </div>
                  <button
                    onClick={() => setPendingResearch(prev => prev.filter(r => r.reportId !== item.reportId))}
                    className="text-muted-foreground hover:text-foreground shrink-0"
                    title="取消追踪"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );

              // Single row renderer for an error item
              const renderErrorRow = (item: PendingResearch) => (
                <div key={item.reportId} className="border-b border-destructive/30 bg-destructive/5 px-4 py-2 flex items-center gap-3 shrink-0">
                  <X className="w-3.5 h-3.5 text-destructive shrink-0" />
                  <div className="flex-1 min-w-0 font-mono text-xs text-destructive">
                    <span className="font-bold">研究失败</span>
                    {'：'}
                    <span className="font-bold">{item.code}</span>
                    {item.stockName && ` · ${item.stockName}`}
                    {item.errorMessage && (
                      <span className="ml-1 opacity-80">— {item.errorMessage}</span>
                    )}
                  </div>
                  <button
                    onClick={() => {
                      const { code, conversationId, reportId } = item;
                      setPendingResearch(prev => prev.filter(r => r.reportId !== reportId));
                      handleTriggerResearch(code, conversationId);
                    }}
                    className="shrink-0 flex items-center gap-1 px-2 py-1 border border-destructive/40 text-destructive hover:bg-destructive/10 font-mono text-[10px] uppercase transition-colors"
                  >
                    <RefreshCw className="w-3 h-3" /> 重试
                  </button>
                  <button
                    onClick={() => setPendingResearch(prev => prev.filter(r => r.reportId !== item.reportId))}
                    className="text-muted-foreground hover:text-foreground shrink-0"
                    title="关闭"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );

              return (
                <>
                  {/* Error items always shown individually */}
                  {errorItems.map(renderErrorRow)}

                  {/* Pending items: collapse when > 2 */}
                  {shouldCollapse ? (
                    <>
                      {/* Summary row */}
                      <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 flex items-center gap-3 shrink-0">
                        <Loader2 className="w-3.5 h-3.5 text-amber-500 animate-spin shrink-0" />
                        <button
                          onClick={() => setBannerExpanded(v => !v)}
                          className="flex-1 min-w-0 flex items-center gap-2 text-left font-mono text-xs text-amber-600 dark:text-amber-400 hover:text-amber-500 transition-colors"
                        >
                          <span className="font-bold">{pendingItems.length} 项研究进行中</span>
                          <span className="opacity-60">· 完成后将自动关联到本次对话…</span>
                          {bannerExpanded
                            ? <ChevronDown className="w-3 h-3 shrink-0 ml-1" />
                            : <ChevronRight className="w-3 h-3 shrink-0 ml-1" />
                          }
                        </button>
                        <button
                          onClick={() => setPendingResearch(prev => prev.filter(r => r.status === 'error' || r.conversationId !== activeId))}
                          className="text-muted-foreground hover:text-foreground shrink-0"
                          title="取消追踪全部"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                      {/* Expanded detail rows */}
                      {bannerExpanded && pendingItems.map(renderPendingRow)}
                    </>
                  ) : (
                    pendingItems.map(renderPendingRow)
                  )}
                </>
              );
            })()}

            {/* Message list */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {loadingMsgs ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : messages.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full gap-3 text-center">
                  <Bot className="w-10 h-10 text-primary/30" />
                  <p className="font-mono text-sm text-muted-foreground">
                    {activeConv?.reportId
                      ? `已关联 ${activeConv.stockName || activeConv.stockCode} 的研究报告，发送消息开始有数据支撑的对话`
                      : '发送消息开始对话'}
                  </p>
                </div>
              ) : (
                messages.map((msg, i) => (
                  <div
                    key={msg.id || i}
                    className={`flex ${
                      msg.role === 'user'
                        ? 'justify-end'
                        : msg.role === 'system'
                          ? 'justify-center'
                          : 'justify-start'
                    }`}
                  >
                    {/* ── System notice bubble ── */}
                    {msg.role === 'system' ? (
                      (msg.systemKind === 'report-switch' || msg.systemKind === 'session-reset') ? (
                        /* Report-switch / session-reset: full-width gray divider bar */
                        <div className="flex items-center gap-3 w-full px-2">
                          <div className="flex-1 h-px bg-border/50" />
                          <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px] text-muted-foreground/60 px-2">
                            {msg.systemKind === 'session-reset'
                              ? <RotateCcw className="w-3 h-3 shrink-0" />
                              : <RefreshCw className="w-3 h-3 shrink-0" />}
                            <span>{msg.content}</span>
                            {msg.id && msg.createdAt && (
                              <span className="text-muted-foreground/40">
                                · {new Date(msg.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
                              </span>
                            )}
                          </div>
                          <div className="flex-1 h-px bg-border/50" />
                        </div>
                      ) : (
                      <div className={`flex items-center gap-2 px-3 py-2 border font-mono text-xs max-w-[85%] ${
                        msg.systemKind === 'research-done'
                          ? 'border-primary/30 bg-primary/5 text-primary/80'
                          : msg.systemKind === 'research-error'
                            ? 'border-destructive/30 bg-destructive/5 text-destructive/80'
                            : 'border-border/50 bg-muted/30 text-muted-foreground'
                      }`}>
                        {msg.systemKind === 'research-pending' && (
                          <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                        )}
                        {msg.systemKind === 'research-done' && (
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                        )}
                        {msg.systemKind === 'research-error' && (
                          <X className="w-3 h-3 shrink-0" />
                        )}
                        <span>
                          <MarkdownContent content={msg.content} />
                        </span>
                        {msg.id && msg.createdAt && (
                          <span className="shrink-0 text-[10px] opacity-50 ml-1">
                            {new Date(msg.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
                          </span>
                        )}
                      </div>
                      )
                    ) : (
                    <div className={`max-w-[75%] ${msg.role === 'user' ? '' : 'w-full'}`}>
                      {/* Tool call cards (assistant only) */}
                      {msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0 && (
                        <div className="mb-2 space-y-1">
                          {msg.toolCalls.map(tc => (
                            <ToolCallCard
                              key={tc.callId}
                              call={tc}
                              onToggle={() => toggleToolCall(i, tc.callId)}
                            />
                          ))}
                        </div>
                      )}

                      {/* Message bubble */}
                      {(msg.content || msg.streaming) && (
                        <div
                          className={`px-4 py-3 ${
                            msg.role === 'user'
                              ? 'bg-primary text-primary-foreground font-mono text-sm leading-relaxed whitespace-pre-wrap'
                              : 'border border-border bg-card text-foreground'
                          }`}
                        >
                          {msg.role === 'user' ? (
                            msg.content
                          ) : msg.content ? (
                            <MarkdownContent content={msg.content} streaming={msg.streaming} />
                          ) : msg.streaming ? (
                            <span className="flex items-center gap-2 text-muted-foreground font-mono text-sm">
                              <Loader2 className="w-3 h-3 animate-spin" /> 思考中…
                            </span>
                          ) : null}
                        </div>
                      )}

                      {/* Timestamp — only for persisted messages (have id + createdAt), never during streaming */}
                      {msg.id && msg.createdAt && !msg.streaming && (
                        <div className={`mt-1 font-mono text-[10px] text-muted-foreground/40 ${
                          msg.role === 'user' ? 'text-right' : 'text-left'
                        }`}>
                          {new Date(msg.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
                        </div>
                      )}
                    </div>
                    )}
                  </div>
                ))
              )}
              <div ref={bottomRef} />
            </div>

            {/* Input bar */}
            <div className="border-t border-border p-4 bg-card">
              <div className="flex gap-3 items-end">
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  disabled={streaming}
                  rows={1}
                  className="flex-1 bg-background border border-border px-3 py-2.5 font-mono text-sm focus:outline-none focus:border-primary resize-none disabled:opacity-50 leading-relaxed"
                  placeholder="输入问题… / 输入 /research 000001.SZ 触发新研究"
                  style={{ minHeight: '42px' }}
                />
                {streaming ? (
                  <button
                    onClick={handleStop}
                    className="shrink-0 flex items-center gap-1.5 px-4 py-2.5 border border-destructive/60 text-destructive hover:bg-destructive/10 font-mono text-xs uppercase transition-colors"
                  >
                    <Square className="w-3.5 h-3.5" /> 停止
                  </button>
                ) : (
                  <button
                    onClick={handleSend}
                    disabled={!input.trim()}
                    className="shrink-0 flex items-center gap-1.5 px-4 py-2.5 bg-primary text-primary-foreground font-mono font-bold text-xs uppercase hover:bg-primary/90 disabled:opacity-40 transition-colors"
                  >
                    <Send className="w-3.5 h-3.5" /> 发送
                  </button>
                )}
              </div>
              <p className="text-[10px] font-mono text-muted-foreground/50 mt-2">
                AI 对话 · 消息自动落库 · 历史刷新不丢失 · 停止可终止服务端任务 · /research &lt;代码&gt; 发起新研究
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
