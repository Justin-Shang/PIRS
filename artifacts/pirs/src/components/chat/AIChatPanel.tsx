import { useState, useRef, useEffect, useCallback, forwardRef, useImperativeHandle } from 'react';
import { useAutoResize } from '@/hooks/useAutoResize';
import { Send, Bot, User, X, Loader2, Settings, Zap, BarChart3, AlertTriangle, TrendingUp, History } from 'lucide-react';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  isStreaming?: boolean;
}

interface StockContext {
  code: string;
  name: string;
  metricLabel?: string;
  metricValue?: string;
}

export interface AIChatPanelHandle {
  sendMessage: (content: string) => void;
  quoteIntoInput: (quotedText: string) => void;
}

interface AIChatPanelProps {
  selectedStock: StockContext | null;
  onClearStock?: () => void;
  apiBase: string;
  reportId?: string | null;
}

const QUICK_PROMPTS = [
  { icon: BarChart3, label: '基本面分析', prompt: '请对这只股票进行基本面分析，包括盈利能力、成长性和财务健康状况。' },
  { icon: TrendingUp, label: '估值水平', prompt: '请分析当前估值水平是否合理，PE、PB、PS与历史均值和行业对比如何？' },
  { icon: AlertTriangle, label: '风险提示', prompt: '这只股票有哪些主要投资风险？请从行业、财务、竞争等角度分析。' },
  { icon: Zap, label: '核心驱动', prompt: '近期业绩的核心驱动因素是什么？未来增长的关键看点在哪里？' },
];

// Extract all unique section names cited with 「」brackets
function extractCitedSections(text: string): string[] {
  const matches = text.match(/「([^」]+)」/g);
  if (!matches) return [];
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const m of matches) {
    const name = m.slice(1, -1);
    if (!seen.has(name)) {
      seen.add(name);
      unique.push(name);
    }
  }
  return unique;
}

function renderMarkdown(text: string): React.ReactNode {
  const lines = text.split('\n');
  const result: React.ReactNode[] = [];
  let listItems: string[] = [];
  let key = 0;

  const inlineFormat = (s: string): React.ReactNode => {
    // Split on bold markers and 「section」citations
    const parts = s.split(/(「[^」]+」|\*\*[^*]+\*\*)/g);
    if (parts.length === 1) return s;
    return parts.map((p, i) => {
      if (p.startsWith('**') && p.endsWith('**')) {
        return <strong key={i} className="font-bold text-foreground">{p.slice(2, -2)}</strong>;
      }
      if (p.startsWith('「') && p.endsWith('」')) {
        const name = p.slice(1, -1);
        return (
          <span
            key={i}
            className="inline-flex items-center mx-0.5 px-1.5 py-0 text-[10px] font-mono font-medium bg-primary/10 text-primary border border-primary/30 rounded-sm leading-5 align-baseline"
          >
            {name}
          </span>
        );
      }
      return p;
    });
  };

  const flushList = () => {
    if (listItems.length > 0) {
      result.push(
        <ul key={key++} className="list-disc list-inside space-y-0.5 my-1 ml-2">
          {listItems.map((item, i) => (
            <li key={i} className="text-foreground/90">{inlineFormat(item)}</li>
          ))}
        </ul>
      );
      listItems = [];
    }
  };

  for (const line of lines) {
    if (line.startsWith('### ')) {
      flushList();
      result.push(<h4 key={key++} className="font-mono font-bold text-primary text-xs uppercase tracking-wider mt-3 mb-1">{line.slice(4)}</h4>);
    } else if (line.startsWith('## ')) {
      flushList();
      result.push(<h3 key={key++} className="font-mono font-bold text-foreground text-sm uppercase tracking-wide mt-3 mb-1 border-b border-border pb-0.5">{line.slice(3)}</h3>);
    } else if (line.startsWith('# ')) {
      flushList();
      result.push(<h2 key={key++} className="font-mono font-bold text-foreground text-sm uppercase tracking-wide mt-2 mb-1">{line.slice(2)}</h2>);
    } else if (line.match(/^[-*]\s/)) {
      listItems.push(line.slice(2));
    } else if (line.match(/^\d+\.\s/)) {
      listItems.push(line.replace(/^\d+\.\s/, ''));
    } else if (line.trim() === '') {
      flushList();
      result.push(<div key={key++} className="h-2" />);
    } else {
      flushList();
      result.push(<p key={key++} className="text-foreground/90 leading-relaxed">{inlineFormat(line)}</p>);
    }
  }
  flushList();
  return <>{result}</>;
}

