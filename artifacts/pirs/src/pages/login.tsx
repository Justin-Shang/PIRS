import { useState } from 'react';
import { useLocation } from 'wouter';
import { Key, LogIn } from 'lucide-react';
import { setAuthTokenGetter } from '@workspace/api-client-react';

export const API_KEY_STORAGE = 'pirs_api_key';

export function getStoredApiKey(): string | null {
  return localStorage.getItem(API_KEY_STORAGE);
}

export function clearStoredApiKey() {
  localStorage.removeItem(API_KEY_STORAGE);
}

export function initAuthTokenGetter() {
  setAuthTokenGetter(() => getStoredApiKey());
}

export default function LoginPage() {
  const [, navigate] = useLocation();
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const key = apiKey.trim();
    if (!key) {
      setError('请输入 API Key');
      return;
    }

    setLoading(true);
    setError('');

    // Verify the key works before saving
    try {
      const res = await fetch('/api/settings', {
        headers: { Authorization: `Bearer ${key}` },
      });

      if (res.status === 401) {
        setError('API Key 无效，请检查后重试');
        setLoading(false);
        return;
      }

      if (!res.ok) {
        setError(`验证失败 (${res.status})，请稍后重试`);
        setLoading(false);
        return;
      }

      localStorage.setItem(API_KEY_STORAGE, key);
      initAuthTokenGetter();
      navigate('/');
    } catch {
      setError('网络错误，请检查连接后重试');
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm">
        {/* Logo / header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-primary/10 mb-4">
            <Key className="w-6 h-6 text-primary" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">PIRS 个人投研系统</h1>
          <p className="text-sm text-muted-foreground mt-1">请输入 API Key 以继续</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="apikey" className="text-sm font-medium">
              API Key
            </label>
            <input
              id="apikey"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="pirs_..."
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-mono placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          {error && (
            <p className="text-sm text-destructive">{error}</p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
          >
            <LogIn className="w-4 h-4" />
            {loading ? '验证中…' : '登录'}
          </button>
        </form>

        <p className="text-xs text-muted-foreground text-center mt-6">
          API Key 在设置页面生成 · 仅保存于本地浏览器
        </p>
      </div>
    </div>
  );
}
