import { useState, useEffect } from 'react';
import { useGetSettings, useUpdateSettings, useGenerateApiKey, useRevokeApiKey } from '@workspace/api-client-react';
import { Key, Server, Clock, Plus, Trash2, Copy, Check } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

type ApiKeyEntry = {
  key_prefix: string;
  key_value: string;
  created_at: string;
  label: string | null;
};

export default function SettingsPage() {
  const { data: settings, refetch } = useGetSettings();
  const updateMutation = useUpdateSettings();
  const generateMutation = useGenerateApiKey();
  const revokeMutation = useRevokeApiKey();
  const { toast } = useToast();

  const [tushareToken, setTushareToken] = useState('');
  const [cronWatchlist, setCronWatchlist] = useState('');
  const [cronScreening, setCronScreening] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [labelInput, setLabelInput] = useState('');
  const [revoking, setRevoking] = useState<string | null>(null);

  useEffect(() => {
    if (settings) {
      setTushareToken(settings.tushare_token || '');
      setCronWatchlist(settings.cron_watchlist_refresh || '');
      setCronScreening(settings.cron_screening || '');
    }
  }, [settings]);

  const handleSaveSystem = async () => {
    try {
      await updateMutation.mutateAsync({
        data: {
          tushare_token: tushareToken,
          cron_watchlist_refresh: cronWatchlist,
          cron_screening: cronScreening,
        },
      });
      toast({ title: '配置已保存' });
      refetch();
    } catch {
      toast({ title: '保存失败', variant: 'destructive' });
    }
  };

  const handleGenerateKey = async () => {
    try {
      await generateMutation.mutateAsync();
      setLabelInput('');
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

  const apiKeys = (settings.api_keys as unknown as ApiKeyEntry[]) || [];

  return (
    <div className="max-w-[1000px] mx-auto space-y-8">
      <div>
        <h1 className="text-2xl font-bold font-mono tracking-tight uppercase">System Configuration</h1>
        <p className="text-muted-foreground mt-1 text-sm">Agent API、数据源与自动化调度</p>
      </div>

      <div className="grid gap-8">
        {/* Core Settings */}
        <div className="border border-border bg-card p-6">
          <h2 className="font-mono text-sm uppercase font-bold mb-6 flex items-center gap-2">
            <Server className="w-4 h-4 text-primary" /> 数据源配置
          </h2>
          <div className="space-y-4 max-w-lg">
            <div>
              <label className="text-xs font-mono text-muted-foreground uppercase block mb-1">Tushare Token</label>
              <input
                type="password"
                value={tushareToken}
                onChange={e => setTushareToken(e.target.value)}
                className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary"
                placeholder="输入 Tushare API Token"
              />
              <p className="text-xs text-muted-foreground mt-1">用于获取实时市场数据。</p>
            </div>
            <button
              onClick={handleSaveSystem}
              disabled={updateMutation.isPending}
              className="px-4 py-2 bg-primary text-primary-foreground font-mono font-bold text-sm uppercase hover:bg-primary/90 disabled:opacity-50"
            >
              {updateMutation.isPending ? 'SAVING...' : 'SAVE CONFIGURATION'}
            </button>
          </div>
        </div>

        {/* Agent API Keys */}
        <div className="border border-border bg-card p-6">
          <div className="flex items-center justify-between mb-6">
            <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
              <Key className="w-4 h-4 text-primary" /> Hermes Agent API Keys
            </h2>
            <button
              onClick={handleGenerateKey}
              disabled={generateMutation.isPending}
              className="flex items-center gap-2 px-3 py-1.5 border border-primary text-primary hover:bg-primary/10 transition-colors font-mono text-xs font-bold disabled:opacity-50"
            >
              <Plus className="w-3 h-3" />
              {generateMutation.isPending ? 'GENERATING...' : 'GENERATE NEW KEY'}
            </button>
          </div>

          {apiKeys.length === 0 ? (
            <div className="border border-border bg-background p-8 text-center font-mono text-sm text-muted-foreground">
              NO ACTIVE KEYS — 点击右上角生成
            </div>
          ) : (
            <div className="space-y-3">
              {apiKeys.map((key) => (
                <div
                  key={key.key_prefix}
                  className="border border-border bg-background p-4 flex flex-col gap-3"
                >
                  {/* Header row */}
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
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
                      className="shrink-0 p-1.5 text-muted-foreground hover:text-destructive transition-colors disabled:opacity-40"
                      title="吊销此 Key"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Full key display + copy */}
                  <div className="flex items-center gap-2">
                    <code className="flex-1 block bg-muted/20 border border-border px-3 py-2 font-mono text-sm text-foreground tracking-wider break-all select-all">
                      {key.key_value}
                    </code>
                    <button
                      onClick={() => handleCopy(key.key_value, key.key_prefix)}
                      className="shrink-0 flex items-center gap-1.5 px-3 py-2 border border-border font-mono text-xs uppercase hover:border-primary hover:text-primary transition-colors"
                      title="复制"
                    >
                      {copiedKey === key.key_prefix
                        ? <><Check className="w-3.5 h-3.5 text-green-500" /><span className="text-green-500">COPIED</span></>
                        : <><Copy className="w-3.5 h-3.5" /><span>COPY</span></>
                      }
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <p className="text-xs text-muted-foreground mt-4 font-sans">
            Hermes Agent 使用此 Key 与 PIRS 交互。Key 始终可复制，吊销后立即失效。
          </p>
        </div>

        {/* Cron Jobs */}
        <div className="border border-border bg-card p-6">
          <h2 className="font-mono text-sm uppercase font-bold mb-6 flex items-center gap-2">
            <Clock className="w-4 h-4 text-primary" /> 自动化调度
          </h2>
          <div className="space-y-6 max-w-lg">
            <div>
              <label className="text-xs font-mono text-muted-foreground uppercase block mb-1">关注池刷新 (Cron)</label>
              <input
                type="text"
                value={cronWatchlist}
                onChange={e => setCronWatchlist(e.target.value)}
                className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary"
                placeholder="e.g. 0 8 * * *"
              />
            </div>
            <div>
              <label className="text-xs font-mono text-muted-foreground uppercase block mb-1">自动初筛 (Cron)</label>
              <input
                type="text"
                value={cronScreening}
                onChange={e => setCronScreening(e.target.value)}
                className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary"
                placeholder="e.g. 0 8 * * 1"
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
        </div>
      </div>
    </div>
  );
}
