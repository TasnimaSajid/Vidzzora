import { useState, type ComponentType, type ReactNode } from 'react';
import { createBrowserRouter, RouterProvider, type RouteObject } from 'react-router';
import VidzzoraRibbonSplash from './brand/VidzzoraRibbonSplash';
import { SPLASH_EXIT_EVENT } from './components/ParallaxHero';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { Layout } from './components/Layout';
import { Root } from './components/Root';
import { Loading } from './components/States';
import { RequireAdmin, RequireAuth, RequireCreator } from './components/Guards';
// The styles of the pages that load later. They stay here, in this order, because a style that arrives after the
// others would win over them and change how a page looks.
import './styles/legal.css';
import './styles/category-glass.css';
import './components/SlidePicture.css';
import './styles/guide.css';
import { ConfirmEmailPage, ForgotPasswordPage, ResetPasswordPage } from './pages/EmailLinkPages';
import { PrivacyPage, TermsPage } from './pages/LegalPages';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { CrashPage } from './pages/CrashPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { HomeRoute } from './pages/LandingPage';

/** A page behind the login, fetched when it is first opened, so visitors of the landing page do not download the whole studio. */
const page = (Guard: ComponentType<{ children: ReactNode }>, load: () => Promise<ComponentType>) => async () => {
  const Page = await load();
  return { element: <Guard><Page /></Guard> };
};

const pages: RouteObject[] = [
  { path: '/', element: <HomeRoute /> },
  { path: '/login', element: <LoginPage /> },
  { path: '/register', element: <RegisterPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/confirm-email', element: <ConfirmEmailPage /> },
  { path: '/privacy', element: <PrivacyPage /> },
  { path: '/terms', element: <TermsPage /> },
  {
    element: (
      <RequireAuth>
        <Layout />
      </RequireAuth>
    ),
    children: [
      { path: '/dashboard', lazy: page(RequireCreator, () => import('./pages/DashboardPage').then((m) => m.DashboardPage)) },
      { path: '/projects', lazy: page(RequireCreator, () => import('./pages/ProjectsPage').then((m) => m.ProjectsPage)) },
      { path: '/projects/new', lazy: page(RequireCreator, () => import('./pages/ProjectFormPage').then((m) => m.ProjectFormPage)) },
      { path: '/projects/:id', lazy: page(RequireCreator, () => import('./pages/ProjectDetailPage').then((m) => m.ProjectDetailPage)) },
      { path: '/projects/:id/edit', lazy: page(RequireCreator, () => import('./pages/ProjectFormPage').then((m) => m.ProjectFormPage)) },
      { path: '/channels', lazy: page(RequireCreator, () => import('./pages/ChannelsPage').then((m) => m.ChannelsPage)) },
      { path: '/schedules', lazy: page(RequireCreator, () => import('./pages/SchedulesPage').then((m) => m.SchedulesPage)) },
      { path: '/uploads', lazy: page(RequireCreator, () => import('./pages/UploadsPage').then((m) => m.UploadsPage)) },
      { path: '/voice', lazy: page(RequireCreator, () => import('./pages/VoicePage').then((m) => m.VoicePage)) },
      { path: '/images', lazy: page(RequireCreator, () => import('./pages/ImagesPage').then((m) => m.ImagesPage)) },
      { path: '/account', lazy: page(RequireCreator, () => import('./pages/AccountPage').then((m) => m.AccountPage)) },
      { path: '/guide', lazy: page(RequireCreator, () => import('./pages/GuidePage').then((m) => m.GuidePage)) },
      { path: '/admin', lazy: page(RequireAdmin, () => import('./pages/admin/OverviewPage').then((m) => m.OverviewPage)) },
      { path: '/admin/plans', lazy: page(RequireAdmin, () => import('./pages/admin/PlansPage').then((m) => m.PlansPage)) },
      { path: '/admin/settings', lazy: page(RequireAdmin, () => import('./pages/admin/SettingsPage').then((m) => m.SettingsPage)) },
      { path: '/admin/users', lazy: page(RequireAdmin, () => import('./pages/admin/UsersPage').then((m) => m.UsersPage)) },
      { path: '/admin/presets', lazy: page(RequireAdmin, () => import('./pages/admin/PresetsPage').then((m) => m.PresetsPage)) },
      { path: '/admin/audit', lazy: page(RequireAdmin, () => import('./pages/admin/AuditLogPage').then((m) => m.AuditLogPage)) },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
];
const router = createBrowserRouter([{ element: <Root />, errorElement: <CrashPage />, hydrateFallbackElement: <Loading />, children: pages }]);

/** The page's own logo, the one the splash lockup lands on: the first one showing near the top of the screen. */
function pageLogo() {
  for (const el of document.querySelectorAll<HTMLElement>('.logo')) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.top >= 0 && r.bottom < 140) return el;
  }
  return null;
}

/** The brand splash plays once per browser session. The app opens underneath it: a white ribbon folds into the
    double Z over the page's picture, then glides into the page's logo, so there is no hard cut. */
function Shell() {
  const [splashDone, setSplashDone] = useState(() => {
    const done = sessionStorage.getItem('vidzzora.splash') === 'done';
    // Set before the page renders, so the landing hero knows to wait for the hand-over before its entrance.
    if (!done) document.documentElement.dataset.splash = 'on';
    return done;
  });
  return (
    <>
      <RouterProvider router={router} />
      {!splashDone && (
        <VidzzoraRibbonSplash
          handoffTarget={pageLogo}
          onHandoff={() => {
            document.documentElement.dataset.splash = 'exit';
            window.dispatchEvent(new Event(SPLASH_EXIT_EVENT));
          }}
          onFinish={() => {
            sessionStorage.setItem('vidzzora.splash', 'done');
            delete document.documentElement.dataset.splash;
            window.dispatchEvent(new Event(SPLASH_EXIT_EVENT));
            setSplashDone(true);
          }}
        />
      )}
    </>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <Shell />
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
