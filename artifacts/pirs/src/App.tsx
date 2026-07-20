import { useEffect, useRef } from 'react';
import { ClerkProvider, SignIn, SignUp, Show, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';

import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Route, Switch, Router as WouterRouter, Redirect, useLocation } from 'wouter';
import { Shell } from '@/components/layout/Shell';
import { ResearchBadgeProvider } from '@/context/ResearchBadgeContext';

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
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: '#d97706',
    colorForeground: '#1e2433',
    colorMutedForeground: '#6b7280',
    colorDanger: '#dc2626',
    colorBackground: '#ffffff',
    colorInput: '#f3f4f6',
    colorInputForeground: '#1e2433',
    colorNeutral: '#9ca3af',
    fontFamily: '"Inter", sans-serif',
    borderRadius: '4px',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'w-[420px] max-w-full overflow-hidden shadow-md border border-[#e5e7eb]',
    card: '!shadow-none !border-0 !bg-white',
    footer: '!shadow-none !border-0 !bg-white',
    headerTitle: 'text-[#1e2433] font-bold tracking-tight',
    headerSubtitle: 'text-[#6b7280] text-sm',
    socialButtonsBlockButtonText: 'text-[#374151] text-sm font-medium',
    formFieldLabel: 'text-[#374151] text-xs font-medium uppercase tracking-wide',
    footerActionLink: 'text-[#d97706] font-medium',
    footerActionText: 'text-[#6b7280] text-sm',
    dividerText: 'text-[#9ca3af] text-xs',
    identityPreviewEditButton: 'text-[#d97706]',
    formFieldSuccessText: 'text-[#16a34a] text-xs',
    alertText: 'text-[#1e2433] text-sm',
    logoBox: 'mb-2',
    logoImage: 'w-10 h-10',
    socialButtonsBlockButton: '!border !border-[#e5e7eb] !bg-white hover:!bg-[#f9fafb]',
    formButtonPrimary: '!bg-[#d97706] !text-white hover:!bg-[#b45309] font-bold uppercase text-xs tracking-widest',
    formFieldInput: '!bg-[#f9fafb] !border-[#e5e7eb] !text-[#1e2433] text-sm focus:!border-[#d97706]',
    footerAction: 'border-t border-[#f3f4f6]',
    dividerLine: '!bg-[#e5e7eb]',
    alert: '!border-[#fde68a] !bg-[#fffbeb]',
    otpCodeFieldInput: '!bg-[#f9fafb] !border-[#e5e7eb] !text-[#1e2433]',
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
          <ResearchBadgeProvider>
            <Switch>
              <Route path="/sign-in/*?" component={SignInPage} />
              <Route path="/sign-up/*?" component={SignUpPage} />
              <Route component={HomeRedirect} />
            </Switch>
            <Toaster />
          </ResearchBadgeProvider>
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
