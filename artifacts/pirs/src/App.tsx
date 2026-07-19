import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { Route, Switch, Router as WouterRouter, Redirect, useLocation } from 'wouter';
import { Shell } from '@/components/layout/Shell';

// Pages
import Dashboard from '@/pages/dashboard';
import Watchlist from '@/pages/watchlist';
import Screen from '@/pages/screen';
import Research from '@/pages/research';
import Frameworks from '@/pages/frameworks';
import Settings from '@/pages/settings';
import ActivityLog from '@/pages/activity';
import TongtianxiaoPage from '@/pages/tongtianxiao';
import LoginPage, { getStoredApiKey, initAuthTokenGetter } from '@/pages/login';

// Bootstrap auth token getter on load so every generated API hook attaches the key
initAuthTokenGetter();

function is401(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    (error as { status: number }).status === 401
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (is401(error)) return false;
        return failureCount < 2;
      },
    },
  },
});

// Global 401 handler: clear stored key and redirect to login
queryClient.getQueryCache().subscribe((event) => {
  if (
    event.type === 'updated' &&
    event.action.type === 'error' &&
    is401(event.action.error)
  ) {
    localStorage.removeItem('pirs_api_key');
    window.location.href = import.meta.env.BASE_URL.replace(/\/$/, '') + '/login';
  }
});

function Router() {
  // /login is public — render without Shell
  const [location] = useLocation();
  if (location === '/login') {
    return <LoginPage />;
  }

  // All other routes require a key; redirect if missing
  if (!getStoredApiKey()) {
    return <Redirect to="/login" />;
  }

  return (
    <Shell>
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/watchlist" component={Watchlist} />
        <Route path="/screen" component={Screen} />
        <Route path="/research" component={Research} />
        <Route path="/frameworks" component={Frameworks} />
        <Route path="/settings" component={Settings} />
        <Route path="/activity" component={ActivityLog} />
        <Route path="/tongtianxiao" component={TongtianxiaoPage} />
        <Route component={NotFound} />
      </Switch>
    </Shell>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
