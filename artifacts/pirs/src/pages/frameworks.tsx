import { useState, useCallback, useRef } from 'react';
import { useAutoResize } from '@/hooks/useAutoResize';
import {
  useGetFrameworks,
  useCreateFramework,
  useUpdateFramework,
  useDeleteFramework,
  type Framework,
  type FrameworkInputEnvironment,
} from '@workspace/api-client-react';
import {
  Lock, Network, Plus, Trash2, Edit2, Save, X,
  ChevronDown, ChevronUp, GripVertical, AlertTriangle, Settings2, ToggleLeft, ToggleRight
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

// ─── types ────────────────────────────────────────────────────────────────────

type Dimension = {
  name: string;
  weight: number;     // 0-100 integer
  description?: string;
  metrics: string[];
};

type HardFilter = {
  metric: string;
  operator: '>' | '<' | '>=' | '<=' | '=' | '!=';
  value: number;
  label?: string;
};

type EditState = {
  id: string | 'new';
  name: string;
  type: string;
  description: string;
  environment: string;
  system_prompt: string;
  dimensions: Dimension[];
  hard_filters: HardFilter[];
};

// ─── constants ────────────────────────────────────────────────────────────────

const METRIC_OPTIONS = [
  { value: 'roe', label: 'ROE（净资产收益率）', unit: '%' },
  { value: 'pe_ttm', label: 'PE（TTM）', unit: 'x' },
  { value: 'pb', label: 'PB', unit: 'x' },
  { value: 'ps', label: 'PS', unit: 'x' },
  { value: 'gross_margin', label: '毛利率', unit: '%' },
  { value: 'net_margin', label: '净利率', unit: '%' },
  { value: 'revenue_yoy', label: '营收同比', unit: '%' },
  { value: 'profit_yoy', label: '净利同比', unit: '%' },
  { value: 'dividend_yield', label: '股息率', unit: '%' },
  { value: 'dividend_consecutive_years', label: '连续分红年数', unit: '年' },
  { value: 'debt_to_equity', label: '资产负债率', unit: 'x' },
  { value: 'market_cap', label: '市值', unit: '亿' },
  { value: 'operating_cashflow', label: '经营现金流', unit: '亿' },
];

const OPERATORS: { value: HardFilter['operator']; label: string }[] = [
  { value: '>', label: '>' },
  { value: '>=', label: '≥' },
  { value: '<', label: '<' },
  { value: '<=', label: '≤' },
  { value: '=', label: '=' },
  { value: '!=', label: '≠' },
];

const ENV_OPTIONS = [
  { value: 'tight', label: '收紧', desc: '阈值上调 20%，筛选更严格' },
  { value: 'neutral', label: '中性', desc: '使用原始阈值' },
  { value: 'loose', label: '放宽', desc: '阈值下调 20%，筛选更宽松' },
];

// ─── helpers ──────────────────────────────────────────────────────────────────

function toEditState(f: Framework): EditState {
  return {
    id: f.id,
    name: f.name,
    type: f.type || 'custom',
    description: f.description || '',
    environment: f.environment || 'neutral',
    system_prompt: f.system_prompt || '',
    dimensions: ((f.dimensions ?? []) as unknown as Dimension[]).map(d => ({
      name: d.name || '',
      weight: typeof d.weight === 'number' ? Math.round(d.weight > 1 ? d.weight : d.weight * 100) : 0,
      description: d.description || '',
      metrics: d.metrics || [],
    })),
    hard_filters: ((f.hard_filters ?? []) as unknown as HardFilter[]).map(hf => ({
      metric: hf.metric || 'roe',
      operator: hf.operator || '>',
      value: hf.value ?? 0,
      label: hf.label || '',
    })),
  };
}

function blankEdit(): EditState {
  return {
    id: 'new',
    name: '',
    type: 'custom',
    description: '',
    environment: 'neutral',
    system_prompt: '你是一个专业的股票分析师。请基于以下框架对股票进行全面深度分析，重点关注各维度的表现，给出有依据的结论。',
    dimensions: [
      { name: '盈利能力', weight: 40, description: '', metrics: ['roe', 'gross_margin'] },
      { name: '成长性', weight: 30, description: '', metrics: ['revenue_yoy', 'profit_yoy'] },
      { name: '估值水平', weight: 30, description: '', metrics: ['pe_ttm', 'pb'] },
    ],
    hard_filters: [],
  };
}

function weightSum(dims: Dimension[]) {
  return dims.reduce((s, d) => s + (d.weight || 0), 0);
}

// ─── sub-components ───────────────────────────────────────────────────────────

function WeightBar({ dimensions }: { dimensions: Dimension[] }) {
  const total = weightSum(dimensions);
  const colors = ['#d97706', '#0284c7', '#16a34a', '#9333ea', '#dc2626', '#0891b2', '#ca8a04'];
  return (
    <div className="h-2 flex w-full overflow-hidden rounded-none">
      {dimensions.map((d, i) => (
        <div
          key={i}
          style={{ width: `${total > 0 ? (d.weight / total) * 100 : 0}%`, background: colors[i % colors.length] }}
          title={`${d.name}: ${d.weight}%`}
        />
      ))}
    </div>
  );
}

function DimensionEditor({
  dim, index, total, isLast,
  onChange, onDelete, onMoveUp, onMoveDown,
  readonly
}: {
  dim: Dimension; index: number; total: number; isLast: boolean;
  onChange: (d: Dimension) => void;
  onDelete: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  readonly: boolean;
}) {
  const [metricInput, setMetricInput] = useState('');
  const colors = ['#d97706', '#0284c7', '#16a34a', '#9333ea', '#dc2626', '#0891b2', '#ca8a04'];
  const color = colors[index % colors.length];

  const addMetric = (m: string) => {
    if (m && !dim.metrics.includes(m)) {
      onChange({ ...dim, metrics: [...dim.metrics, m] });
    }
    setMetricInput('');
  };

  return (
    <div className="border border-border bg-background">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-border bg-muted/10">
        {!readonly && (
          <div className="flex flex-col gap-0.5 shrink-0">
            <button onClick={onMoveUp} disabled={index === 0} className="p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"><ChevronUp className="w-3 h-3" /></button>
            <button onClick={onMoveDown} disabled={isLast} className="p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"><ChevronDown className="w-3 h-3" /></button>
          </div>
        )}
        <div className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
        {readonly ? (
          <span className="font-mono font-bold text-sm flex-1">{dim.name}</span>
        ) : (
          <input
            value={dim.name}
            onChange={e => onChange({ ...dim, name: e.target.value })}
            className="flex-1 bg-transparent font-mono font-bold text-sm focus:outline-none text-foreground placeholder-muted-foreground border-b border-transparent focus:border-primary"
            placeholder="维度名称"
          />
        )}
        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-xs text-muted-foreground">权重</span>
          {readonly ? (
            <span className="font-mono text-sm font-bold text-foreground w-12 text-right">{dim.weight}%</span>
          ) : (
            <input
              type="number"
              min={1} max={100}
              value={dim.weight}
              onChange={e => onChange({ ...dim, weight: Math.max(0, Math.min(100, parseInt(e.target.value) || 0)) })}
              className="w-14 bg-background border border-border px-2 py-1 font-mono text-sm text-right focus:outline-none focus:border-primary"
            />
          )}
          {!readonly && (
            <span className="font-mono text-xs text-muted-foreground">%</span>
          )}
        </div>
        {!readonly && (
          <button onClick={onDelete} className="p-1 text-muted-foreground hover:text-destructive transition-colors shrink-0">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Weight slider */}
      {!readonly && (
        <div className="px-4 py-2 border-b border-border/50">
          <input
            type="range"
            min={1} max={100}
            value={dim.weight}
            onChange={e => onChange({ ...dim, weight: parseInt(e.target.value) })}
            className="w-full h-1.5 appearance-none bg-muted rounded-none cursor-pointer"
            style={{ accentColor: color }}
          />
        </div>
      )}

      {/* Body */}
      <div className="px-4 py-3 space-y-3">
        {!readonly && (
          <input
            value={dim.description || ''}
            onChange={e => onChange({ ...dim, description: e.target.value })}
            className="w-full bg-transparent text-xs text-muted-foreground focus:outline-none placeholder-muted-foreground/50 border-b border-transparent focus:border-border"
            placeholder="维度描述（选填）"
          />
        )}

        {/* Metrics */}
        <div>
          <div className="text-[10px] font-mono text-muted-foreground uppercase mb-2">关注指标</div>
          <div className="flex flex-wrap gap-1.5">
            {dim.metrics.map((m) => {
              const opt = METRIC_OPTIONS.find(o => o.value === m);
              return (
                <span key={m} className="flex items-center gap-1 text-[11px] font-mono border border-border px-2 py-0.5 bg-muted/20">
                  {opt?.label || m}
                  {!readonly && (
                    <button onClick={() => onChange({ ...dim, metrics: dim.metrics.filter(x => x !== m) })} className="text-muted-foreground hover:text-destructive ml-0.5">
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </span>
              );
            })}
            {!readonly && (
              <select
                value=""
                onChange={e => { if (e.target.value) addMetric(e.target.value); }}
                className="text-[11px] font-mono border border-dashed border-primary/50 px-2 py-0.5 bg-transparent text-primary focus:outline-none cursor-pointer"
              >
                <option value="">+ 添加指标</option>
                {METRIC_OPTIONS.filter(o => !dim.metrics.includes(o.value)).map(o => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function FilterEditor({
  filter, onChange, onDelete, readonly
}: {
  filter: HardFilter; onChange: (f: HardFilter) => void; onDelete: () => void; readonly: boolean;
}) {
  const metricOpt = METRIC_OPTIONS.find(o => o.value === filter.metric);
  if (readonly) {
    return (
      <div className="flex items-center gap-2 px-3 py-2 border border-border bg-background font-mono text-sm">
        <span className="text-muted-foreground text-xs">{metricOpt?.label || filter.metric}</span>
        <span className="text-primary font-bold">{filter.operator}</span>
        <span className="text-foreground">{filter.value}{metricOpt?.unit === '%' ? '%' : ''}</span>
        {filter.label && <span className="text-muted-foreground text-xs ml-2">// {filter.label}</span>}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 p-2 border border-border bg-background">
      <select
        value={filter.metric}
        onChange={e => onChange({ ...filter, metric: e.target.value })}
        className="flex-1 bg-background border border-border px-2 py-1.5 font-mono text-xs focus:outline-none focus:border-primary appearance-none"
      >
        {METRIC_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <select
        value={filter.operator}
        onChange={e => onChange({ ...filter, operator: e.target.value as HardFilter['operator'] })}
        className="w-14 bg-background border border-border px-2 py-1.5 font-mono text-xs text-center focus:outline-none focus:border-primary appearance-none"
      >
        {OPERATORS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <input
        type="number"
        step="0.01"
        value={filter.value}
        onChange={e => onChange({ ...filter, value: parseFloat(e.target.value) || 0 })}
        className="w-20 bg-background border border-border px-2 py-1.5 font-mono text-xs text-right focus:outline-none focus:border-primary"
      />
      <span className="text-xs text-muted-foreground font-mono w-4">{metricOpt?.unit}</span>
      <input
        value={filter.label || ''}
        onChange={e => onChange({ ...filter, label: e.target.value })}
        placeholder="备注"
        className="w-24 bg-background border border-border px-2 py-1.5 font-mono text-xs text-muted-foreground focus:outline-none focus:border-primary"
      />
      <button onClick={onDelete} className="p-1.5 text-muted-foreground hover:text-destructive transition-colors shrink-0">
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

// ─── main page ────────────────────────────────────────────────────────────────

export default function Frameworks() {
  const { data: frameworks, isLoading, refetch } = useGetFrameworks();
  const createMutation = useCreateFramework();
  const updateMutation = useUpdateFramework();
  const deleteMutation = useDeleteFramework();
  const { toast } = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [edit, setEdit] = useState<EditState | null>(null);
  const systemPromptRef = useRef<HTMLTextAreaElement>(null);
  useAutoResize(systemPromptRef, edit?.system_prompt ?? '', 600);
  const [activeTab, setActiveTab] = useState<'dimensions' | 'filters' | 'prompt'>('dimensions');
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);

  const selectedFramework = frameworks?.find(f => f.id === selectedId);
  const isEditing = edit !== null;
  const isNew = edit?.id === 'new';

  const startNew = () => {
    setEdit(blankEdit());
    setSelectedId(null);
    setActiveTab('dimensions');
  };

  const startEdit = (f: Framework) => {
    setEdit(toEditState(f));
    setSelectedId(f.id);
    setActiveTab('dimensions');
  };

  const cancelEdit = () => {
    setEdit(null);
    if (isNew) setSelectedId(null);
  };

  const sum = edit ? weightSum(edit.dimensions) : 0;
  const weightOk = sum === 100;

  const handleSave = async () => {
    if (!edit || !edit.name.trim()) {
      toast({ title: '框架名称不能为空', variant: 'destructive' });
      return;
    }
    if (edit.dimensions.length > 0 && !weightOk) {
      toast({ title: `权重总和必须为 100%，当前为 ${sum}%`, variant: 'destructive' });
      return;
    }

    const payload = {
      name: edit.name.trim(),
      type: edit.type,
      description: edit.description,
      environment: edit.environment as FrameworkInputEnvironment,
      system_prompt: edit.system_prompt,
      dimensions: edit.dimensions.map(d => ({ ...d, weight: d.weight / 100 })),
      hard_filters: edit.hard_filters,
    };

    try {
      if (isNew) {
        const created = await createMutation.mutateAsync({ data: payload });
        setSelectedId(created.id);
        setEdit(null);
        toast({ title: '框架已创建' });
      } else {
        await updateMutation.mutateAsync({ id: edit.id as string, data: payload });
        setEdit(null);
        toast({ title: '框架已保存' });
      }
      refetch();
    } catch {
      toast({ title: '保存失败', variant: 'destructive' });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteMutation.mutateAsync({ id });
      if (selectedId === id) { setSelectedId(null); setEdit(null); }
      setDeleteConfirm(null);
      refetch();
      toast({ title: '框架已删除' });
    } catch {
      toast({ title: '删除失败', variant: 'destructive' });
    }
  };

  // dimension helpers
  const updateDim = useCallback((i: number, d: Dimension) => {
    setEdit(e => e ? { ...e, dimensions: e.dimensions.map((x, j) => j === i ? d : x) } : e);
  }, []);
  const deleteDim = useCallback((i: number) => {
    setEdit(e => e ? { ...e, dimensions: e.dimensions.filter((_, j) => j !== i) } : e);
  }, []);
  const moveDim = useCallback((i: number, dir: -1 | 1) => {
    setEdit(e => {
      if (!e) return e;
      const arr = [...e.dimensions];
      const j = i + dir;
      if (j < 0 || j >= arr.length) return e;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      return { ...e, dimensions: arr };
    });
  }, []);
  const addDim = () => setEdit(e => e ? {
    ...e,
    dimensions: [...e.dimensions, { name: '', weight: 10, description: '', metrics: [] }]
  } : e);

  // filter helpers
  const updateFilter = (i: number, f: HardFilter) => {
    setEdit(e => e ? { ...e, hard_filters: e.hard_filters.map((x, j) => j === i ? f : x) } : e);
  };
  const deleteFilter = (i: number) => {
    setEdit(e => e ? { ...e, hard_filters: e.hard_filters.filter((_, j) => j !== i) } : e);
  };
  const addFilter = () => setEdit(e => e ? {
    ...e,
    hard_filters: [...e.hard_filters, { metric: 'roe', operator: '>', value: 0.12, label: '' }]
  } : e);

  // display data: editing takes precedence over selected
  const viewEdit = edit;
  const viewFramework = !isNew ? selectedFramework : null;
  const readonly = !isEditing;

  const handleToggleEnabled = async (f: typeof selectedFramework) => {
    if (!f) return;
    try {
      await updateMutation.mutateAsync({ id: f.id, is_enabled: !f.is_enabled });
      refetch();
      toast({ title: f.is_enabled ? '框架已禁用' : '框架已启用' });
    } catch {
      toast({ title: '操作失败', variant: 'destructive' });
    }
  };

  return (
    <div className="flex h-[calc(100vh-3.25rem)] max-w-[1600px] mx-auto overflow-hidden">

      {/* ── Sidebar ─────────────────────────────────── */}
      <div className="w-64 shrink-0 flex flex-col border-r border-border overflow-y-auto">
        <div className="px-4 py-5 border-b border-border">
          <h1 className="text-lg font-bold font-mono tracking-tight uppercase">投资框架</h1>
          <p className="text-muted-foreground text-xs mt-0.5">筛选逻辑与评分定义</p>
        </div>

        <div className="p-3">
          <button
            onClick={startNew}
            disabled={isEditing}
            className="w-full flex items-center justify-center gap-1.5 py-2 border border-primary text-primary font-mono font-bold text-xs uppercase hover:bg-primary/10 transition-colors disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" /> 新建框架
          </button>
        </div>

        <div className="flex-1 px-3 pb-4 space-y-1">
          {/* new unsaved entry */}
          {isNew && edit && (
            <div className="flex items-center gap-2 px-3 py-2.5 border border-primary bg-primary/5">
              <Network className="w-3 h-3 text-primary shrink-0" />
              <span className="font-mono text-sm text-primary flex-1 truncate">{edit.name || '（未命名）'}</span>
              <span className="text-[9px] font-mono text-primary border border-primary px-1">NEW</span>
            </div>
          )}

          {isLoading && <div className="font-mono text-xs text-muted-foreground animate-pulse py-4 text-center">LOADING...</div>}

          {frameworks?.map(f => {
            const isSelected = selectedId === f.id && !isNew;
            return (
              <div key={f.id} className="group relative">
                <button
                  className={`w-full text-left flex items-start gap-2 px-3 py-2.5 border transition-colors ${isSelected ? 'border-primary bg-primary/5' : 'border-transparent hover:border-border'} ${!f.is_enabled ? 'opacity-50' : ''}`}
                  onClick={() => { if (!isEditing) { setSelectedId(f.id); setEdit(null); setActiveTab('dimensions'); } }}
                  disabled={isEditing && !isSelected}
                >
                  {f.is_builtin
                    ? <Lock className="w-3 h-3 text-muted-foreground shrink-0 mt-0.5" />
                    : <Network className="w-3 h-3 text-primary shrink-0 mt-0.5" />
                  }
                  <div className="flex-1 min-w-0">
                    <div className="font-mono text-sm truncate text-foreground">{f.name}</div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-[10px] font-mono text-muted-foreground uppercase">{f.type}</span>
                      <span className="text-muted-foreground/40 text-[10px]">·</span>
                      <span className="text-[10px] font-mono text-muted-foreground">{f.dimensions.length} 维度</span>
                      {!f.is_enabled && <span className="text-[10px] font-mono text-muted-foreground/60 uppercase">已禁用</span>}
                    </div>
                  </div>
                </button>

                {/* hover actions — edit for all, delete only for non-builtins */}
                {!isEditing && (
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={() => startEdit(f)}
                      className="p-1.5 text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                      title="编辑"
                    >
                      <Edit2 className="w-3 h-3" />
                    </button>
                    {!f.is_builtin && (
                      <button
                        onClick={() => setDeleteConfirm(f.id)}
                        className="p-1.5 text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                        title="删除"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}

                {/* delete confirm */}
                {deleteConfirm === f.id && (
                  <div className="mx-1 mb-1 p-2 border border-destructive bg-destructive/10 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono text-destructive">确认删除？</span>
                    <div className="flex gap-1">
                      <button onClick={() => setDeleteConfirm(null)} className="text-[10px] font-mono px-2 py-0.5 border border-border hover:bg-muted">取消</button>
                      <button onClick={() => handleDelete(f.id)} className="text-[10px] font-mono px-2 py-0.5 bg-destructive text-white">删除</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Detail Panel ─────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {!edit && !selectedFramework ? (
          <div className="flex-1 flex items-center justify-center font-mono text-muted-foreground/40 text-sm flex-col gap-3">
            <Settings2 className="w-10 h-10 opacity-30" />
            <span>选择框架查看详情，或新建自定义框架</span>
          </div>
        ) : (
          <>
            {/* ── Header ── */}
            <div className="border-b border-border px-6 py-4 flex items-start justify-between gap-4 bg-card shrink-0">
              <div className="flex-1 min-w-0">
                {isEditing ? (
                  <div className="space-y-1.5">
                    <input
                      value={edit.name}
                      onChange={e => setEdit(s => s ? { ...s, name: e.target.value } : s)}
                      className="w-full bg-transparent border-b border-border text-xl font-mono font-bold focus:outline-none focus:border-primary pb-1"
                      placeholder="框架名称"
                      autoFocus
                    />
                    <input
                      value={edit.description}
                      onChange={e => setEdit(s => s ? { ...s, description: e.target.value } : s)}
                      className="w-full bg-transparent text-sm text-muted-foreground focus:outline-none focus:border-b focus:border-border"
                      placeholder="简要描述（选填）"
                    />
                  </div>
                ) : (
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-xl font-mono font-bold">{selectedFramework?.name}</h2>
                      {selectedFramework?.is_builtin && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 border border-border bg-muted text-muted-foreground uppercase">内置</span>
                      )}
                      {selectedFramework && !selectedFramework.is_enabled && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 border border-border bg-muted text-muted-foreground/60 uppercase">已禁用</span>
                      )}
                    </div>
                    {selectedFramework?.description && (
                      <p className="text-sm text-muted-foreground mt-0.5">{selectedFramework.description}</p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {isEditing ? (
                  <>
                    <button onClick={cancelEdit} className="px-3 py-1.5 border border-border text-muted-foreground hover:bg-muted font-mono text-xs uppercase">取消</button>
                    <button
                      onClick={handleSave}
                      disabled={createMutation.isPending || updateMutation.isPending}
                      className="flex items-center gap-1.5 px-4 py-1.5 bg-primary text-primary-foreground font-mono font-bold text-xs uppercase hover:bg-primary/90 disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {createMutation.isPending || updateMutation.isPending ? '保存中...' : '保存'}
                    </button>
                  </>
                ) : selectedFramework ? (
                  <div className="flex items-center gap-2">
                    {/* Enable / disable toggle */}
                    <button
                      onClick={() => handleToggleEnabled(selectedFramework)}
                      disabled={updateMutation.isPending}
                      className={`flex items-center gap-1.5 px-3 py-1.5 border font-mono text-xs uppercase transition-colors disabled:opacity-50 ${
                        selectedFramework.is_enabled
                          ? 'border-border text-muted-foreground hover:border-destructive hover:text-destructive'
                          : 'border-primary text-primary hover:bg-primary/10'
                      }`}
                      title={selectedFramework.is_enabled ? '点击禁用此框架' : '点击启用此框架'}
                    >
                      {selectedFramework.is_enabled
                        ? <><ToggleRight className="w-3.5 h-3.5" /> 已启用</>
                        : <><ToggleLeft className="w-3.5 h-3.5" /> 已禁用</>
                      }
                    </button>
                    <button onClick={() => startEdit(selectedFramework)} className="flex items-center gap-1.5 px-3 py-1.5 border border-border hover:border-primary hover:text-primary font-mono text-xs uppercase transition-colors">
                      <Edit2 className="w-3.5 h-3.5" /> 编辑
                    </button>
                  </div>
                ) : null}
              </div>
            </div>

            {/* ── Environment row ── */}
            <div className="border-b border-border px-6 py-3 flex items-center gap-6 shrink-0 bg-muted/5">
              <span className="text-xs font-mono text-muted-foreground uppercase">环境偏向</span>
              <div className="flex gap-2">
                {ENV_OPTIONS.map(opt => {
                  const current = isEditing ? edit.environment : selectedFramework?.environment;
                  const active = current === opt.value;
                  return (
                    <button
                      key={opt.value}
                      disabled={!isEditing}
                      onClick={() => setEdit(s => s ? { ...s, environment: opt.value } : s)}
                      className={`px-3 py-1 font-mono text-xs uppercase border transition-colors ${active ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground'} ${isEditing && !active ? 'hover:border-primary/50 cursor-pointer' : ''} disabled:cursor-default`}
                      title={opt.desc}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              {isEditing && (
                <span className="text-xs text-muted-foreground font-sans">
                  {ENV_OPTIONS.find(o => o.value === edit.environment)?.desc}
                </span>
              )}
            </div>

            {/* ── Tabs ── */}
            <div className="border-b border-border px-6 flex gap-0 shrink-0">
              {(['dimensions', 'filters', 'prompt'] as const).map(tab => {
                const labels = { dimensions: '分析维度', filters: '硬性门槛', prompt: 'Agent Prompt' };
                const counts = {
                  dimensions: isEditing ? edit.dimensions.length : selectedFramework?.dimensions.length ?? 0,
                  filters: isEditing ? edit.hard_filters.length : (selectedFramework?.hard_filters as unknown[])?.length ?? 0,
                  prompt: null,
                };
                return (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                    className={`px-4 py-3 font-mono text-xs uppercase border-b-2 transition-colors -mb-px flex items-center gap-1.5 ${activeTab === tab ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
                  >
                    {labels[tab]}
                    {counts[tab] != null && counts[tab]! > 0 && (
                      <span className={`text-[9px] px-1 py-0.5 rounded-none font-mono ${activeTab === tab ? 'bg-primary/20 text-primary' : 'bg-muted text-muted-foreground'}`}>
                        {counts[tab]}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* ── Tab content ── */}
            <div className="flex-1 overflow-y-auto p-6">

              {/* DIMENSIONS TAB */}
              {activeTab === 'dimensions' && (
                <div className="space-y-4 max-w-2xl">
                  {/* Weight summary */}
                  {(isEditing ? edit.dimensions.length : selectedFramework?.dimensions.length ?? 0) > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-mono text-muted-foreground uppercase">权重分布</span>
                        {isEditing && (
                          <span className={`text-xs font-mono font-bold ${weightOk ? 'text-green-500' : 'text-destructive'}`}>
                            {weightOk ? '✓ 100%' : `当前 ${sum}% — 需补足 ${100 - sum}%`}
                          </span>
                        )}
                      </div>
                      <WeightBar dimensions={isEditing ? edit.dimensions : (selectedFramework?.dimensions as unknown as Dimension[]) ?? []} />
                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                        {(isEditing ? edit.dimensions : (selectedFramework?.dimensions as unknown as Dimension[]) ?? []).map((d, i) => {
                          const colors = ['#d97706','#0284c7','#16a34a','#9333ea','#dc2626','#0891b2','#ca8a04'];
                          return (
                            <div key={i} className="flex items-center gap-1.5">
                              <div className="w-2 h-2 rounded-full" style={{ background: colors[i % colors.length] }} />
                              <span className="text-[11px] font-mono text-muted-foreground">{d.name}</span>
                              <span className="text-[11px] font-mono text-foreground font-bold">{d.weight > 1 ? d.weight : Math.round(d.weight * 100)}%</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Dimension cards */}
                  <div className="space-y-3">
                    {isEditing
                      ? edit.dimensions.map((d, i) => (
                        <DimensionEditor
                          key={i}
                          dim={d}
                          index={i}
                          total={edit.dimensions.length}
                          isLast={i === edit.dimensions.length - 1}
                          onChange={nd => updateDim(i, nd)}
                          onDelete={() => deleteDim(i)}
                          onMoveUp={() => moveDim(i, -1)}
                          onMoveDown={() => moveDim(i, 1)}
                          readonly={false}
                        />
                      ))
                      : (selectedFramework?.dimensions as unknown as Dimension[] ?? []).map((d, i) => (
                        <DimensionEditor
                          key={i}
                          dim={{ ...d, weight: d.weight > 1 ? d.weight : Math.round(d.weight * 100) }}
                          index={i}
                          total={selectedFramework!.dimensions.length}
                          isLast={i === selectedFramework!.dimensions.length - 1}
                          onChange={() => {}}
                          onDelete={() => {}}
                          onMoveUp={() => {}}
                          onMoveDown={() => {}}
                          readonly={true}
                        />
                      ))
                    }

                    {isEditing && (
                      <button
                        onClick={addDim}
                        className="w-full py-4 border border-dashed border-border hover:border-primary text-muted-foreground hover:text-primary transition-colors font-mono text-xs uppercase flex items-center justify-center gap-2"
                      >
                        <Plus className="w-3.5 h-3.5" /> 添加维度
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* FILTERS TAB */}
              {activeTab === 'filters' && (
                <div className="space-y-4 max-w-2xl">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm text-muted-foreground">
                        硬性门槛是初筛阶段的绝对条件：任一不满足即排除。与维度权重不同，门槛不参与评分。
                      </p>
                    </div>
                    {isEditing && (
                      <button
                        onClick={addFilter}
                        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 border border-primary text-primary hover:bg-primary/10 font-mono text-xs uppercase transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" /> 添加条件
                      </button>
                    )}
                  </div>

                  {/* column headers */}
                  {isEditing && (
                    <div className="grid font-mono text-[10px] text-muted-foreground uppercase px-2 gap-2" style={{ gridTemplateColumns: '1fr 3.5rem 5rem 1rem 6rem 2rem' }}>
                      <span>指标</span><span className="text-center">条件</span><span className="text-right">阈值</span><span></span><span>备注</span><span></span>
                    </div>
                  )}

                  <div className="space-y-2">
                    {isEditing
                      ? edit.hard_filters.map((f, i) => (
                        <FilterEditor key={i} filter={f} onChange={nf => updateFilter(i, nf)} onDelete={() => deleteFilter(i)} readonly={false} />
                      ))
                      : ((selectedFramework?.hard_filters as unknown as HardFilter[]) ?? []).map((f, i) => (
                        <FilterEditor key={i} filter={f} onChange={() => {}} onDelete={() => {}} readonly={true} />
                      ))
                    }

                    {(isEditing ? edit.hard_filters : (selectedFramework?.hard_filters as unknown as HardFilter[]) ?? []).length === 0 && (
                      <div className="py-8 text-center font-mono text-xs text-muted-foreground border border-dashed border-border">
                        {isEditing ? '暂无硬性门槛 — 点击上方添加' : '此框架无硬性门槛'}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* PROMPT TAB */}
              {activeTab === 'prompt' && (
                <div className="space-y-3 max-w-2xl">
                  <p className="text-xs text-muted-foreground">
                    此 Prompt 作为系统消息注入 Hermes 的深度研究流程，定义分析师人格与关注重点。
                  </p>
                  {isEditing ? (
                    <textarea
                      ref={systemPromptRef}
                      value={edit.system_prompt}
                      onChange={e => setEdit(s => s ? { ...s, system_prompt: e.target.value } : s)}
                      className="w-full bg-background border border-border p-4 font-mono text-sm text-foreground focus:outline-none focus:border-primary resize-none leading-relaxed"
                      placeholder="输入 Agent System Prompt..."
                    />
                  ) : (
                    <div className="bg-background border border-border p-4 font-mono text-sm text-foreground/80 whitespace-pre-wrap leading-relaxed min-h-[200px]">
                      {selectedFramework?.system_prompt || <span className="text-muted-foreground">（无 Prompt）</span>}
                    </div>
                  )}
                  {isEditing && (
                    <p className="text-xs text-muted-foreground">
                      字数：{edit.system_prompt.length}
                    </p>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
