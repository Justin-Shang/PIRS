import { useState, useEffect, useRef } from 'react';
import { useAutoResize } from '@/hooks/useAutoResize';
import { useGetProfile, useUpdateProfile, useGetHistory, UserProfileUpdate } from '@workspace/api-client-react';
import { User, Activity, Bell, FileText, Search, Settings as SettingsIcon } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { formatPercent } from '@/lib/format';

export default function Profile() {
  const { data: profile, refetch: refetchProfile } = useGetProfile();
  const updateMutation = useUpdateProfile();
  const { toast } = useToast();
  
  const [filterType, setFilterType] = useState<string>('all');
  const { data: historyPage, isLoading: historyLoading } = useGetHistory({
    limit: 50,
    type: filterType === 'all' ? undefined : filterType
  });

  const [isEditing, setIsEditing] = useState(false);
  const [editData, setEditData] = useState<UserProfileUpdate>({});
  const bioRef = useRef<HTMLTextAreaElement>(null);
  useAutoResize(bioRef, editData.bio || '', 120);

  useEffect(() => {
    if (profile && !isEditing) {
      setEditData({
        risk_preference: profile.risk_preference as any,
        holding_period: profile.holding_period as any,
        bio: profile.bio,
        focus_industries: profile.focus_industries
      });
    }
  }, [profile, isEditing]);

  const handleSave = async () => {
    try {
      await updateMutation.mutateAsync({ data: editData });
      setIsEditing(false);
      refetchProfile();
      toast({ title: 'Profile Updated' });
    } catch (e) {
      toast({ title: 'Update Failed', variant: 'destructive' });
    }
  };

  const getIconForType = (type: string) => {
    switch(type) {
      case 'research': return <FileText className="w-4 h-4 text-[#3b82f6]" />;
      case 'screening': return <Search className="w-4 h-4 text-primary" />;
      case 'alert': return <Bell className="w-4 h-4 text-[#eab308]" />;
      case 'watchlist_action': return <Activity className="w-4 h-4 text-green-500" />;
      default: return <Activity className="w-4 h-4 text-muted-foreground" />;
    }
  };

  return (
    <div className="max-w-[1200px] mx-auto space-y-8">
      <div>
        <h1 className="text-2xl font-bold font-mono tracking-tight uppercase">Analyst Profile</h1>
        <p className="text-muted-foreground mt-1 text-sm">Preferences & Activity Log</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
        {/* Profile Card */}
        <div className="md:col-span-1 space-y-6">
          <div className="border border-border bg-card p-6 relative">
            {!isEditing ? (
              <button 
                onClick={() => setIsEditing(true)}
                className="absolute top-4 right-4 p-2 text-muted-foreground hover:text-primary transition-colors"
              >
                <SettingsIcon className="w-4 h-4" />
              </button>
            ) : (
              <div className="absolute top-4 right-4 flex gap-2">
                <button onClick={() => setIsEditing(false)} className="text-xs font-mono text-muted-foreground hover:text-foreground">CANCEL</button>
                <button onClick={handleSave} className="text-xs font-mono text-primary font-bold hover:text-primary/80">SAVE</button>
              </div>
            )}
            
            <div className="flex items-center gap-4 mb-6">
              <div className="w-16 h-16 bg-muted border border-border flex items-center justify-center text-muted-foreground shrink-0">
                <User className="w-8 h-8" />
              </div>
              <div>
                <h2 className="font-mono font-bold text-lg">H-AGENT</h2>
                <div className="text-xs font-mono text-green-500 flex items-center gap-1 mt-1">
                  <div className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" /> ONLINE
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-xs font-mono text-muted-foreground uppercase block mb-1">Risk Preference</label>
                {isEditing ? (
                  <select 
                    value={editData.risk_preference as string}
                    onChange={e => setEditData({...editData, risk_preference: e.target.value as any})}
                    className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary appearance-none uppercase"
                  >
                    <option value="conservative">Conservative</option>
                    <option value="neutral">Neutral</option>
                    <option value="aggressive">Aggressive</option>
                  </select>
                ) : (
                  <div className="font-mono text-sm text-foreground uppercase border border-border bg-background p-2">
                    {profile?.risk_preference || 'UNKNOWN'}
                  </div>
                )}
              </div>

              <div>
                <label className="text-xs font-mono text-muted-foreground uppercase block mb-1">Holding Period</label>
                {isEditing ? (
                  <select 
                    value={editData.holding_period as string}
                    onChange={e => setEditData({...editData, holding_period: e.target.value as any})}
                    className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary appearance-none uppercase"
                  >
                    <option value="short">Short Term</option>
                    <option value="medium">Medium Term</option>
                    <option value="long">Long Term</option>
                  </select>
                ) : (
                  <div className="font-mono text-sm text-foreground uppercase border border-border bg-background p-2">
                    {profile?.holding_period || 'UNKNOWN'}
                  </div>
                )}
              </div>

              <div>
                <label className="text-xs font-mono text-muted-foreground uppercase block mb-1">Bio / Mandate</label>
                {isEditing ? (
                  <textarea
                    ref={bioRef}
                    value={editData.bio || ''}
                    onChange={e => setEditData({...editData, bio: e.target.value})}
                    className="w-full bg-background border border-border p-2 font-mono text-sm focus:outline-none focus:border-primary resize-none"
                  />
                ) : (
                  <div className="font-sans text-sm text-foreground/80 leading-relaxed border border-transparent p-2">
                    {profile?.bio || 'No mandate specified.'}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Timeline */}
        <div className="md:col-span-2 border border-border bg-card flex flex-col h-[700px]">
          <div className="p-4 border-b border-border bg-muted/30 flex justify-between items-center shrink-0">
            <h2 className="font-mono text-sm uppercase font-bold">Activity Timeline</h2>
            <div className="flex gap-2">
              {['all', 'research', 'screening', 'alert'].map(type => (
                <button
                  key={type}
                  onClick={() => setFilterType(type)}
                  className={`px-3 py-1 font-mono text-xs uppercase border transition-colors ${
                    filterType === type 
                      ? 'border-primary text-primary bg-primary/10' 
                      : 'border-border text-muted-foreground hover:border-muted-foreground'
                  }`}
                >
                  {type}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {historyLoading ? (
              <div className="text-center font-mono text-muted-foreground animate-pulse">LOADING LOGS...</div>
            ) : historyPage?.items.length === 0 ? (
              <div className="text-center font-mono text-muted-foreground">NO ACTIVITY RECORDED</div>
            ) : (
              <div className="relative border-l border-border ml-3 space-y-8 pb-4">
                {historyPage?.items.map((entry) => (
                  <div key={entry.id} className="relative pl-6">
                    <div className="absolute -left-3.5 top-1 w-7 h-7 bg-card border border-border flex items-center justify-center">
                      {getIconForType(entry.type)}
                    </div>
                    <div className="mb-1 flex items-center gap-3">
                      <span className="font-mono text-xs text-muted-foreground">
                        {new Date(entry.created_at).toLocaleString()}
                      </span>
                      {entry.triggered_by === 'agent' && (
                        <span className="text-[9px] px-1.5 border border-primary text-primary uppercase font-mono">Agent</span>
                      )}
                    </div>
                    <div className="bg-background border border-border p-3">
                      <div className="flex items-center gap-2 mb-2">
                        {entry.code && <span className="font-mono font-bold text-foreground">{entry.code}</span>}
                        {entry.stock_name && <span className="text-sm text-muted-foreground">{entry.stock_name}</span>}
                        <span className="text-xs font-mono text-muted-foreground uppercase px-2 bg-muted">{entry.type}</span>
                      </div>
                      <p className="text-sm text-foreground/90">{entry.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
