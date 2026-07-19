import { useEffect, useRef } from 'react';
import { ClerkProvider, SignIn, SignUp, Show, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { dark } from '@clerk/themes';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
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
import NotFound from '@/pages/not-found';

// REQUIRED — copy verbatim per Clerk skill
const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

// REQUIRED — empty in dev (intentional), auto-set in prod
const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || '/'
    : path;
}

const clerkAppearance = {
  baseTheme: dark,
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: '#f59e0b',
    colorForeground: '#fafaf9',
    colorMutedForeground: '#a8a29e',
    colorDanger: '#ef4444',
    colorBackground: '#0a0a0a',
    colorInput: '#1c1917',
    colorInputForeground: '#fafaf9',
    colorNeutral: '#44403c',
    fontFamily: '"JetBrains Mono", monospace',
    borderRadius: '0px',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'w-[420px] max-w-full overflow-hidden border border-[#44403c]',
    card: '!shadow-none !border-0 !bg-[#0a0a0a] !rounded-none',
    footer: '!shadow-none !border-0 !bg-[#0a0a0a] !rounded-none',
    headerTitle: 'text-[#fafaf9] font-mono font-bold tracking-tight',
    headerSubtitle: 'text-[#a8a29e] font-mono text-sm',
    socialButtonsBlockButtonText: 'text-[#fafaf9] font-mono text-sm',
    formFieldLabel: 'text-[#a8a29e] font-mono text-xs uppercase',
    footerActionLink: 'text-[#f59e0b] font-mono text-sm',
    footerActionText: 'text-[#a8a29e] font-mono text-sm',
    dividerText: 'text-[#a8a29e] font-mono text-xs',
    identityPreviewEditButton: 'text-[#f59e0b] font-mono',
    formFieldSuccessText: 'text-[#22c55e] font-mono text-xs',
    alertText: 'text-[#fafaf9] font-mono text-sm',
    logoBox: 'mb-2',
    logoImage: 'w-10 h-10',
    socialButtonsBlockButton: '!border !border-[#44403c] !bg-[#1c1917] hover:!bg-[#292524]',
    formButtonPrimary: '!bg-[#f59e0b] !text-[#0a0a0a] hover:!bg-[#d97706] font-mono font-bold !rounded-none uppercase text-xs tracking-widest',
    formFieldInput: '!bg-[#1c1917] !border-[#44403c] !text-[#fafaf9] font-mono text-sm !rounded-none focus:!border-[#f59e0b]',
    footerAction: 'border-t border-[#44403c]',
    dividerLine: '!bg-[#44403c]',
    alert: '!border-[#44403c] !bg-[#1c1917]',
    otpCodeFieldInput: '!bg-[#1c1917] !border-[#44403c] !text-[#fafaf9] !rounded-none',
    formFieldRow: '',
    main: '',
  },
};

function SignInPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} />
    </div>
  );
}

function SignUpPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} />
    </div>
  );
}

// Invalidate React Query cache when signed-in user changes
function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const queryClient = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== userId) {
        queryClient.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener, queryClient]);

  return null;
}

function AppRoutes() {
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

function HomeRedirect() {
  return (
    <>
      <Show when="signed-in">
        <AppRoutes />
      </Show>
      <Show when="signed-out">
        <Redirect to="/sign-in" />
      </Show>
    </>
  );
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: (count, err: unknown) => (err as any)?.status === 401 ? false : count < 2 },
  },
});

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      localization={{
        signIn: { start: { title: 'PIRS 个人投研系统', subtitle: '使用 Google 帐号登录继续' } },
        signUp: { start: { title: 'PIRS 个人投研系统', subtitle: '创建帐号开始使用' } },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <TooltipProvider>
          <Switch>
            <Route path="/sign-in/*?" component={SignInPage} />
            <Route path="/sign-up/*?" component={SignUpPage} />
            <Route component={HomeRedirect} />
          </Switch>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

export default function App() {
  return (
    <WouterRouter base={basePath}>
      <ClerkProviderWithRoutes />
    </WouterRouter>
  );
}
