import { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'wouter';
import { Bot, Plus, Send, Square, AlertTriangle, MessageSquare, Loader2 } from 'lucide-react';

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');

function apiFetch(path: string, opts?: RequestInit) {
  const key = localStorage.getItem('pirs_api_key') || '';
  return fetch(`${BASE}/api${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': key,
      ...(opts?.headers || {}),
    },
  });
}

interface Conversation {
  id: string;
  title: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

interface Message {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  streaming?: boolean;
}

export default function TongtianxiaoPage() {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Check if Hermes is configured
  useEffect(() => {
    apiFetch('/tongtianxiao/check')
      .then(r => r.json())
      .then((d: { configured: boolean }) => setConfigured(d.configured))
      .catch(() => setConfigured(false));
  }, []);

  // Load conversation list
  const loadConversations = useCallback(async () => {
    setLoadingConvs(true);
    try {
      const r = await apiFetch('/tongtianxiao/conversations');
      const data: Conversation[] = await r.json();
      setConversations(data);
    } finally {
      setLoadingConvs(false);
    }
  }, []);

  useEffect(() => { loadConversations(); }, [loadConversations]);

  // Load messages when active conversation changes
  useEffect(() => {
    if (!activeId) { setMessages([]); return; }
    setLoadingMsgs(true);
    apiFetch(`/tongtianxiao/conversations/${activeId}/messages`)
      .then(r => r.json())
      .then((data: Message[]) => setMessages(data))
      .catch(() => setMessages([]))
      .finally(() => setLoadingMsgs(false));
  }, [activeId]);

  // Auto-scroll on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleNewConversation = async () => {
    try {
      const r = await apiFetch('/tongtianxiao/conversations', { method: 'POST', body: JSON.stringify({}) });
      const data: { conversationId: string; title: string } = await r.json();
      await loadConversations();
      setActiveId(data.conversationId);
      setMessages([]);
    } catch (err) {
      console.error('Failed to create conversation', err);
    }
  };

  const handleStop = async () => {
    if (readerRef.current) {
      try { await readerRef.current.cancel(); } catch {}
      readerRef.current = null;
    }
    if (activeId) {
      apiFetch(`/tongtianxiao/conversations/${activeId}/stop`, { method: 'POST', body: JSON.stringify({}) }).catch(() => {});
    }
    setStreaming(false);
    // Mark any streaming message as done
    setMessages(prev =>
      prev.map(m => m.streaming ? { ...m, streaming: false } : m)
    );
  };

  const handleSend = async () => {
    if (!input.trim() || streaming) return;

    let convId = activeId;

    // Auto-create conversation if none selected
    if (!convId) {
      try {
        const r = await apiFetch('/tongtianxiao/conversations', { method: 'POST', body: JSON.stringify({}) });
        const data: { conversationId: string; title: string } = await r.json();
        convId = data.conversationId;
        setActiveId(convId);
        await loadConversations();
      } catch {
        return;
      }
    }

    const userMsg = input.trim();
    setInput('');
    setMessages(prev => [...prev, { role: 'user', content: userMsg }]);

    // Add empty assistant bubble
    setMessages(prev => [...prev, { role: 'assistant', content: '', streaming: true }]);
    setStreaming(true);

    const key = localStorage.getItem('pirs_api_key') || '';
    try {
      const resp = await fetch(`${BASE}/api/tongtianxiao/conversations/${convId}/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': key,
        },
        body: JSON.stringify({ message: userMsg }),
      });

      if (!resp.ok || !resp.body) {
        const errText = await resp.text();
        setMessages(prev => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last?.streaming) next[next.length - 1] = { ...last, content: `错误: ${errText}`, streaming: false };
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
            const evt = JSON.parse(trimmed.slice(6)) as { type: string; content?: string; message?: string };
            if (evt.type === 'delta' && evt.content) {
              setMessages(prev => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (last?.streaming) next[next.length - 1] = { ...last, content: last.content + evt.content };
                return next;
              });
            } else if (evt.type === 'done' || evt.type === 'stopped') {
              setMessages(prev => prev.map(m => m.streaming ? { ...m, streaming: false } : m));
              setStreaming(false);
              loadConversations();
            } else if (evt.type === 'error') {
              setMessages(prev => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (last?.streaming) next[next.length - 1] = { ...last, content: `⚠ ${evt.message || '未知错误'}`, streaming: false };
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
          if (last?.streaming) next[next.length - 1] = { ...last, content: `⚠ 连接失败：${err.message}`, streaming: false };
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
    return (
      <div className="flex flex-col items-center justify-center h-full gap-6 text-center px-8">
        <div className="w-16 h-16 rounded-none border border-primary/30 flex items-center justify-center">
          <Bot className="w-8 h-8 text-primary/60" />
        </div>
        <div>
          <h2 className="font-mono font-bold text-xl uppercase text-foreground">通天晓未配置</h2>
          <p className="text-muted-foreground text-sm mt-2 max-w-sm">
            请先在设置页面配置 Hermes Agent 端点并启用连接，然后再使用通天晓对话功能。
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
      {/* ── Left sidebar: conversation list ── */}
      <div className="w-64 border-r border-border bg-card flex flex-col shrink-0">
        <div className="p-4 border-b border-border flex items-center justify-between">
          <span className="font-mono text-xs uppercase font-bold text-muted-foreground flex items-center gap-2">
            <Bot className="w-3.5 h-3.5" /> 通天晓
          </span>
          <button
            onClick={handleNewConversation}
            className="flex items-center gap-1 px-2 py-1 border border-primary text-primary hover:bg-primary/10 font-mono text-xs uppercase transition-colors"
            title="新建会话"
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
                  <div className="min-w-0">
                    <div className="font-mono text-xs truncate font-medium">{conv.title}</div>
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
        {!activeId ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-6 text-center px-8">
            <div className="w-16 h-16 border border-primary/20 flex items-center justify-center">
              <Bot className="w-8 h-8 text-primary/40" />
            </div>
            <div>
              <h2 className="font-mono font-bold text-lg uppercase text-foreground">通天晓 Agent</h2>
              <p className="text-muted-foreground text-sm mt-1">选择左侧会话，或新建一个开始对话</p>
            </div>
            <button
              onClick={handleNewConversation}
              className="flex items-center gap-2 px-5 py-2.5 border border-primary text-primary hover:bg-primary/10 font-mono text-sm uppercase transition-colors"
            >
              <Plus className="w-4 h-4" /> 新建会话
            </button>
          </div>
        ) : (
          <>
            {/* Message list */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {loadingMsgs ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : messages.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full gap-3 text-center">
                  <Bot className="w-10 h-10 text-primary/30" />
                  <p className="font-mono text-sm text-muted-foreground">发送消息开始对话</p>
                </div>
              ) : (
                messages.map((msg, i) => (
                  <div
                    key={msg.id || i}
                    className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[75%] px-4 py-3 font-mono text-sm leading-relaxed whitespace-pre-wrap ${
                        msg.role === 'user'
                          ? 'bg-primary text-primary-foreground'
                          : 'border border-border bg-card text-foreground'
                      }`}
                    >
                      {msg.content || (msg.streaming ? (
                        <span className="flex items-center gap-2 text-muted-foreground">
                          <Loader2 className="w-3 h-3 animate-spin" /> 思考中…
                        </span>
                      ) : '')}
                      {msg.streaming && msg.content && (
                        <span className="inline-block w-1 h-4 ml-0.5 bg-primary animate-pulse align-text-bottom" />
                      )}
                    </div>
                  </div>
                ))
              )}
              <div ref={bottomRef} />
            </div>

            {/* Input bar */}
            <div className="border-t border-border p-4 bg-card">
              <div className="flex gap-3 items-end">
                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={e => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  disabled={streaming}
                  rows={1}
                  className="flex-1 bg-background border border-border px-3 py-2.5 font-mono text-sm focus:outline-none focus:border-primary resize-none disabled:opacity-50 leading-relaxed"
                  placeholder="输入问题… (Enter 发送，Shift+Enter 换行)"
                  style={{ minHeight: '42px', maxHeight: '120px' }}
                  onInput={e => {
                    const el = e.currentTarget;
                    el.style.height = 'auto';
                    el.style.height = Math.min(el.scrollHeight, 120) + 'px';
                  }}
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
                通天晓 Agent · 消息自动落库 · 历史刷新不丢失
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
