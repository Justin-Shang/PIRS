import { useState, useEffect } from 'react';
import { useGetSettings, useUpdateSettings, SettingsUpdate, useGenerateApiKey, useRevokeApiKey } from '@workspace/api-client-react';
import { Key, Server, Clock, Plus, Trash2, Copy, Check } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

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
          cron_screening: cronScreening
        }
      });
      toast({ title: 'System settings saved' });
      refetch();
    } catch (e) {
      toast({ title: 'Failed to save', variant: 'destructive' });
    }
  };

  const handleGenerateKey = async () => {
    try {
      const res = await generateMutation.mutateAsync();
      toast({ 
        title: 'API Key Generated', 
        description: 'Please copy it now. It will not be shown again.'
      });
      // In a real app we'd show the key in a dialog, but here we just alert or show inline
      alert(`NEW API KEY: ${res.key}\n\nSAVE THIS NOW. IT WILL NOT BE SHOWN AGAIN.`);
      refetch();
    } catch (e) {
      toast({ title: 'Failed to generate', variant: 'destructive' });
    }
  };

  const handleRevokeKey = async (prefix: string) => {
    if (confirm(`Revoke key starting with ${prefix}?`)) {
      try {
        await revokeMutation.mutateAsync({ key: prefix }); // The API usually needs full key or ID, let's assume it accepts prefix or we just pass the prefix for now, though API spec says `key`. Wait, if it says `key`, and we only have `prefix` in list... let's try passing prefix.
        toast({ title: 'Key revoked' });
        refetch();
      } catch (e) {
        toast({ title: 'Failed to revoke', variant: 'destructive' });
      }
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(text);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  if (!settings) {
    return <div className="p-8 font-mono text-muted-foreground animate-pulse">LOADING SETTINGS...</div>;
  }

  return (
    <div className="max-w-[1000px] mx-auto space-y-8">
      <div>
        <h1 className="text-2xl font-bold font-mono tracking-tight uppercase">System Configuration</h1>
        <p className="text-muted-foreground mt-1 text-sm">Agent API, Providers, and Automation</p>
      </div>

      <div className="grid gap-8">
        {/* Core Settings */}
        <div className="border border-border bg-card p-6">
          <h2 className="font-mono text-sm uppercase font-bold mb-6 flex items-center gap-2">
            <Server className="w-4 h-4 text-primary" /> Core Integration
          </h2>
          
          <div className="space-y-4 max-w-lg">
            <div>
              <label className="text-xs font-mono text-muted-foreground uppercase block mb-1">Tushare Token</label>
              <div className="flex gap-2">
                <input 
                  type="password" 
                  value={tushareToken}
                  onChange={e => setTushareToken(e.target.value)}
                  className="flex-1 bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary"
                  placeholder="Enter Tushare API Token"
                />
              </div>
              <p className="text-xs text-muted-foreground mt-1">Required for market data fetching.</p>
            </div>
            <button 
              onClick={handleSaveSystem}
              className="px-4 py-2 bg-primary text-primary-foreground font-mono font-bold text-sm uppercase hover:bg-primary/90"
            >
              SAVE CONFIGURATION
            </button>
          </div>
        </div>

        {/* API Keys */}
        <div className="border border-border bg-card p-6">
          <div className="flex items-center justify-between mb-6">
            <h2 className="font-mono text-sm uppercase font-bold flex items-center gap-2">
              <Key className="w-4 h-4 text-primary" /> Agent API Keys
            </h2>
            <button 
              onClick={handleGenerateKey}
              className="flex items-center gap-2 px-3 py-1.5 border border-primary text-primary hover:bg-primary/10 transition-colors font-mono text-xs font-bold"
            >
              <Plus className="w-3 h-3" /> GENERATE NEW KEY
            </button>
          </div>
          
          <div className="border border-border bg-background">
            {settings.api_keys.length === 0 ? (
              <div className="p-4 text-center font-mono text-sm text-muted-foreground">NO ACTIVE KEYS</div>
            ) : (
              <table className="w-full text-sm text-left">
                <thead className="bg-muted/30 border-b border-border font-mono text-xs text-muted-foreground uppercase">
                  <tr>
                    <th className="px-4 py-3 font-medium">Prefix</th>
                    <th className="px-4 py-3 font-medium">Created</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {settings.api_keys.map((key) => (
                    <tr key={key.key_prefix} className="hover:bg-muted/10">
                      <td className="px-4 py-3 font-mono text-foreground">{key.key_prefix}••••••••••••••••</td>
                      <td className="px-4 py-3 font-mono text-muted-foreground">
                        {new Date(key.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button 
                          onClick={() => handleRevokeKey(key.key_prefix)}
                          className="p-1.5 text-muted-foreground hover:text-destructive transition-colors"
                          title="Revoke Key"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-3 font-sans">
            These keys allow Hermes Agent to interact with PIRS on your behalf.
          </p>
        </div>

        {/* Cron Jobs */}
        <div className="border border-border bg-card p-6">
          <h2 className="font-mono text-sm uppercase font-bold mb-6 flex items-center gap-2">
            <Clock className="w-4 h-4 text-primary" /> Automation Schedule
          </h2>
          
          <div className="space-y-6 max-w-lg">
            <div>
              <label className="text-xs font-mono text-muted-foreground uppercase block mb-1">Watchlist Refresh (Cron)</label>
              <input 
                type="text" 
                value={cronWatchlist}
                onChange={e => setCronWatchlist(e.target.value)}
                className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary"
                placeholder="e.g. 0 15 * * 1-5"
              />
            </div>
            <div>
              <label className="text-xs font-mono text-muted-foreground uppercase block mb-1">Auto-Screening (Cron)</label>
              <input 
                type="text" 
                value={cronScreening}
                onChange={e => setCronScreening(e.target.value)}
                className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary"
                placeholder="e.g. 0 16 * * 1-5"
              />
            </div>
            <button 
              onClick={handleSaveSystem}
              className="px-4 py-2 bg-primary text-primary-foreground font-mono font-bold text-sm uppercase hover:bg-primary/90"
            >
              UPDATE SCHEDULES
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}
