import { useState } from 'react';
import { 
  useGetFrameworks, 
  useCreateFramework, 
  useUpdateFramework, 
  useDeleteFramework,
  Framework,
  FrameworkType,
  FrameworkEnvironment,
  FrameworkInputEnvironment
} from '@workspace/api-client-react';
import { Network, Plus, Trash2, Edit2, Check, X, Lock } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

export default function Frameworks() {
  const { data: frameworks, isLoading, refetch } = useGetFrameworks();
  const createMutation = useCreateFramework();
  const updateMutation = useUpdateFramework();
  const deleteMutation = useDeleteFramework();
  const { toast } = useToast();

  const [activeId, setActiveId] = useState<string | 'new' | null>(null);
  const [editingFramework, setEditingFramework] = useState<Partial<Framework> | null>(null);

  const activeData = activeId === 'new' 
    ? editingFramework 
    : (activeId && editingFramework?.id === activeId ? editingFramework : frameworks?.find(f => f.id === activeId));

  const handleCreateNew = () => {
    setActiveId('new');
    setEditingFramework({
      name: 'New Custom Framework',
      type: 'custom',
      description: '',
      is_builtin: false,
      hard_filters: [],
      dimensions: [],
      system_prompt: 'You are an expert analyst using this custom framework...',
      environment: 'neutral'
    });
  };

  const handleEdit = (framework: Framework) => {
    setActiveId(framework.id);
    setEditingFramework({ ...framework });
  };

  const handleSave = async () => {
    if (!editingFramework || !editingFramework.name) return;
    
    try {
      if (activeId === 'new') {
        const payload = {
          name: editingFramework.name,
          type: (editingFramework.type as any) || 'custom',
          description: editingFramework.description,
          hard_filters: editingFramework.hard_filters || [],
          dimensions: editingFramework.dimensions || [],
          system_prompt: editingFramework.system_prompt || '',
          environment: (editingFramework.environment as FrameworkInputEnvironment) || 'neutral'
        };
        const created = await createMutation.mutateAsync({ data: payload });
        setActiveId(created.id);
        setEditingFramework(null);
        toast({ title: 'Framework created' });
      } else {
        const payload = {
          name: editingFramework.name,
          description: editingFramework.description,
          hard_filters: editingFramework.hard_filters,
          dimensions: editingFramework.dimensions,
          system_prompt: editingFramework.system_prompt,
          environment: editingFramework.environment
        };
        await updateMutation.mutateAsync({ id: activeId!, data: payload });
        setEditingFramework(null);
        toast({ title: 'Framework updated' });
      }
      refetch();
    } catch (e) {
      toast({ title: 'Error saving framework', variant: 'destructive' });
    }
  };

  const handleDelete = async (id: string) => {
    if (confirm('Delete this custom framework?')) {
      await deleteMutation.mutateAsync({ id });
      if (activeId === id) setActiveId(null);
      refetch();
      toast({ title: 'Framework deleted' });
    }
  };

  const isEditing = activeId === 'new' || (activeId && editingFramework?.id === activeId);

  return (
    <div className="flex h-[calc(100vh-3rem)] max-w-[1600px] mx-auto overflow-hidden gap-6">
      <div className="w-[300px] flex flex-col shrink-0 border-r border-border pr-6 pb-6 overflow-y-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold font-mono tracking-tight uppercase">Frameworks</h1>
            <p className="text-muted-foreground mt-1 text-sm">Logic & Scoring Definitions</p>
          </div>
        </div>

        <button 
          onClick={handleCreateNew}
          className="mb-4 w-full flex items-center justify-center gap-2 py-2 border border-primary text-primary font-mono font-bold uppercase hover:bg-primary/10 transition-colors"
        >
          <Plus className="w-4 h-4" /> NEW FRAMEWORK
        </button>

        {isLoading ? (
          <div className="text-center font-mono text-muted-foreground animate-pulse py-8">LOADING...</div>
        ) : (
          <div className="space-y-2">
            {frameworks?.map(f => (
              <div 
                key={f.id}
                className={`flex flex-col p-3 border transition-colors cursor-pointer group ${activeId === f.id ? 'border-primary bg-primary/5' : 'border-border bg-card hover:border-primary/50'}`}
                onClick={() => !isEditing && setActiveId(f.id)}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {f.is_builtin ? <Lock className="w-3 h-3 text-muted-foreground" /> : <Network className="w-3 h-3 text-primary" />}
                    <span className="font-mono font-bold text-sm text-foreground">{f.name}</span>
                  </div>
                  {!f.is_builtin && activeId !== f.id && !isEditing && (
                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button onClick={(e) => { e.stopPropagation(); handleEdit(f); }} className="p-1 hover:text-primary"><Edit2 className="w-3 h-3" /></button>
                      <button onClick={(e) => { e.stopPropagation(); handleDelete(f.id); }} className="p-1 hover:text-destructive"><Trash2 className="w-3 h-3" /></button>
                    </div>
                  )}
                </div>
                <div className="text-[10px] text-muted-foreground uppercase font-mono mt-2">
                  {f.type} · {f.dimensions.length} DIMENSIONS
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 flex flex-col min-w-0 bg-card border border-border overflow-hidden relative">
        {!activeData ? (
          <div className="flex-1 flex items-center justify-center font-mono text-muted-foreground/50 text-center p-6">
            SELECT A FRAMEWORK TO VIEW ITS LOGIC AND PROMPTS,<br/>OR CREATE A NEW ONE
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto flex flex-col">
            <div className="p-6 border-b border-border bg-muted/20 flex justify-between items-start">
              {isEditing ? (
                <div className="w-full space-y-4">
                  <input 
                    value={activeData.name} 
                    onChange={e => setEditingFramework({...editingFramework, name: e.target.value})}
                    className="w-full bg-background border-b border-border text-2xl font-mono font-bold text-foreground focus:outline-none focus:border-primary px-0 py-2"
                  />
                  <input 
                    value={activeData.description || ''} 
                    onChange={e => setEditingFramework({...editingFramework, description: e.target.value})}
                    placeholder="Description..."
                    className="w-full bg-transparent border-none text-muted-foreground text-sm font-sans focus:outline-none"
                  />
                </div>
              ) : (
                <div>
                  <div className="flex items-center gap-3">
                    <h2 className="text-2xl font-mono font-bold text-foreground">{activeData.name}</h2>
                    {activeData.is_builtin && <span className="px-2 py-0.5 border border-border text-[10px] uppercase font-mono bg-muted text-muted-foreground">Built-in</span>}
                  </div>
                  <p className="text-muted-foreground mt-2">{activeData.description}</p>
                </div>
              )}

              {isEditing && (
                <div className="flex gap-2 shrink-0 ml-6">
                  <button onClick={() => { setActiveId(null); setEditingFramework(null); }} className="px-3 py-1.5 border border-border text-muted-foreground hover:bg-muted font-mono text-sm">CANCEL</button>
                  <button onClick={handleSave} className="px-3 py-1.5 bg-primary text-primary-foreground font-mono font-bold text-sm hover:bg-primary/90">SAVE CHANGES</button>
                </div>
              )}
            </div>

            <div className="p-6 space-y-8">
              {/* Properties */}
              <div className="grid grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-xs font-mono text-muted-foreground uppercase">Environment Bias</label>
                  {isEditing ? (
                    <select 
                      value={activeData.environment}
                      onChange={e => setEditingFramework({...editingFramework, environment: e.target.value as any})}
                      className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary transition-colors appearance-none uppercase"
                    >
                      <option value="tight">Tight</option>
                      <option value="neutral">Neutral</option>
                      <option value="loose">Loose</option>
                    </select>
                  ) : (
                    <div className="p-2 border border-border bg-background font-mono text-sm uppercase">
                      {activeData.environment}
                    </div>
                  )}
                </div>
              </div>

              {/* Dimensions */}
              <div className="space-y-4">
                <h3 className="font-mono font-bold text-sm uppercase border-b border-border pb-2">Analysis Dimensions</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {activeData.dimensions?.map((dim, i) => (
                    <div key={i} className="border border-border p-4 bg-background">
                      <div className="flex justify-between items-center mb-2">
                        <span className="font-mono font-bold text-primary">{dim.name}</span>
                        <span className="text-xs font-mono bg-muted px-2 py-0.5">{dim.weight * 100}% WEIGHT</span>
                      </div>
                      <p className="text-xs text-muted-foreground mb-3">{dim.description}</p>
                      <div className="flex flex-wrap gap-1">
                        {dim.metrics.map(m => (
                          <span key={m} className="text-[10px] font-mono border border-border px-1.5 py-0.5 text-foreground/80">{m}</span>
                        ))}
                      </div>
                    </div>
                  ))}
                  {isEditing && (
                    <button className="border border-dashed border-border p-4 flex items-center justify-center text-muted-foreground hover:text-primary hover:border-primary transition-colors font-mono text-xs uppercase gap-2 h-full min-h-[120px]">
                      <Plus className="w-4 h-4" /> ADD DIMENSION
                    </button>
                  )}
                </div>
              </div>

              {/* System Prompt */}
              <div className="space-y-4">
                <h3 className="font-mono font-bold text-sm uppercase border-b border-border pb-2">Agent System Prompt</h3>
                {isEditing ? (
                  <textarea 
                    value={activeData.system_prompt}
                    onChange={e => setEditingFramework({...editingFramework, system_prompt: e.target.value})}
                    className="w-full h-64 bg-background border border-border p-4 font-mono text-sm text-foreground focus:outline-none focus:border-primary transition-colors resize-none leading-relaxed"
                  />
                ) : (
                  <div className="bg-background border border-border p-4 font-mono text-sm text-foreground/80 whitespace-pre-wrap leading-relaxed">
                    {activeData.system_prompt}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
