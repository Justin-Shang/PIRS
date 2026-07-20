import { useState, useEffect, useRef } from 'react';
import { useAutoResize } from '@/hooks/useAutoResize';
import { useGetSettings, useUpdateSettings, useGenerateApiKey, useRevokeApiKey, useGetProfile, useUpdateProfile } from '@workspace/api-client-react';
import { Key, Server, Clock, Plus, Trash2, Copy, Check, Brain, Edit2, Save, X, UserCircle, Bot, Wifi, Loader2, CheckCircle2, XCircle, Globe, History, Bell, BellOff, Volume2, VolumeX, AlertTriangle } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useNotificationPrefs, playNotificationSound } from '@/hooks/useNotificationPrefs';

// ─── types ────────────────────────────────────────────────────────────────────

type HermesConfig = {
  enabled: boolean;
  endpoint_url: string;
  auth_token: string;
  timeout_ms: number;
  description: string;
  model_name: string;
  tenant_id: string;
  wiki_url: string;
  wiki_token: string;
};

type TestResult = { ok: boolean; latency_ms?: number; error?: string; status?: number } | null;

type DataSourceType = "none" | "akshare" | "baostock" | "custom_api" | "hermes";

type DataSourceConfig = {
  type: DataSourceType;
  custom_endpoint: string;
  custom_token: string;
  custom_method: "GET" | "POST";
  custom_metrics_path: string;
};

type LlmModel = {
  id: string;
  label: string;
  provider: string;
  model_name: string;
  api_key: string;
  api_base_url: string;
  temperature: number;
  max_tokens: number;
  task_bindings: string[];
};

type ApiKeyEntry = {
  key_prefix: string;
  key_value: string;
  created_at: string;
  label: string | null;
};

type WikiPushRecord = {
  id: string;
  report_id: string;
  report_title: string;
  pushed_by: string;
  pushed_at: string;
  status: 'success' | 'error';
  error_message: string | null;
};

// ─── URL probe cache (session-scoped, TTL 30s) ────────────────────────────────

type ProbeResult = { ok: boolean; latency_ms?: number; error?: string; status?: number };
type ProbeCacheEntry = { result: ProbeResult; expiresAt: number };
const urlProbeCache = new Map<string, ProbeCacheEntry>();
const URL_PROBE_TTL_MS = 30_000;

function getCachedProbe(url: string): ProbeResult | null {
  const entry = urlProbeCache.get(url);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) { urlProbeCache.delete(url); return null; }
  return entry.result;
}

function setCachedProbe(url: string, result: ProbeResult) {
  urlProbeCache.set(url, { result, expiresAt: Date.now() + URL_PROBE_TTL_MS });
}

// ─── constants ────────────────────────────────────────────────────────────────