export const AIChatPanel = forwardRef<AIChatPanelHandle, AIChatPanelProps>(function AIChatPanel({ selectedStock, onClearStock, apiBase, reportId }, ref) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [llmConfigured, setLlmConfigured] = useState<boolean | null>(null);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Check LLM config on mount
  useEffect(() => {
    fetch(`${apiBase}/api/chat/check`)
      .then(r => r.json())
      .then((data: { configured: boolean }) => setLlmConfigured(data.configured))
      .catch(() => setLlmConfigured(false));
  }, [apiBase]);

  // Load persisted chat history when reportId changes
  useEffect(() => {
    if (!reportId) {
      setMessages([]);
      setHistoryLoaded(false);
      return;
    }

    setHistoryLoaded(false);
    fetch(`${apiBase}/api/chat/sessions/by-report/${encodeURIComponent(reportId)}`)
      .then(r => r.json())
      .then((data: { messages?: Array<{ id: string; role: 'user' | 'assistant'; content: string }> }) => {
        const stored = data.messages || [];
        setMessages(stored.map(m => ({ ...m, isStreaming: false })));
        setHistoryLoaded(true);
      })
      .catch(() => {
        setMessages([]);
        setHistoryLoaded(true);
      });
  }, [reportId, apiBase]);

  // Debounced save of messages to backend
  const saveMessages = useCallback((msgs: Message[], rid: string, stockCode?: string) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(async () => {
      setIsSaving(true);
      try {
        await fetch(`${apiBase}/api/chat/sessions/by-report/${encodeURIComponent(rid)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: msgs
              .filter(m => !m.isStreaming)
              .map(m => ({ id: m.id, role: m.role, content: m.content })),
            stock_code: stockCode,
          }),
        });
      } catch {
        // silent — persistence is best-effort
      } finally {
        setIsSaving(false);
      }
    }, 800);
  }, [apiBase]);

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Auto-resize textarea (up to ~6 lines ≈ 120px), then scroll
  useAutoResize(textareaRef, input, 120);

  const sendMessage = useCallback(async (userContent: string) => {
    if (!userContent.trim() || isStreaming) return;

    const userMsg: Message = { id: Date.now().toString(), role: 'user', content: userContent.trim() };
    const assistantId = (Date.now() + 1).toString();
    const assistantMsg: Message = { id: assistantId, role: 'assistant', content: '', isStreaming: true };

    setMessages(prev => [...prev, userMsg, assistantMsg]);
    setInput('');
    setIsStreaming(true);

    const history = messages.map(m => ({ role: m.role, content: m.content }));
    history.push({ role: 'user', content: userContent.trim() });

    abortRef.current = new AbortController();

    try {
      const response = await fetch(`${apiBase}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: history,
          stock_code: selectedStock?.code,
          metric_context: selectedStock?.metricLabel
            ? `${selectedStock.metricLabel}: ${selectedStock.metricValue}`
            : undefined,
        }),
        signal: abortRef.current.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const contentType = response.headers.get('content-type') || '';

      if (contentType.includes('application/json')) {
        // Non-streaming error response (e.g. no_llm_configured)
        const data = await response.json() as { error?: string };
        if (data.error === 'no_llm_configured') {
          setLlmConfigured(false);
          setMessages(prev => prev.filter(m => m.id !== assistantId));
          setMessages(prev => prev.filter(m => m.id !== userMsg.id));
          return;
        }
        throw new Error(data.error || 'Unknown error');
      }

      // SSE stream
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accumulated = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data: ')) continue;

          try {
            const event = JSON.parse(trimmed.slice(6)) as {
              type: string;
              content?: string;
              message?: string;
            };

            if (event.type === 'delta' && event.content) {
              accumulated += event.content;
              setMessages(prev =>
                prev.map(m =>
                  m.id === assistantId ? { ...m, content: accumulated } : m
                )
              );
            } else if (event.type === 'done') {
              setMessages(prev => {
                const updated = prev.map(m =>
                  m.id === assistantId ? { ...m, isStreaming: false } : m
                );
                // Persist after stream completes
                if (reportId) {
                  saveMessages(updated, reportId, selectedStock?.code);
                }
                return updated;
              });
            } else if (event.type === 'error') {
              setMessages(prev =>
                prev.map(m =>
                  m.id === assistantId
                    ? { ...m, content: `⚠️ ${event.message || '出错了'}`, isStreaming: false }
                    : m
                )
              );
            }
          } catch {
            // skip
          }
        }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        setMessages(prev => {
          const updated = prev.map(m =>
            m.id === assistantId ? { ...m, isStreaming: false } : m
          );
          // Persist partial conversation too
          if (reportId) {
            saveMessages(updated, reportId, selectedStock?.code);
          }
          return updated;
        });
        return;
      }
      const errorMsg = err instanceof Error ? err.message : '请求失败';
      setMessages(prev =>
        prev.map(m =>
          m.id === assistantId
            ? { ...m, content: `⚠️ 请求失败：${errorMsg}`, isStreaming: false }
            : m
        )
      );
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
    }
  }, [messages, isStreaming, selectedStock, apiBase, reportId, saveMessages]);

  // Populate the input box with a quoted section (without sending) and focus the textarea
  const quoteIntoInput = useCallback((quotedText: string) => {
    const formatted = `关于以下内容：\n\n> ${quotedText.trim()}\n\n你的看法是？`;
    setInput(formatted);
    // Focus + move cursor to end after state settles
    setTimeout(() => {
      const ta = textareaRef.current;
      if (ta) {
        ta.focus();
        ta.selectionStart = ta.selectionEnd = formatted.length;
      }
    }, 30);
  }, []);

  // Expose sendMessage imperatively so the parent can trigger prompts (e.g. from metric clicks)
  useImperativeHandle(ref, () => ({ sendMessage, quoteIntoInput }), [sendMessage, quoteIntoInput]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendMessage(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage(input);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleClear = async () => {
    abortRef.current?.abort();
    setMessages([]);
    setIsStreaming(false);
    // Delete persisted session for this report
    if (reportId) {
      try {
        await fetch(`${apiBase}/api/chat/sessions/by-report/${encodeURIComponent(reportId)}`, {
          method: 'DELETE',
        });
      } catch {
        // silent
      }
    }
  };

  return (
    <div className="flex flex-col h-full bg-card border-l border-border">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/20 flex-shrink-0">
        <div className="flex items-center gap-2">
          <Bot className="w-4 h-4 text-primary" />
          <span className="font-mono font-bold text-xs uppercase tracking-wider text-foreground">AI 分析助手</span>
          {reportId && historyLoaded && messages.length > 0 && (
            <span className="flex items-center gap-1 text-[10px] font-mono text-muted-foreground/70">
              <History className="w-2.5 h-2.5" />
              已恢复
            </span>
          )}
          {isSaving && (
            <span className="text-[10px] font-mono text-muted-foreground/50 animate-pulse">保存中…</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {messages.length > 0 && (
            <button
              onClick={handleClear}
              className="text-xs font-mono text-muted-foreground hover:text-foreground transition-colors px-2 py-1 border border-transparent hover:border-border"
            >
              清空
            </button>
          )}
        </div>
      </div>

      {/* Stock context badge */}
      {selectedStock && (
        <div className="flex items-center gap-2 px-4 py-2 border-b border-border bg-primary/5 flex-shrink-0">
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <span className="w-1.5 h-1.5 rounded-full bg-primary flex-shrink-0" />
            <span className="font-mono text-xs text-primary font-bold truncate">{selectedStock.code}</span>
            <span className="text-xs text-muted-foreground truncate">{selectedStock.name}</span>
            {selectedStock.metricLabel && (
              <>
                <span className="text-muted-foreground/50 text-xs">·</span>
                <span className="text-xs text-amber-400 font-mono truncate">
                  {selectedStock.metricLabel}: {selectedStock.metricValue}
                </span>
              </>
            )}
          </div>
          {onClearStock && (
            <button
              onClick={onClearStock}
              className="text-muted-foreground hover:text-foreground flex-shrink-0"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {/* No LLM configured */}
      {llmConfigured === false && (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3">
          <Settings className="w-8 h-8 text-muted-foreground" />
          <div>
            <p className="font-mono text-sm text-foreground font-bold">未配置 LLM 模型</p>
            <p className="text-xs text-muted-foreground mt-1">请前往设置页面添加大模型配置</p>
          </div>
          <a
            href="/settings"
            className="text-xs font-mono text-primary border border-primary/30 px-3 py-1.5 hover:bg-primary/10 transition-colors"
          >
            前往设置 →
          </a>
        </div>
      )}

      {/* Messages */}
      {llmConfigured !== false && (
        <>
          <div className="flex-1 overflow-y-auto p-4 space-y-4 min-h-0">
            {/* Loading history indicator */}
            {reportId && !historyLoaded && (
              <div className="flex items-center justify-center gap-2 text-xs font-mono text-muted-foreground py-4 animate-pulse">
                <Loader2 className="w-3 h-3 animate-spin" />
                加载历史对话…
              </div>
            )}

            {(!reportId || historyLoaded) && messages.length === 0 && (
              <div className="flex flex-col items-center justify-center h-full gap-4 text-center">
                <Bot className="w-10 h-10 text-muted-foreground/30" />
                <div>
                  <p className="font-mono text-xs text-muted-foreground uppercase tracking-wider">
                    {selectedStock
                      ? `分析 ${selectedStock.name}（${selectedStock.code}）`
                      : '点击左侧股票选择分析标的'}
                  </p>
                  <p className="text-xs text-muted-foreground/60 mt-1">或直接提问</p>
                </div>
                {selectedStock && (
                  <div className="grid grid-cols-2 gap-2 w-full max-w-xs">
                    {QUICK_PROMPTS.map((qp) => (
                      <button
                        key={qp.label}
                        onClick={() => sendMessage(qp.prompt)}
                        disabled={isStreaming}
                        className="flex items-center gap-1.5 px-2 py-2 border border-border bg-muted/20 hover:bg-muted/40 hover:border-primary/30 transition-colors text-left text-xs font-mono text-muted-foreground hover:text-foreground"
                      >
                        <qp.icon className="w-3 h-3 text-primary flex-shrink-0" />
                        {qp.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {messages.map((msg) => (
              <div key={msg.id} className={`flex gap-2.5 ${msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}>
                <div className={`w-6 h-6 flex-shrink-0 flex items-center justify-center border ${
                  msg.role === 'user'
                    ? 'bg-primary/10 border-primary/30 text-primary'
                    : 'bg-muted/30 border-border text-muted-foreground'
                }`}>
                  {msg.role === 'user'
                    ? <User className="w-3 h-3" />
                    : <Bot className="w-3 h-3" />
                  }
                </div>
                <div className={`flex-1 min-w-0 text-xs leading-relaxed font-sans ${
                  msg.role === 'user'
                    ? 'text-right'
                    : ''
                }`}>
                  {msg.role === 'user' ? (
                    <div className="inline-block text-left bg-primary/10 border border-primary/20 px-3 py-2 text-foreground">
                      {msg.content}
                    </div>
                  ) : (
                    <div className="text-left space-y-0.5">
                      {msg.content
                        ? renderMarkdown(msg.content)
                        : msg.isStreaming
                          ? <span className="text-muted-foreground animate-pulse">▋</span>
                          : null
                      }
                      {msg.isStreaming && msg.content && (
                        <span className="inline-block w-0.5 h-3.5 bg-primary animate-pulse ml-0.5 align-middle" />
                      )}
                      {!msg.isStreaming && msg.content && (() => {
                        const sections = extractCitedSections(msg.content);
                        if (sections.length === 0) return null;
                        return (
                          <div className="flex flex-wrap items-center gap-1 mt-2 pt-2 border-t border-border/50">
                            <span className="text-[10px] font-mono text-muted-foreground/60 mr-0.5">参考章节</span>
                            {sections.map((s) => (
                              <span
                                key={s}
                                className="inline-flex items-center px-1.5 py-0 text-[10px] font-mono font-medium bg-primary/10 text-primary border border-primary/30 rounded-sm leading-5"
                              >
                                {s}
                              </span>
                            ))}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </div>
            ))}

            <div ref={messagesEndRef} />
          </div>

          {/* Quick prompts (shown above input when stock selected and messages exist) */}
          {selectedStock && messages.length > 0 && (
            <div className="px-3 pb-2 flex gap-1.5 flex-wrap flex-shrink-0">
              {QUICK_PROMPTS.map((qp) => (
                <button
                  key={qp.label}
                  onClick={() => sendMessage(qp.prompt)}
                  disabled={isStreaming}
                  className="flex items-center gap-1 px-2 py-1 border border-border text-[10px] font-mono text-muted-foreground hover:text-foreground hover:border-primary/30 transition-colors disabled:opacity-40"
                >
                  <qp.icon className="w-2.5 h-2.5 text-primary" />
                  {qp.label}
                </button>
              ))}
            </div>
          )}

          {/* Input */}
          <div className="flex-shrink-0 border-t border-border p-3">
            <form onSubmit={handleSubmit} className="flex gap-2 items-end">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={selectedStock ? `分析 ${selectedStock.name}...` : '输入问题...'}
                rows={1}
                className="flex-1 bg-muted/20 border border-border px-3 py-2 text-xs font-mono resize-none focus:outline-none focus:border-primary transition-colors placeholder:text-muted-foreground/50 min-h-[36px] overflow-hidden"
                disabled={isStreaming && !abortRef.current}
              />
              {isStreaming ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="flex-shrink-0 w-9 h-9 flex items-center justify-center border border-destructive/50 text-destructive hover:bg-destructive/10 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!input.trim()}
                  className="flex-shrink-0 w-9 h-9 flex items-center justify-center border border-primary bg-primary/10 text-primary hover:bg-primary/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {isStreaming
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : <Send className="w-3.5 h-3.5" />
                  }
                </button>
              )}
            </form>
            <p className="text-[10px] text-muted-foreground/40 mt-1.5 font-mono">Enter 发送 · Shift+Enter 换行</p>
          </div>
        </>
      )}
    </div>
  );
});