const PROVIDERS = [
  { value: 'deepseek',          label: 'DeepSeek',            default_url: 'https://api.deepseek.com/v1',       default_model: 'deepseek-chat' },
  { value: 'openai',            label: 'OpenAI',              default_url: 'https://api.openai.com/v1',         default_model: 'gpt-4o' },
  { value: 'anthropic',         label: 'Anthropic (Claude)',  default_url: 'https://api.anthropic.com/v1',      default_model: 'claude-3-5-sonnet-20241022' },
  { value: 'openai-compatible', label: 'OpenAI 兼容接口',     default_url: '',                                  default_model: '' },
  { value: 'zhipu',             label: '智谱 GLM',            default_url: 'https://open.bigmodel.cn/api/paas/v4', default_model: 'glm-4' },
  { value: 'qwen',              label: '通义千问',             default_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', default_model: 'qwen-max' },
  { value: 'moonshot',          label: 'Moonshot (Kimi)',     default_url: 'https://api.moonshot.cn/v1',        default_model: 'moonshot-v1-32k' },
];

const TASK_BINDINGS = [
  { value: 'default',     label: '默认（所有任务）' },
  { value: 'mda',         label: '财务分析 / MD&A' },
  { value: 'industry',    label: '行业分析' },
  { value: 'competition', label: '竞争格局' },
  { value: 'screening',   label: '筛选条件解析' },
];

function blankModel(): LlmModel {
  return {
    id: crypto.randomUUID(),
    label: '',
    provider: 'deepseek',
    model_name: 'deepseek-chat',
    api_key: '',
    api_base_url: 'https://api.deepseek.com/v1',
    temperature: 0.3,
    max_tokens: 4096,
    task_bindings: ['default'],
  };
}

// ─── LLM Model Card ───────────────────────────────────────────────────────────

function ModelCard({
  model, onEdit, onDelete,
}: {
  model: LlmModel;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const provider = PROVIDERS.find(p => p.value === model.provider);
  const maskedKey = model.api_key
    ? model.api_key.slice(0, 6) + '••••••••' + model.api_key.slice(-3)
    : '（未配置）';

  return (
    <div className="border border-border bg-background p-4 space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Brain className="w-4 h-4 text-primary shrink-0" />
          <div className="min-w-0">
            <div className="font-mono font-bold text-sm text-foreground truncate">
              {model.label || model.model_name || '未命名模型'}
            </div>
            <div className="text-xs text-muted-foreground font-mono mt-0.5">
              {provider?.label || model.provider} · {model.model_name}
            </div>
          </div>
        </div>
        <div className="flex gap-1 shrink-0">
          <button onClick={onEdit} className="p-1.5 text-muted-foreground hover:text-primary transition-colors" title="编辑">
            <Edit2 className="w-3.5 h-3.5" />
          </button>
          <button onClick={onDelete} className="p-1.5 text-muted-foreground hover:text-destructive transition-colors" title="删除">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-[11px] font-mono">
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">API Key</span>
          <code className="text-foreground/70">{maskedKey}</code>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground">Temperature</span>
          <span className="text-foreground">{model.temperature}</span>
        </div>
        <div className="flex items-center gap-2 col-span-2 truncate">
          <span className="text-muted-foreground shrink-0">Base URL</span>
          <span className="text-foreground/70 truncate">{model.api_base_url || '（自动）'}</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-1">
        {model.task_bindings.map(t => {
          const b = TASK_BINDINGS.find(tb => tb.value === t);
          return (
            <span key={t} className="text-[10px] font-mono border border-primary/40 text-primary px-1.5 py-0.5">
              {b?.label || t}
            </span>
          );
        })}
      </div>
    </div>
  );
}

// ─── LLM Model Editor ─────────────────────────────────────────────────────────

function ModelEditor({
  initial, onSave, onCancel,
}: {
  initial: LlmModel;
  onSave: (m: LlmModel) => void;
  onCancel: () => void;
}) {
  const [m, setM] = useState<LlmModel>(initial);
  const [showKey, setShowKey] = useState(false);

  const set = (patch: Partial<LlmModel>) => setM(prev => ({ ...prev, ...patch }));

  const handleProviderChange = (pv: string) => {
    const p = PROVIDERS.find(x => x.value === pv);
    set({
      provider: pv,
      api_base_url: p?.default_url || '',
      model_name: m.model_name || p?.default_model || '',
    });
  };

  const toggleBinding = (v: string) => {
    const bindings = m.task_bindings.includes(v)
      ? m.task_bindings.filter(b => b !== v)
      : [...m.task_bindings, v];
    set({ task_bindings: bindings });
  };

  const valid = m.provider && m.model_name && m.api_key && m.task_bindings.length > 0;

  return (
    <div className="border border-primary/50 bg-card p-5 space-y-5">
      <div className="flex items-center justify-between">
        <span className="font-mono text-sm font-bold uppercase text-primary">
          {initial.label || initial.model_name ? '编辑模型' : '新增模型'}
        </span>
        <button onClick={onCancel} className="p-1 text-muted-foreground hover:text-foreground">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-4">
        {/* Label */}
        <div className="col-span-2">
          <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">备注名称</label>
          <input
            value={m.label}
            onChange={e => set({ label: e.target.value })}
            className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
            placeholder="e.g. DeepSeek 主力模型"
          />
        </div>

        {/* Provider */}
        <div>
          <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">提供商 *</label>
          <select
            value={m.provider}
            onChange={e => handleProviderChange(e.target.value)}
            className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary appearance-none"
          >
            {PROVIDERS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </div>

        {/* Model name */}
        <div>
          <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">模型名称 *</label>
          <input
            value={m.model_name}
            onChange={e => set({ model_name: e.target.value })}
            className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
            placeholder="e.g. deepseek-chat"
          />
        </div>

        {/* API Key */}
        <div className="col-span-2">
          <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">API Key *</label>
          <div className="flex gap-2">
            <input
              type={showKey ? 'text' : 'password'}
              value={m.api_key}
              onChange={e => set({ api_key: e.target.value })}
              className="flex-1 bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
              placeholder="sk-..."
            />
            <button
              type="button"
              onClick={() => setShowKey(v => !v)}
              className="px-3 border border-border text-muted-foreground hover:text-foreground font-mono text-xs"
            >
              {showKey ? '隐藏' : '显示'}
            </button>
          </div>
        </div>

        {/* Base URL */}
        <div className="col-span-2">
          <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">Base URL</label>
          <input
            value={m.api_base_url}
            onChange={e => set({ api_base_url: e.target.value })}
            className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
            placeholder="https://api.deepseek.com/v1"
          />
          <p className="text-[10px] text-muted-foreground mt-1">留空则按提供商自动填充</p>
        </div>

        {/* Temperature */}
        <div>
          <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">
            Temperature <span className="text-foreground font-bold">{m.temperature}</span>
          </label>
          <input
            type="range" min={0} max={2} step={0.05}
            value={m.temperature}
            onChange={e => set({ temperature: parseFloat(e.target.value) })}
            className="w-full h-1.5 appearance-none bg-muted cursor-pointer"
            style={{ accentColor: '#d97706' }}
          />
          <div className="flex justify-between text-[9px] font-mono text-muted-foreground mt-0.5">
            <span>0 精确</span><span>1 均衡</span><span>2 创意</span>
          </div>
        </div>

        {/* Max tokens */}
        <div>
          <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">Max Tokens</label>
          <input
            type="number" min={256} max={128000} step={256}
            value={m.max_tokens}
            onChange={e => set({ max_tokens: parseInt(e.target.value) || 4096 })}
            className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary text-right"
          />
        </div>

        {/* Task bindings */}
        <div className="col-span-2">
          <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-2">任务绑定 * <span className="normal-case text-muted-foreground/60">（此模型负责哪些任务）</span></label>
          <div className="flex flex-wrap gap-2">
            {TASK_BINDINGS.map(tb => {
              const active = m.task_bindings.includes(tb.value);
              return (
                <button
                  key={tb.value}
                  type="button"
                  onClick={() => toggleBinding(tb.value)}
                  className={`px-3 py-1.5 font-mono text-xs border transition-colors ${
                    active ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/50'
                  }`}
                >
                  {tb.label}
                </button>
              );
            })}
          </div>
          <p className="text-[10px] text-muted-foreground mt-1.5">
            选"默认"则承接所有未被特定绑定的任务。可为不同任务绑定不同模型。
          </p>
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <button onClick={onCancel} className="px-4 py-2 border border-border text-muted-foreground hover:bg-muted font-mono text-xs uppercase">
          取消
        </button>
        <button
          onClick={() => valid && onSave(m)}
          disabled={!valid}
          className="flex items-center gap-1.5 px-4 py-2 bg-primary text-primary-foreground font-mono font-bold text-xs uppercase hover:bg-primary/90 disabled:opacity-40"
        >
          <Save className="w-3.5 h-3.5" /> 保存模型
        </button>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

const RISK_OPTIONS = [
  { value: 'conservative', label: '保守型' },
  { value: 'neutral',      label: '均衡型' },
  { value: 'aggressive',   label: '激进型' },
];
const PERIOD_OPTIONS = [
  { value: 'short',  label: '短期（< 3 个月）' },
  { value: 'medium', label: '中期（3–12 个月）' },
  { value: 'long',   label: '长期（> 1 年）' },
];

export default function SettingsPage() {
  const { data: settings, refetch } = useGetSettings();
  const updateMutation = useUpdateSettings();
  const generateMutation = useGenerateApiKey();
  const revokeMutation = useRevokeApiKey();
  const { data: profile, refetch: refetchProfile } = useGetProfile();
  const updateProfileMutation = useUpdateProfile();
  const { toast } = useToast();
  const { browserPushEnabled, soundEnabled, setBrowserPushEnabled, setSoundEnabled } = useNotificationPrefs();

  const [dataSource, setDataSource] = useState<DataSourceConfig>({
    type: 'none', custom_endpoint: '', custom_token: '', custom_method: 'GET', custom_metrics_path: '',
  });
  const [dsTokenEditing, setDsTokenEditing] = useState(false);
  const [cronWatchlist, setCronWatchlist] = useState('');
  const [cronScreening, setCronScreening] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);

  // Analyst preferences
  const [riskPref, setRiskPref] = useState('neutral');
  const [holdingPeriod, setHoldingPeriod] = useState('medium');
  const [bio, setBio] = useState('');
  const bioRef = useRef<HTMLTextAreaElement>(null);
  useAutoResize(bioRef, bio, 120);
  const [prefDirty, setPrefDirty] = useState(false);

  // LLM model editing state
  const [editingModel, setEditingModel] = useState<LlmModel | null>(null);
  const [isAddingModel, setIsAddingModel] = useState(false);

  // Hermes config
  const [hermes, setHermes] = useState<HermesConfig>({
    enabled: false, endpoint_url: '', auth_token: '', timeout_ms: 30000, description: '', model_name: 'tongtianxiao', tenant_id: 'default', wiki_url: '', wiki_token: '',
  });
  const [hermesTokenEditing, setHermesTokenEditing] = useState(false);
  const [hermesShowToken, setHermesShowToken] = useState(false);
  const [hermesDirty, setHermesDirty] = useState(false);
  const [hermesSaving, setHermesSaving] = useState(false);
  const [testResult, setTestResult] = useState<TestResult>(null);
  const [testing, setTesting] = useState(false);
  const [hermesErrors, setHermesErrors] = useState<{ endpoint_url?: string; auth_token?: string; wiki_url?: string }>({});
  const [endpointProbing, setEndpointProbing] = useState(false);
  const [endpointProbeResult, setEndpointProbeResult] = useState<{ ok: boolean; latency_ms?: number; error?: string } | null>(null);

  // Wiki config (stored inside hermesConfig JSON)
  const [wikiTokenEditing, setWikiTokenEditing] = useState(false);
  const [wikiShowToken, setWikiShowToken] = useState(false);
  const [wikiTestResult, setWikiTestResult] = useState<TestResult>(null);
  const [wikiTesting, setWikiTesting] = useState(false);
  const [wikiUrlProbing, setWikiUrlProbing] = useState(false);
  const [wikiUrlProbeResult, setWikiUrlProbeResult] = useState<{ ok: boolean; latency_ms?: number; error?: string; status?: number } | null>(null);
  const [wikiPushHistory, setWikiPushHistory] = useState<WikiPushRecord[]>([]);
  const [wikiHistoryLoading, setWikiHistoryLoading] = useState(false);
  const [wikiHistoryTotal, setWikiHistoryTotal] = useState(0);
  const [wikiHistoryOffset, setWikiHistoryOffset] = useState(0);
  const [wikiSearchQuery, setWikiSearchQuery] = useState('');
  const [wikiStatusFilter, setWikiStatusFilter] = useState<'all' | 'success' | 'error'>('all');
  const WIKI_PAGE_SIZE = 20;

  const fetchWikiHistory = (opts: { offset?: number; q?: string; status?: 'all' | 'success' | 'error'; append?: boolean } = {}) => {
    const offset = opts.offset ?? 0;
    const q = opts.q ?? wikiSearchQuery;
    const status = opts.status ?? wikiStatusFilter;
    const append = opts.append ?? false;

    const params = new URLSearchParams({ limit: String(WIKI_PAGE_SIZE), offset: String(offset) });
    if (q) params.set('q', q);
    if (status !== 'all') params.set('status', status);

    setWikiHistoryLoading(true);
    fetch(`/api/wiki/push-history?${params}`)
      .then(r => r.json())
      .then(data => {
        if (data && Array.isArray(data.records)) {
          setWikiPushHistory(prev => append ? [...prev, ...data.records] : data.records);
          setWikiHistoryTotal(data.total ?? 0);
          setWikiHistoryOffset(offset);
        } else {
          setWikiPushHistory([]);
          setWikiHistoryTotal(0);
          setWikiHistoryOffset(0);
        }
      })
      .catch(() => { setWikiPushHistory([]); setWikiHistoryTotal(0); })
      .finally(() => setWikiHistoryLoading(false));
  };

  // Fetch global wiki push history on mount
  useEffect(() => {
    fetchWikiHistory({ offset: 0 });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (settings) {
      const dsc = (settings as any).data_source_config as DataSourceConfig | undefined;
      if (dsc) setDataSource({
        type:                dsc.type                || 'none',
        custom_endpoint:     dsc.custom_endpoint     || '',
        custom_token:        dsc.custom_token        || '',
        custom_method:       dsc.custom_method       || 'GET',
        custom_metrics_path: dsc.custom_metrics_path || '',
      });
      setCronWatchlist(settings.cron_watchlist_refresh || '');
      setCronScreening(settings.cron_screening || '');
      const hc = (settings as any).hermes_config as HermesConfig | undefined;
      if (hc) {
        setHermes({
          enabled:      hc.enabled      ?? false,
          endpoint_url: hc.endpoint_url ?? '',
          auth_token:   hc.auth_token   ?? '',   // masked value from server
          timeout_ms:   hc.timeout_ms   ?? 30000,
          description:  hc.description  ?? '',
          model_name:   (hc as any).model_name   ?? 'tongtianxiao',
          tenant_id:    (hc as any).tenant_id    ?? 'default',
          wiki_url:     (hc as any).wiki_url     ?? '',
          wiki_token:   (hc as any).wiki_token   ?? '',  // masked value from server
        });
      }
    }
  }, [settings]);

  useEffect(() => {
    if (profile) {
      setRiskPref((profile.risk_preference as string) || 'neutral');
      setHoldingPeriod((profile.holding_period as string) || 'medium');
      setBio(profile.bio || '');
      setPrefDirty(false);
    }
  }, [profile]);

  const handleSavePreferences = async () => {
    try {
      await updateProfileMutation.mutateAsync({ data: { risk_preference: riskPref as any, holding_period: holdingPeriod as any, bio } });
      setPrefDirty(false);
      refetchProfile();
      toast({ title: '偏好已保存' });
    } catch {
      toast({ title: '保存失败', variant: 'destructive' });
    }
  };

  const validateHermes = (): boolean => {
    if (!hermes.enabled) {
      setHermesErrors({});
      return true;
    }
    const errors: { endpoint_url?: string; auth_token?: string; wiki_url?: string } = {};
    const url = hermes.endpoint_url.trim();
    if (!url) {
      errors.endpoint_url = '必填：请输入 Agent 端点地址';
    } else {
      try { new URL(url); } catch {
        errors.endpoint_url = '格式无效，请检查 URL（需含 https://）';
      }
    }
    if (!hermes.auth_token.trim()) {
      errors.auth_token = '必填：请输入鉴权 Token';
    }
    const wikiUrl = hermes.wiki_url.trim();
    if (wikiUrl) {
      try { new URL(wikiUrl); } catch {
        errors.wiki_url = '格式无效，请检查 Wiki URL（需含 https://）';
      }
    }
    setHermesErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSaveHermes = async () => {
    if (!validateHermes()) return;
    setHermesSaving(true);
    try {
      await updateMutation.mutateAsync({ data: { hermes_config: hermes } as any });
      setHermesDirty(false);
      setHermesTokenEditing(false);
      setHermesErrors({});
      refetch();
      toast({ title: 'Hermes 配置已保存' });
      // Auto connectivity test after save
      if (hermes.enabled && hermes.endpoint_url) {
        setTesting(true);
        setTestResult(null);
        try {
          const resp = await fetch('/api/settings/hermes/test', { method: 'POST' });
          const data = await resp.json();
          setTestResult(data);
        } catch (e) {
          setTestResult({ ok: false, error: String(e) });
        } finally {
          setTesting(false);
        }
      }
    } catch {
      toast({ title: '保存失败', variant: 'destructive' });
    } finally {
      setHermesSaving(false);
    }
  };

  const handleTestHermes = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const resp = await fetch('/api/settings/hermes/test', { method: 'POST' });
      const data = await resp.json();
      setTestResult(data);
    } catch (e) {
      setTestResult({ ok: false, error: String(e) });
    } finally {
      setTesting(false);
    }
  };

  const handleEndpointUrlBlur = async () => {
    const url = hermes.endpoint_url.trim();
    if (!url) return;
    // Skip probe if format is already invalid (validateHermes will catch it)
    try { new URL(url); } catch { return; }
    // Return cached result if still fresh
    const cached = getCachedProbe(url);
    if (cached) { setEndpointProbeResult(cached); return; }
    setEndpointProbing(true);
    setEndpointProbeResult(null);
    try {
      const resp = await fetch('/api/settings/url-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await resp.json();
      setCachedProbe(url, data);
      setEndpointProbeResult(data);
    } catch (e) {
      setEndpointProbeResult({ ok: false, error: String(e) });
    } finally {
      setEndpointProbing(false);
    }
  };

  const handleWikiUrlBlur = async () => {
    const url = hermes.wiki_url.trim();
    if (!url) return;
    // Skip probe if format is invalid
    try { new URL(url); } catch { return; }
    // Return cached result if still fresh
    const cached = getCachedProbe(url);
    if (cached) { setWikiUrlProbeResult(cached); return; }
    setWikiUrlProbing(true);
    setWikiUrlProbeResult(null);
    try {
      const resp = await fetch('/api/settings/url-probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await resp.json();
      setCachedProbe(url, data);
      setWikiUrlProbeResult(data);
    } catch (e) {
      setWikiUrlProbeResult({ ok: false, error: String(e) });
    } finally {
      setWikiUrlProbing(false);
    }
  };

  const handleTestWikiConnectivity = async () => {
    const url = hermes.wiki_url.trim();
    if (!url) return;
    setWikiUrlProbing(true);
    setWikiUrlProbeResult(null);
    try {
      const resp = await fetch('/api/settings/wiki/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      let data: { ok: boolean; latency_ms?: number; error?: string; status?: number };
      try {
        data = await resp.json();
      } catch {
        data = { ok: false, error: `HTTP ${resp.status}` };
      }
      setWikiUrlProbeResult(data);
    } catch (e) {
      setWikiUrlProbeResult({ ok: false, error: String(e) });
    } finally {
      setWikiUrlProbing(false);
    }
  };

  const handleTestWikiPush = async () => {
    setWikiTesting(true);
    setWikiTestResult(null);
    try {
      const apiKey = localStorage.getItem('pirs_api_key') || '';
      const resp = await fetch('/api/wiki/push-ui', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ title: 'PIRS 连通性测试', content: `# PIRS 连通性测试\n\n此推送由 PIRS 设置页发起，用于验证 Wiki Endpoint 连通性。\n\n时间：${new Date().toLocaleString('zh-CN')}` }),
      });
      const data = await resp.json();
      setWikiTestResult(data);
    } catch (e) {
      setWikiTestResult({ ok: false, error: String(e) });
    } finally {
      setWikiTesting(false);
    }
  };

  const llmModels = (settings?.llm_models as unknown as LlmModel[]) || [];
  const apiKeys = (settings?.api_keys as unknown as ApiKeyEntry[]) || [];

  // ── LLM helpers ──

  async function saveLlmModels(models: LlmModel[]) {
    await updateMutation.mutateAsync({ data: { llm_models: models as any } });
    refetch();
  }

  const handleAddModel = async (m: LlmModel) => {
    await saveLlmModels([...llmModels, m]);
    setIsAddingModel(false);
    toast({ title: '模型已添加' });
  };

  const handleEditModel = async (m: LlmModel) => {
    await saveLlmModels(llmModels.map(x => x.id === m.id ? m : x));
    setEditingModel(null);
    toast({ title: '模型已更新' });
  };

  const handleDeleteModel = async (id: string) => {
    await saveLlmModels(llmModels.filter(m => m.id !== id));
    toast({ title: '模型已删除' });
  };

  // ── System helpers ──

  const handleSaveSystem = async () => {
    try {
      await updateMutation.mutateAsync({
        data: {
          data_source_config: dataSource,
          cron_watchlist_refresh: cronWatchlist,
          cron_screening: cronScreening,
        },
      });
      toast({ title: '配置已保存' });
      refetch();
      setDsTokenEditing(false);
    } catch {
      toast({ title: '保存失败', variant: 'destructive' });
    }
  };

  const handleGenerateKey = async () => {
    try {
      await generateMutation.mutateAsync();
      toast({ title: 'API Key 已生成', description: '可随时从下方复制' });
      refetch();
    } catch {
      toast({ title: '生成失败', variant: 'destructive' });
    }
  };

  const handleRevokeKey = async (prefix: string) => {
    setRevoking(prefix);
    try {
      await revokeMutation.mutateAsync({ key: prefix });
      toast({ title: 'Key 已吊销' });
      refetch();
    } catch {
      toast({ title: '吊销失败', variant: 'destructive' });
    } finally {
      setRevoking(null);
    }
  };

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 2000);
    });
  };

  if (!settings) {
    return <div className="p-8 font-mono text-muted-foreground animate-pulse">LOADING SETTINGS...</div>;
  }

  return (
    <div className="max-w-[860px] mx-auto space-y-8 pb-12">
      <div>
        <h1 className="text-2xl font-bold font-mono tracking-tight uppercase">System Configuration</h1>
        <p className="text-muted-foreground mt-1 text-sm">LLM 模型、数据源、Agent API 与自动化调度</p>
      </div>

      {/* ── Hermes Agent 连接 ────────────────────────── */}
      <section className="border border-border bg-card p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
            <Bot className="w-4 h-4 text-primary" /> Hermes Agent 连接
          </h2>
          <div className="flex items-center gap-2">
            {hermes.endpoint_url && (
              <button
                onClick={handleTestHermes}
                disabled={testing}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-border text-muted-foreground hover:border-primary hover:text-primary font-mono text-xs uppercase transition-colors disabled:opacity-50"
              >
                {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
                {testing ? '测试中...' : '测试连接'}
              </button>
            )}
            {hermesDirty && (
              <button
                onClick={handleSaveHermes}
                disabled={hermesSaving}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-primary text-primary-foreground font-mono font-bold text-xs uppercase hover:bg-primary/90 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {hermesSaving ? '保存中...' : '保存'}
              </button>
            )}
          </div>
        </div>

        {/* Connection status */}
        {testResult && (
          <div className={`flex items-center gap-3 px-4 py-3 border font-mono text-sm ${testResult.ok ? 'border-green-500/40 bg-green-500/5 text-green-400' : 'border-destructive/40 bg-destructive/5 text-destructive'}`}>
            {testResult.ok
              ? <CheckCircle2 className="w-4 h-4 shrink-0" />
              : <XCircle className="w-4 h-4 shrink-0" />}
            <span>
              {testResult.ok
                ? `连接成功 · 延迟 ${testResult.latency_ms}ms`
                : `连接失败：${testResult.error}`}
            </span>
          </div>
        )}

        {/* Enable toggle */}
        <div className="flex items-center justify-between py-2 border-b border-border">
          <div>
            <div className="font-mono text-sm font-bold">启用 Hermes 委托</div>
            <div className="text-xs text-muted-foreground mt-0.5">
              开启后，AI 推理任务（深度研究、市场扫描）将委托给 Hermes 执行，无需单独配置 LLM
            </div>
          </div>
          <button
            onClick={() => { setHermes(h => ({ ...h, enabled: !h.enabled })); setHermesDirty(true); }}
            className={`relative w-11 h-6 rounded-none border transition-colors shrink-0 ${hermes.enabled ? 'bg-primary border-primary' : 'bg-muted border-border'}`}
          >
            <span className={`absolute top-0.5 w-5 h-5 bg-white transition-all ${hermes.enabled ? 'left-5' : 'left-0.5'}`} />
          </button>
        </div>

        <div className="grid gap-4 max-w-xl">
          {/* Endpoint URL */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">Agent 端点 URL *</label>
            <div className="relative">
              <input
                value={hermes.endpoint_url}
                onChange={e => {
                  setHermes(h => ({ ...h, endpoint_url: e.target.value }));
                  setHermesDirty(true);
                  setTestResult(null);
                  setEndpointProbeResult(null);
                  if (hermesErrors.endpoint_url) setHermesErrors(err => ({ ...err, endpoint_url: undefined }));
                }}
                onBlur={handleEndpointUrlBlur}
                className={`w-full bg-background border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary pr-8 ${hermesErrors.endpoint_url ? 'border-destructive' : 'border-border'}`}
                placeholder="https://your-hermes.example.com"
              />
              {endpointProbing && (
                <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 animate-spin text-muted-foreground" />
              )}
              {!endpointProbing && endpointProbeResult?.ok && (
                <CheckCircle2 className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-green-500" />
              )}
              {!endpointProbing && endpointProbeResult && !endpointProbeResult.ok && (
                <XCircle className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-amber-500" />
              )}
            </div>
            {hermesErrors.endpoint_url
              ? <p className="text-[10px] text-destructive mt-1 font-mono">{hermesErrors.endpoint_url}</p>
              : endpointProbeResult && !endpointProbeResult.ok
                ? <p className="text-[10px] text-amber-500 mt-1 font-mono">⚠ 地址探测失败（{endpointProbeResult.error}）— 仍可保存，但请确认地址可访问</p>
                : endpointProbeResult?.ok
                  ? <p className="text-[10px] text-green-500 mt-1 font-mono">✓ 地址可达 · 延迟 {endpointProbeResult.latency_ms}ms</p>
                  : <p className="text-[10px] text-muted-foreground mt-1">PIRS 会向此地址发 POST 请求，路径约定见文档</p>
            }
          </div>

          {/* Auth token */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">鉴权 Token *</label>
            <div className="flex gap-2">
              {hermesTokenEditing ? (
                <input
                  type={hermesShowToken ? 'text' : 'password'}
                  value={hermes.auth_token}
                  onChange={e => {
                    setHermes(h => ({ ...h, auth_token: e.target.value }));
                    setHermesDirty(true);
                    if (hermesErrors.auth_token) setHermesErrors(err => ({ ...err, auth_token: undefined }));
                  }}
                  autoFocus
                  className={`flex-1 bg-background border px-3 py-2 font-mono text-sm focus:outline-none ${hermesErrors.auth_token ? 'border-destructive' : 'border-primary'}`}
                  placeholder="Bearer token / API key"
                />
              ) : (
                <div className={`flex-1 bg-background border px-3 py-2 font-mono text-sm text-muted-foreground ${hermesErrors.auth_token ? 'border-destructive' : 'border-border'}`}>
                  {hermes.auth_token ? hermes.auth_token : <span className="opacity-40">（未配置）</span>}
                </div>
              )}
              <button
                onClick={() => { setHermesShowToken(v => !v); }}
                className="px-3 border border-border text-muted-foreground hover:text-foreground font-mono text-xs"
              >
                {hermesShowToken ? '隐藏' : '显示'}
              </button>
              <button
                onClick={() => {
                  setHermesTokenEditing(v => !v);
                  if (!hermesTokenEditing) setHermes(h => ({ ...h, auth_token: '' }));
                  if (hermesErrors.auth_token) setHermesErrors(err => ({ ...err, auth_token: undefined }));
                }}
                className="px-3 border border-border text-muted-foreground hover:text-primary font-mono text-xs"
              >
                {hermesTokenEditing ? '取消' : '修改'}
              </button>
            </div>
            {hermesErrors.auth_token && (
              <p className="text-[10px] text-destructive mt-1 font-mono">{hermesErrors.auth_token}</p>
            )}
          </div>

          {/* Timeout */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">超时 (ms)</label>
            <input
              type="number" min={5000} max={300000} step={1000}
              value={hermes.timeout_ms}
              onChange={e => { setHermes(h => ({ ...h, timeout_ms: parseInt(e.target.value) || 30000 })); setHermesDirty(true); }}
              className="w-40 bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary text-right"
            />
          </div>

          {/* Model name */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">模型名称 (Model Name)</label>
            <input
              value={hermes.model_name}
              onChange={e => { setHermes(h => ({ ...h, model_name: e.target.value })); setHermesDirty(true); }}
              className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
              placeholder="tongtianxiao"
            />
            <p className="text-[10px] text-muted-foreground mt-1">Hermes 推理请求使用的模型标识符</p>
          </div>

          {/* Tenant ID */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">租户 ID (Tenant ID)</label>
            <input
              value={hermes.tenant_id}
              onChange={e => { setHermes(h => ({ ...h, tenant_id: e.target.value })); setHermesDirty(true); }}
              className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
              placeholder="default"
            />
            <p className="text-[10px] text-muted-foreground mt-1">用于拼装会话 Key：tongtianxiao:web:{'{tenant_id}'}:user:session</p>
          </div>

          {/* Description */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">备注</label>
            <input
              value={hermes.description}
              onChange={e => { setHermes(h => ({ ...h, description: e.target.value })); setHermesDirty(true); }}
              className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
              placeholder="e.g. 本地 Hermes v2 · 16B 模型"
            />
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          PIRS 使用 Bearer Token 调用 Hermes；Hermes 回调 PIRS 时使用上方生成的 Agent API Key。
        </p>
      </section>

      {/* ── Wiki 集成 ─────────────────────────────────── */}
      <section className="border border-border bg-card p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
            <Globe className="w-4 h-4 text-primary" /> Wiki 集成
          </h2>
          <div className="flex items-center gap-2">
            {hermes.wiki_url && (
              <button
                onClick={handleTestWikiConnectivity}
                disabled={wikiUrlProbing}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-border text-muted-foreground hover:border-primary hover:text-primary font-mono text-xs uppercase transition-colors disabled:opacity-50"
              >
                {wikiUrlProbing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
                {wikiUrlProbing ? '探测中...' : '测试连通'}
              </button>
            )}
            {hermes.wiki_url && (
              <button
                onClick={handleTestWikiPush}
                disabled={wikiTesting}
                className="flex items-center gap-1.5 px-3 py-1.5 border border-border text-muted-foreground hover:border-primary hover:text-primary font-mono text-xs uppercase transition-colors disabled:opacity-50"
              >
                {wikiTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
                {wikiTesting ? '推送中...' : '测试推送'}
              </button>
            )}
            {hermesDirty && (
              <button
                onClick={handleSaveHermes}
                disabled={hermesSaving}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-primary text-primary-foreground font-mono font-bold text-xs uppercase hover:bg-primary/90 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {hermesSaving ? '保存中...' : '保存'}
              </button>
            )}
          </div>
        </div>

        {/* Wiki push test result */}
        {wikiTestResult && (
          <div className={`flex items-center gap-3 px-4 py-3 border font-mono text-sm ${wikiTestResult.ok ? 'border-green-500/40 bg-green-500/5 text-green-400' : 'border-destructive/40 bg-destructive/5 text-destructive'}`}>
            {wikiTestResult.ok
              ? <CheckCircle2 className="w-4 h-4 shrink-0" />
              : <XCircle className="w-4 h-4 shrink-0" />}
            <span>
              {wikiTestResult.ok
                ? `推送成功 · Wiki 端已接收`
                : `推送失败：${wikiTestResult.error}`}
            </span>
          </div>
        )}

        <div className="grid gap-4 max-w-xl">
          {/* Wiki Endpoint URL */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">Wiki Endpoint URL</label>
            <div className="relative">
              <input
                value={hermes.wiki_url}
                onChange={e => {
                  setHermes(h => ({ ...h, wiki_url: e.target.value }));
                  setHermesDirty(true);
                  setWikiTestResult(null);
                  setWikiUrlProbeResult(null);
                  if (hermesErrors.wiki_url) setHermesErrors(prev => ({ ...prev, wiki_url: undefined }));
                }}
                onBlur={handleWikiUrlBlur}
                className={`w-full bg-background border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary pr-8 ${hermesErrors.wiki_url ? 'border-destructive' : 'border-border'}`}
                placeholder="https://your-wiki.example.com/api/pages"
              />
              {wikiUrlProbing && (
                <Loader2 className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 animate-spin text-muted-foreground" />
              )}
              {!wikiUrlProbing && wikiUrlProbeResult?.ok && (
                <CheckCircle2 className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-green-500" />
              )}
              {!wikiUrlProbing && wikiUrlProbeResult && !wikiUrlProbeResult.ok && (
                <XCircle className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-amber-500" />
              )}
            </div>
            {hermesErrors.wiki_url
              ? <p className="text-[10px] text-destructive mt-1 font-mono">{hermesErrors.wiki_url}</p>
              : wikiUrlProbeResult && !wikiUrlProbeResult.ok
                ? <p className="text-[10px] text-amber-500 mt-1 font-mono">⚠ 地址探测失败（{wikiUrlProbeResult.error}）— 仍可保存，但请确认地址可访问</p>
                : wikiUrlProbeResult?.ok
                  ? <p className="text-[10px] text-green-500 mt-1 font-mono">✓ 地址可达 · 延迟 {wikiUrlProbeResult.latency_ms}ms</p>
                  : <p className="text-[10px] text-muted-foreground mt-1">PIRS 和 Hermes 会向此地址发送 POST 请求，携带 {'{title, content, source, pushed_at}'}</p>
            }
          </div>

          {/* Wiki Token */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">Wiki Token（可选）</label>
            <div className="flex gap-2">
              {wikiTokenEditing ? (
                <input
                  type={wikiShowToken ? 'text' : 'password'}
                  value={hermes.wiki_token}
                  onChange={e => { setHermes(h => ({ ...h, wiki_token: e.target.value })); setHermesDirty(true); }}
                  autoFocus
                  className="flex-1 bg-background border border-primary px-3 py-2 font-mono text-sm focus:outline-none"
                  placeholder="Bearer token / API key"
                />
              ) : (
                <div className="flex-1 bg-background border border-border px-3 py-2 font-mono text-sm text-muted-foreground">
                  {hermes.wiki_token ? hermes.wiki_token : <span className="opacity-40">（未配置）</span>}
                </div>
              )}
              <button
                onClick={() => setWikiShowToken(v => !v)}
                className="px-3 border border-border text-muted-foreground hover:text-foreground font-mono text-xs"
              >
                {wikiShowToken ? '隐藏' : '显示'}
              </button>
              <button
                onClick={() => { setWikiTokenEditing(v => !v); if (!wikiTokenEditing) setHermes(h => ({ ...h, wiki_token: '' })); }}
                className="px-3 border border-border text-muted-foreground hover:text-primary font-mono text-xs"
              >
                {wikiTokenEditing ? '取消' : '修改'}
              </button>
            </div>
            <p className="text-[10px] text-muted-foreground mt-1">若 Wiki 系统需要鉴权，将作为 Authorization: Bearer &lt;token&gt; 头发送</p>
          </div>
        </div>

        {/* Hermes 调用示例 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono text-muted-foreground uppercase">Hermes 调用示例（可复制给 Agent）</span>
            <button
              onClick={() => {
                const firstKey = apiKeys[0]?.key_value ?? '<YOUR_PIRS_API_KEY>';
                const domain = window.location.hostname;
                const baseUrl = `https://${domain}/api`;
                const example = `# 推送已有研究报告
POST ${baseUrl}/wiki/push
Authorization: Bearer ${firstKey}
Content-Type: application/json

{"report_id": "<report_id>"}

# 推送自定义内容
POST ${baseUrl}/wiki/push
Authorization: Bearer ${firstKey}
Content-Type: application/json

{"title": "报告标题", "content": "Markdown 正文"}`;
                navigator.clipboard.writeText(example).then(() => {
                  setCopiedKey('wiki-example');
                  setTimeout(() => setCopiedKey(null), 2000);
                });
              }}
              className="flex items-center gap-1.5 px-2.5 py-1 border border-border text-muted-foreground hover:border-primary hover:text-primary font-mono text-[10px] uppercase transition-colors"
            >
              {copiedKey === 'wiki-example'
                ? <><Check className="w-3 h-3 text-green-500" /><span className="text-green-500">已复制</span></>
                : <><Copy className="w-3 h-3" /><span>复制</span></>}
            </button>
          </div>
          <pre className="bg-muted/30 border border-border p-3 font-mono text-[11px] text-foreground/80 overflow-x-auto whitespace-pre leading-relaxed">
{`POST /api/wiki/push
Authorization: Bearer <PIRS_AGENT_API_KEY>
Content-Type: application/json

// 方式一：按报告 ID 推送（推荐）
{ "report_id": "<report_id>" }

// 方式二：推送自定义内容
{ "title": "标题", "content": "Markdown 正文" }`}
          </pre>
          <p className="text-[10px] text-muted-foreground">
            PIRS_AGENT_API_KEY 在下方「Hermes Agent API Keys」处生成。推送成功返回 <code className="bg-muted px-0.5">{"{ ok: true }"}</code>。
          </p>
        </div>

        <p className="text-xs text-muted-foreground">
          配置后可在报告页手动「推送到 Wiki」，或让 Hermes 通过 <code className="font-mono text-xs bg-muted px-1">POST /api/wiki/push</code>（API Key 鉴权）主动写入。
        </p>
      </section>

      {/* ── Wiki 推送历史 ─────────────────────────────── */}
      <section className="border border-border bg-card p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
            <History className="w-4 h-4 text-primary" /> Wiki 推送历史
          </h2>
          <button
            onClick={() => fetchWikiHistory({ offset: 0 })}
            disabled={wikiHistoryLoading}
            className="flex items-center gap-1.5 px-2.5 py-1 border border-border text-muted-foreground hover:border-primary hover:text-primary font-mono text-[10px] uppercase transition-colors disabled:opacity-50"
          >
            {wikiHistoryLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <History className="w-3 h-3" />}
            刷新
          </button>
        </div>

        {/* Search & filter controls */}
        <div className="flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <input
              value={wikiSearchQuery}
              onChange={e => {
                const q = e.target.value;
                setWikiSearchQuery(q);
                fetchWikiHistory({ offset: 0, q });
              }}
              placeholder="按报告名称搜索…"
              className="w-full bg-background border border-border px-3 py-1.5 font-mono text-xs focus:outline-none focus:border-primary pr-7"
            />
            {wikiSearchQuery && (
              <button
                onClick={() => { setWikiSearchQuery(''); fetchWikiHistory({ offset: 0, q: '' }); }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <div className="flex gap-1 font-mono text-[10px]">
            {(['all', 'success', 'error'] as const).map(s => (
              <button
                key={s}
                onClick={() => { setWikiStatusFilter(s); fetchWikiHistory({ offset: 0, status: s }); }}
                className={`px-2.5 py-1.5 border transition-colors uppercase ${
                  wikiStatusFilter === s
                    ? s === 'success' ? 'border-green-500 text-green-500 bg-green-500/5'
                      : s === 'error' ? 'border-destructive text-destructive bg-destructive/5'
                      : 'border-primary text-primary bg-primary/5'
                    : 'border-border text-muted-foreground hover:border-border/80'
                }`}
              >
                {s === 'all' ? '全部' : s === 'success' ? '成功' : '失败'}
              </button>
            ))}
          </div>
          {wikiHistoryTotal > 0 && (
            <span className="font-mono text-[10px] text-muted-foreground ml-auto shrink-0">
              共 {wikiHistoryTotal} 条
            </span>
          )}
        </div>

        {wikiHistoryLoading && wikiPushHistory.length === 0 ? (
          <div className="py-8 text-center font-mono text-xs text-muted-foreground animate-pulse">LOADING...</div>
        ) : wikiPushHistory.length === 0 ? (
          <div className="border border-dashed border-border py-8 text-center font-mono text-sm text-muted-foreground">
            {wikiSearchQuery || wikiStatusFilter !== 'all' ? '没有符合条件的记录' : '暂无推送记录'}
          </div>
        ) : (
          <>
            <div className="space-y-0 border border-border overflow-hidden">
              {wikiPushHistory.map((record, idx) => (
                <div
                  key={record.id}
                  className={`flex items-start gap-3 px-4 py-3 ${idx < wikiPushHistory.length - 1 ? 'border-b border-border/50' : ''}`}
                >
                  {record.status === 'success'
                    ? <CheckCircle2 className="w-4 h-4 text-green-500 flex-shrink-0 mt-0.5" />
                    : <XCircle className="w-4 h-4 text-destructive flex-shrink-0 mt-0.5" />}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-4 flex-wrap">
                      <span className="font-mono text-sm text-foreground truncate" title={record.report_title}>
                        {record.report_title}
                      </span>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className={`text-[10px] font-mono px-1.5 py-0.5 border ${record.pushed_by === 'hermes' ? 'border-primary/40 text-primary bg-primary/5' : 'border-border text-muted-foreground'}`}>
                          {record.pushed_by === 'hermes' ? 'Hermes' : '手动'}
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {new Date(record.pushed_at).toLocaleString('zh-CN')}
                        </span>
                      </div>
                    </div>
                    {record.error_message && (
                      <div className="text-[11px] text-destructive mt-1 font-mono">
                        {record.error_message}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Load more */}
            {wikiPushHistory.length < wikiHistoryTotal && (
              <div className="flex justify-center pt-1">
                <button
                  onClick={() => fetchWikiHistory({ offset: wikiHistoryOffset + WIKI_PAGE_SIZE, append: true })}
                  disabled={wikiHistoryLoading}
                  className="flex items-center gap-1.5 px-4 py-2 border border-border text-muted-foreground hover:border-primary hover:text-primary font-mono text-xs uppercase transition-colors disabled:opacity-50"
                >
                  {wikiHistoryLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                  加载更多（还有 {wikiHistoryTotal - wikiPushHistory.length} 条）
                </button>
              </div>
            )}
          </>
        )}
        <p className="text-xs text-muted-foreground">跨报告推送记录，包含手动推送和 Hermes 自动推送。</p>
      </section>

      {/* ── LLM 模型配置 ─────────────────────────────── */}
      <section className="border border-border bg-card p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
            <Brain className="w-4 h-4 text-primary" /> LLM 模型配置
          </h2>
          {!isAddingModel && !editingModel && (
            <button
              onClick={() => setIsAddingModel(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 border border-primary text-primary hover:bg-primary/10 font-mono text-xs font-bold uppercase transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> 添加模型
            </button>
          )}
        </div>

        {/* Add form */}
        {isAddingModel && (
          <ModelEditor
            initial={blankModel()}
            onSave={handleAddModel}
            onCancel={() => setIsAddingModel(false)}
          />
        )}

        {/* Model list */}
        {llmModels.length === 0 && !isAddingModel ? (
          <div className="border border-dashed border-border py-10 text-center font-mono text-sm text-muted-foreground">
            尚未配置任何 LLM 模型 — 深度研究功能需要至少一个模型
          </div>
        ) : (
          <div className="space-y-3">
            {llmModels.map(m => (
              editingModel?.id === m.id ? (
                <ModelEditor
                  key={m.id}
                  initial={editingModel}
                  onSave={handleEditModel}
                  onCancel={() => setEditingModel(null)}
                />
              ) : (
                <ModelCard
                  key={m.id}
                  model={m}
                  onEdit={() => { setEditingModel(m); setIsAddingModel(false); }}
                  onDelete={() => handleDeleteModel(m.id)}
                />
              )
            ))}
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          可配置多个模型并按任务绑定。绑定"默认"的模型承接所有未特定绑定的任务；为 MD&A、行业分析等单独绑定可使用不同模型。
        </p>
      </section>

      {/* ── 分析师偏好 ───────────────────────────────── */}
      <section className="border border-border bg-card p-6 space-y-5">
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
            <UserCircle className="w-4 h-4 text-primary" /> 分析师偏好
          </h2>
          {prefDirty && (
            <button
              onClick={handleSavePreferences}
              disabled={updateProfileMutation.isPending}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-primary text-primary-foreground font-mono font-bold text-xs uppercase hover:bg-primary/90 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {updateProfileMutation.isPending ? '保存中...' : '保存偏好'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-5 max-w-lg">
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">风险偏好</label>
            <div className="flex flex-col gap-1.5">
              {RISK_OPTIONS.map(o => (
                <button
                  key={o.value}
                  onClick={() => { setRiskPref(o.value); setPrefDirty(true); }}
                  className={`px-3 py-1.5 text-left font-mono text-xs border transition-colors ${riskPref === o.value ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/40'}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">持仓周期</label>
            <div className="flex flex-col gap-1.5">
              {PERIOD_OPTIONS.map(o => (
                <button
                  key={o.value}
                  onClick={() => { setHoldingPeriod(o.value); setPrefDirty(true); }}
                  className={`px-3 py-1.5 text-left font-mono text-xs border transition-colors ${holdingPeriod === o.value ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/40'}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="max-w-lg">
          <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">投资纲领 / Bio</label>
          <textarea
            ref={bioRef}
            value={bio}
            onChange={e => { setBio(e.target.value); setPrefDirty(true); }}
            className="w-full bg-background border border-border px-3 py-2 font-sans text-sm focus:outline-none focus:border-primary resize-none"
            placeholder="描述你的投资风格、行业偏好、关注点等，AI 研究时会参考此信息..."
          />
        </div>
        <p className="text-xs text-muted-foreground">AI 在生成研究报告时会参考这些偏好，调整分析侧重点。</p>
      </section>

      {/* ── 数据源配置 ────────────────────────────────── */}
      <section className="border border-border bg-card p-6 space-y-4">
        <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
          <Server className="w-4 h-4 text-primary" /> A 股数据源
        </h2>
        <div className="max-w-lg space-y-4">
          {/* Provider selector */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">数据来源</label>
            <select
              value={dataSource.type}
              onChange={e => setDataSource(d => ({ ...d, type: e.target.value as DataSourceType, }))}
              className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
            >
              <option value="none">不使用外部数据源（仅本地种子数据）</option>
              <option value="akshare">AKShare（免费，无需 Token）</option>
              <option value="baostock">BaoStock（免费，无需 Token）</option>
              <option value="custom_api">自定义 HTTP API</option>
              <option value="hermes">通过 Hermes Agent 拉取</option>
            </select>
          </div>

          {/* AKShare info */}
          {dataSource.type === 'akshare' && (
            <p className="text-xs text-muted-foreground bg-muted/40 border border-border px-3 py-2">
              AKShare 为免费开源库，无需配置 Token。服务端将在后台通过 Python 调用 AKShare 接口拉取数据，首次调用可能需要 10–30 秒。
            </p>
          )}

          {/* BaoStock info */}
          {dataSource.type === 'baostock' && (
            <p className="text-xs text-muted-foreground bg-muted/40 border border-border px-3 py-2">
              BaoStock 为免费数据平台，无需配置 Token。服务端将通过 Python 调用 BaoStock API 拉取数据，支持历史财务与行情数据。
              官网：<a href="http://baostock.com" target="_blank" rel="noreferrer" className="text-primary underline">baostock.com</a>
            </p>
          )}

          {/* Custom API */}
          {dataSource.type === 'custom_api' && (
            <div className="space-y-3">
              <div>
                <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">Endpoint URL</label>
                <input
                  type="text"
                  value={dataSource.custom_endpoint}
                  onChange={e => setDataSource(d => ({ ...d, custom_endpoint: e.target.value }))}
                  className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
                  placeholder="https://your-api.com/stocks/{code}/metrics"
                />
                <p className="text-[10px] text-muted-foreground mt-1">URL 中的 <code className="font-mono bg-muted px-1">{'{code}'}</code> 会被替换为 6 位股票代码。</p>
              </div>
              <div className="flex gap-3">
                <div className="flex-1">
                  <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">请求方式</label>
                  <select
                    value={dataSource.custom_method}
                    onChange={e => setDataSource(d => ({ ...d, custom_method: e.target.value as 'GET' | 'POST' }))}
                    className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
                  >
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                  </select>
                </div>
                <div className="flex-1">
                  <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">数据路径（可选）</label>
                  <input
                    type="text"
                    value={dataSource.custom_metrics_path}
                    onChange={e => setDataSource(d => ({ ...d, custom_metrics_path: e.target.value }))}
                    className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
                    placeholder="data.metrics"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">Bearer Token（可选）</label>
                <input
                  type={dsTokenEditing ? 'text' : 'password'}
                  value={dataSource.custom_token}
                  onChange={e => setDataSource(d => ({ ...d, custom_token: e.target.value }))}
                  onFocus={() => setDsTokenEditing(true)}
                  className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
                  placeholder="Authorization Bearer Token"
                />
              </div>
            </div>
          )}

          {/* Hermes info */}
          {dataSource.type === 'hermes' && (
            <p className="text-xs text-muted-foreground bg-muted/40 border border-border px-3 py-2">
              使用上方配置的 Hermes Agent 拉取股票数据。Hermes 将以 JSON 格式返回财务指标，数据质量取决于 Hermes 的知识库。需先确保 Hermes 配置已启用。
            </p>
          )}

          <button
            onClick={handleSaveSystem}
            disabled={updateMutation.isPending}
            className="px-4 py-2 bg-primary text-primary-foreground font-mono font-bold text-sm uppercase hover:bg-primary/90 disabled:opacity-50"
          >
            {updateMutation.isPending ? 'SAVING...' : 'SAVE CONFIGURATION'}
          </button>
        </div>
      </section>

      {/* ── MCP 端点 ──────────────────────────────────── */}
      <section className="border border-border bg-card p-6 space-y-4">
        <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
          <Plug className="w-4 h-4 text-primary" /> MCP 股票数据服务
        </h2>
        <p className="text-xs text-muted-foreground">
          PIRS 内置 MCP（Model Context Protocol）服务端，支持 Hermes、Claude Desktop 等 MCP 客户端直接调用 A 股数据工具。
        </p>
        <div className="space-y-3 max-w-xl">
          {/* Endpoint */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">MCP Endpoint</label>
            <div className="flex items-center gap-2">
              <code className="flex-1 bg-muted/50 border border-border px-3 py-2 font-mono text-xs text-foreground select-all">
                {window.location.origin}/api/mcp
              </code>
              <button
                onClick={() => { navigator.clipboard.writeText(`${window.location.origin}/api/mcp`); }}
                className="p-2 border border-border text-muted-foreground hover:text-primary hover:border-primary transition-colors"
                title="复制端点地址"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[10px] text-muted-foreground mt-1">协议：Streamable HTTP（POST）· 无状态模式</p>
          </div>

          {/* Auth */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">认证方式</label>
            <code className="block bg-muted/50 border border-border px-3 py-2 font-mono text-xs text-foreground">
              Authorization: Bearer &lt;API-Key&gt;
            </code>
            <p className="text-[10px] text-muted-foreground mt-1">在下方「Hermes Agent API Keys」中生成密钥。</p>
          </div>

          {/* Available tools */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">可用工具（6 个）</label>
            <div className="border border-border divide-y divide-border text-xs font-mono">
              {[
                ['search_stocks',     '按代码/名称搜索 A 股（本地 DB）'],
                ['get_local_metrics', '读取本地 DB 中的股票指标（快，可能非实时）'],
                ['get_stock_data',    '拉取实时指标，source=auto|akshare|baostock'],
                ['fetch_akshare',     'AKShare 免费数据（Python venv）'],
                ['fetch_baostock',    'BaoStock 免费数据（Python venv）'],
              ].map(([name, desc]) => (
                <div key={name} className="flex items-start gap-3 px-3 py-2 hover:bg-muted/20">
                  <span className="text-primary shrink-0 w-36">{name}</span>
                  <span className="text-muted-foreground">{desc}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Network requirement note */}
          <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300 space-y-1">
            <p><span className="font-bold">⚠ 网络要求（实时数据）：</span>AKShare / BaoStock 需要访问中国金融 API（东方财富、新浪财经），Replit 开发沙箱可能无法连通，请部署到国内 / 香港服务器后使用。</p>
            <p>建议 <strong>Publish → Autoscale</strong> 部署后使用，或自托管到国内 / 香港服务器。</p>
            <p><strong>search_stocks 和 get_local_metrics 始终可用</strong>，不依赖外网。</p>
          </div>

          {/* Claude Desktop config snippet */}
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">Claude Desktop 配置示例</label>
            <pre className="bg-muted/50 border border-border px-3 py-2 font-mono text-[10px] text-foreground overflow-x-auto whitespace-pre">
{`{
  "mcpServers": {
    "pirs-stock": {
      "type": "http",
      "url": "${window.location.origin}/api/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR-API-KEY>"
      }
    }
  }
}`}
            </pre>
          </div>
        </div>
      </section>

      {/* ── MCP 股票数据服务 ───────────────────────────── */}
      <section className="border border-border bg-card p-6 space-y-4">
        <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
          <Plug className="w-4 h-4 text-primary" /> MCP 股票数据服务
        </h2>
        <p className="text-xs text-muted-foreground">
          PIRS 内置 MCP（Model Context Protocol）服务端，支持 Hermes、Claude Desktop 等客户端直接调用 A 股数据工具（AKShare / BaoStock）。
        </p>
        <div className="space-y-3 max-w-xl">
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">MCP Endpoint</label>
            <div className="flex items-center gap-2">
              <code className="flex-1 bg-muted/50 border border-border px-3 py-2 font-mono text-xs select-all">
                {window.location.origin}/api/mcp
              </code>
              <button
                onClick={() => navigator.clipboard.writeText(`${window.location.origin}/api/mcp`)}
                className="p-2 border border-border text-muted-foreground hover:text-primary hover:border-primary transition-colors"
                title="复制地址"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[10px] text-muted-foreground mt-1">协议：Streamable HTTP · POST · 无状态 · 需 Bearer API-Key 认证</p>
          </div>
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">认证</label>
            <code className="block bg-muted/50 border border-border px-3 py-2 font-mono text-xs">
              Authorization: Bearer &lt;API-Key&gt;
            </code>
            <p className="text-[10px] text-muted-foreground mt-1">使用下方「Hermes Agent API Keys」中生成的密钥。</p>
          </div>
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">可用工具（6 个）</label>
            <div className="border border-border divide-y divide-border text-xs font-mono">
              {([
                ['search_stocks',     '按代码/名称搜索 A 股（本地 DB）'],
                ['get_local_metrics', '读取本地 DB 股票指标（快，可能非实时）'],
                ['get_stock_data',    '拉取实时指标，source=auto|akshare|baostock'],
                ['fetch_akshare',     'AKShare 免费数据'],
                ['fetch_baostock',    'BaoStock 免费数据'],
              ] as [string, string][]).map(([name, desc]) => (
                <div key={name} className="flex items-start gap-3 px-3 py-1.5 hover:bg-muted/20">
                  <span className="text-primary shrink-0 w-36">{name}</span>
                  <span className="text-muted-foreground">{desc}</span>
                </div>
              ))}
            </div>
          </div>
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">Claude Desktop 配置示例</label>
            <pre className="bg-muted/50 border border-border px-3 py-2 font-mono text-[10px] overflow-x-auto whitespace-pre">{`{
  "mcpServers": {
    "pirs-stock": {
      "type": "http",
      "url": "${window.location.origin}/api/mcp",
      "headers": { "Authorization": "Bearer <YOUR-API-KEY>" }
    }
  }
}`}</pre>
          </div>
        </div>
      </section>

      {/* ── Agent API Keys ────────────────────────────── */}
      <section className="border border-border bg-card p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
            <Key className="w-4 h-4 text-primary" /> Hermes Agent API Keys
          </h2>
          <button
            onClick={handleGenerateKey}
            disabled={generateMutation.isPending}
            className="flex items-center gap-1.5 px-3 py-1.5 border border-primary text-primary hover:bg-primary/10 font-mono text-xs font-bold uppercase disabled:opacity-50 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            {generateMutation.isPending ? 'GENERATING...' : 'GENERATE NEW KEY'}
          </button>
        </div>

        {apiKeys.length === 0 ? (
          <div className="border border-dashed border-border py-8 text-center font-mono text-sm text-muted-foreground">
            NO ACTIVE KEYS — 点击右上角生成
          </div>
        ) : (
          <div className="space-y-3">
            {apiKeys.map(key => (
              <div key={key.key_prefix} className="border border-border bg-background p-4 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <Key className="w-3.5 h-3.5 text-primary shrink-0" />
                    <span className="font-mono text-xs text-muted-foreground">
                      {key.label || key.key_prefix}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground/50">
                      {new Date(key.created_at).toLocaleString('zh-CN')}
                    </span>
                  </div>
                  <button
                    onClick={() => handleRevokeKey(key.key_prefix)}
                    disabled={revoking === key.key_prefix}
                    className="p-1.5 text-muted-foreground hover:text-destructive transition-colors disabled:opacity-40"
                    title="吊销"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 bg-muted/20 border border-border px-3 py-2 font-mono text-sm text-foreground tracking-wider break-all select-all">
                    {key.key_value}
                  </code>
                  <button
                    onClick={() => handleCopy(key.key_value, key.key_prefix)}
                    className="shrink-0 flex items-center gap-1.5 px-3 py-2 border border-border font-mono text-xs uppercase hover:border-primary hover:text-primary transition-colors"
                  >
                    {copiedKey === key.key_prefix
                      ? <><Check className="w-3.5 h-3.5 text-green-500" /><span className="text-green-500">COPIED</span></>
                      : <><Copy className="w-3.5 h-3.5" /><span>COPY</span></>}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Hermes Agent 使用此 Key 与 PIRS 交互。Key 始终可复制，吊销后立即失效。
        </p>
      </section>

      {/* ── 通知偏好 ─────────────────────────────────── */}
      <section className="border border-border bg-card p-6 space-y-4">
        <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
          <Bell className="w-4 h-4 text-primary" /> 通知偏好
        </h2>
        <div className="max-w-lg space-y-4">
          {/* Browser push toggle */}
          <div className="flex items-start gap-4">
            <div className="flex-1 min-w-0">
              <div className="font-mono text-sm font-semibold text-foreground flex items-center gap-2">
                {browserPushEnabled
                  ? <Bell className="w-4 h-4 text-primary shrink-0" />
                  : <BellOff className="w-4 h-4 text-muted-foreground shrink-0" />
                }
                浏览器推送通知
              </div>
              <div className="font-mono text-[11px] text-muted-foreground mt-0.5">
                研究完成时通过系统通知告知（即使 PIRS 页面在后台）
              </div>
              {(() => {
                if (typeof Notification === 'undefined') return null;
                if (Notification.permission === 'denied') {
                  return (
                    <div className="mt-2 flex items-start gap-2 text-amber-500 font-mono text-[11px]">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        浏览器已拒绝通知权限，PIRS 内的开关不影响此限制。
                        请在浏览器地址栏左侧的网站设置中手动重新授权，然后刷新页面。
                      </span>
                    </div>
                  );
                }
                if (Notification.permission === 'default' && browserPushEnabled) {
                  return (
                    <div className="mt-2 font-mono text-[11px] text-muted-foreground">
                      首次使用时浏览器会弹出授权提示。
                    </div>
                  );
                }
                return null;
              })()}
            </div>
            <button
              onClick={() => setBrowserPushEnabled(!browserPushEnabled)}
              className={`shrink-0 relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
                browserPushEnabled ? 'bg-primary' : 'bg-muted-foreground/30'
              }`}
              role="switch"
              aria-checked={browserPushEnabled}
            >
              <span
                className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                  browserPushEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="border-t border-border/50" />

          {/* Sound toggle */}
          <div className="flex items-start gap-4">
            <div className="flex-1 min-w-0">
              <div className="font-mono text-sm font-semibold text-foreground flex items-center gap-2">
                {soundEnabled
                  ? <Volume2 className="w-4 h-4 text-primary shrink-0" />
                  : <VolumeX className="w-4 h-4 text-muted-foreground shrink-0" />
                }
                声音提醒
              </div>
              <div className="font-mono text-[11px] text-muted-foreground mt-0.5">
                研究完成时播放提示音
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {soundEnabled && (
                <button
                  onClick={() => playNotificationSound()}
                  className="px-2 py-1 border border-border text-muted-foreground hover:border-primary hover:text-primary font-mono text-[10px] uppercase transition-colors"
                  title="预览提示音"
                >
                  试听
                </button>
              )}
              <button
                onClick={() => setSoundEnabled(!soundEnabled)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
                  soundEnabled ? 'bg-primary' : 'bg-muted-foreground/30'
                }`}
                role="switch"
                aria-checked={soundEnabled}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    soundEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ── 自动化调度 ────────────────────────────────── */}
      <section className="border border-border bg-card p-6 space-y-4">
        <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
          <Clock className="w-4 h-4 text-primary" /> 自动化调度
        </h2>
        <div className="max-w-lg space-y-5">
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">关注池刷新 (Cron)</label>
            <input
              type="text"
              value={cronWatchlist}
              onChange={e => setCronWatchlist(e.target.value)}
              className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
              placeholder="0 8 * * *"
            />
          </div>
          <div>
            <label className="text-[10px] font-mono text-muted-foreground uppercase block mb-1">自动初筛 (Cron)</label>
            <input
              type="text"
              value={cronScreening}
              onChange={e => setCronScreening(e.target.value)}
              className="w-full bg-background border border-border px-3 py-2 font-mono text-sm focus:outline-none focus:border-primary"
              placeholder="0 8 * * 1"
            />
          </div>
          <button
            onClick={handleSaveSystem}
            disabled={updateMutation.isPending}
            className="px-4 py-2 bg-primary text-primary-foreground font-mono font-bold text-sm uppercase hover:bg-primary/90 disabled:opacity-50"
          >
            UPDATE SCHEDULES
          </button>
        </div>
      </section>
    </div>
  );
}
