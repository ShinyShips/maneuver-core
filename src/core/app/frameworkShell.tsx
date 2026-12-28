import { useEffect, useMemo, useState } from 'react';
import {
  Navigate,
  Route,
  RouterProvider,
  createBrowserRouter,
  createMemoryRouter,
  createRoutesFromElements,
} from 'react-router-dom';
import { ThemeProvider } from '@/core/components/theme-provider';
import { analytics } from '@/core/lib/analytics';
import MainLayout from '@/core/layouts/MainLayout';
import NotFoundPage from '@/core/pages/NotFoundPage';
import HomePage from '@/core/pages/HomePage';
import GameStartPage from '@/core/pages/GameStartPage';
import ClearDataPage from '@/core/pages/ClearDataPage';
import AutoStartPage from '@/core/pages/AutoStartPage';
import AutoScoringPage from '@/core/pages/AutoScoringPage';
import TeleopScoringPage from '@/core/pages/TeleopScoringPage';
import EndgamePage from '@/core/pages/EndgamePage';
import { PitScoutingPage } from '@/core/pages/PitScoutingPage';
import APIDataPage from '@/core/pages/APIDataPage';
import JSONDataTransferPage from '@/core/pages/JSONDataTransferPage';
import QRDataTransferPage from '@/core/pages/QRDataTransferPage';
import TeamStatsPage from '@/core/pages/TeamStatsPage';
import StrategyOverviewPage from '@/core/pages/StrategyOverviewPage';
import MatchStrategyPage from '@/core/pages/MatchStrategyPage';
import PickListPage from '@/core/pages/PickListPage';
import ScoutManagementDashboardPage from '@/core/pages/ScoutManagementDashboardPage';
import AchievementsPage from '@/core/pages/AchievementsPage';
import DevUtilitiesPage from '@/core/pages/DevUtilitiesPage';
import { MatchValidationPage } from '@/core/pages/MatchValidationPage';
import PitAssignmentsPage from '@/core/pages/PitAssignmentsPage';
import { InstallPrompt } from '@/core/components/pwa/InstallPrompt';
import { PWAUpdatePrompt } from '@/core/components/pwa/PWAUpdatePrompt';
import { StatusBarSpacer } from '@/core/components/StatusBarSpacer';
import { SplashScreen } from '@/core/components/SplashScreen';
import { FullscreenProvider } from '@/core/contexts/FullscreenContext';
import { ScoutProvider } from '@/core/contexts/ScoutContext';
import { GameProvider } from '@/core/contexts/GameContext';
import { RemoteSyncRuntimeProvider } from '@/core/contexts/RemoteSyncRuntimeContext';
import {
  clearDemoData,
  hasDemoData,
  loadDemoData,
  loadDemoSchedule,
  type SeasonDemoData,
} from '@/core/lib/demoData';
import { labelOldSchedule } from '@/core/lib/matchScheduleStorage';
import { ensureStrategySnapshotsCurrent } from '@/core/lib/strategySnapshotCache';
import RemoteSyncPage from '@/core/pages/RemoteSyncPage';
import RemoteSyncLayout, { RemoteSyncHome } from '@/core/pages/RemoteSyncLayout';
import type { ScoutingEntryBase } from '@/types/scouting-entry';
import type {
  DataTransformation,
  GameConfig,
  ScoringCalculations,
  StrategyAnalysis,
  UIComponents,
  ValidationRules,
} from '@/types/game-interfaces';
import logo from '@/assets/Maneuver Wordmark Vertical.png';

type FrameworkRouter = ReturnType<typeof createBrowserRouter>;

export interface FrameworkGameBindings<TEntry extends ScoutingEntryBase = ScoutingEntryBase> {
  config: GameConfig;
  scoring: ScoringCalculations<TEntry>;
  validation: ValidationRules<TEntry>;
  analysis: StrategyAnalysis<TEntry>;
  transformation: DataTransformation;
  ui: UIComponents<TEntry>;
  /** Makes the Home page's demo data look like this season's game. It works without it. */
  demoData?: SeasonDemoData;
}

export interface FrameworkShellRuntimeOptions {
  showSplashScreen: boolean;
  enablePwaPrompts: boolean;
  trackPwaLifecycle: boolean;
  enableDebugGlobals: boolean;
}

export interface CreateFrameworkRouterOptions<T extends ScoutingEntryBase = ScoutingEntryBase> {
  kind?: 'browser' | 'memory';
  initialEntries?: string[];
  gameBindings: FrameworkGameBindings<T>;
  homePageLogo?: string;
}

export type FrameworkShellProps<T extends ScoutingEntryBase = ScoutingEntryBase> = {
  runtime?: Partial<FrameworkShellRuntimeOptions>;
} & (
  | { router: FrameworkRouter; gameBindings?: never; logo?: never }
  | { router?: never; gameBindings: FrameworkGameBindings<T>; logo: string }
);

export const defaultFrameworkShellRuntime: FrameworkShellRuntimeOptions = {
  showSplashScreen: true,
  enablePwaPrompts: true,
  trackPwaLifecycle: true,
  enableDebugGlobals: import.meta.env.DEV,
};

function buildFrameworkRoutes<T extends ScoutingEntryBase>({
  gameBindings,
  homePageLogo = logo,
}: CreateFrameworkRouterOptions<T>) {
  return createRoutesFromElements(
    <Route
      path="/"
      element={
        <GameProvider
          config={gameBindings.config}
          scoring={gameBindings.scoring}
          validation={gameBindings.validation}
          analysis={gameBindings.analysis}
          transformation={gameBindings.transformation}
          ui={gameBindings.ui}
        >
          <MainLayout />
        </GameProvider>
      }
    >
      <Route
        index
        element={
          <HomePage
            logo={homePageLogo}
            onLoadDemoData={() =>
              loadDemoData({
                ...gameBindings.demoData,
                totalPoints: entry =>
                  gameBindings.scoring.calculateTotalPoints(entry as unknown as T),
              })
            }
            onLoadDemoSchedule={loadDemoSchedule}
            onClearData={clearDemoData}
            checkExistingData={hasDemoData}
          />
        }
      />
      <Route path="/game-start" element={<GameStartPage />} />
      <Route path="/auto-start" element={<AutoStartPage />} />
      <Route path="/auto-scoring" element={<AutoScoringPage />} />
      <Route path="/teleop-scoring" element={<TeleopScoringPage />} />
      <Route path="/endgame" element={<EndgamePage />} />
      <Route path="/clear-data" element={<ClearDataPage />} />
      <Route path="/pit-scouting" element={<PitScoutingPage />} />
      <Route path="/api-data" element={<APIDataPage />} />
      <Route path="/json-transfer" element={<JSONDataTransferPage />} />
      {/* WiFi transfer was removed. Old links and bookmarks go to QR transfer instead. */}
      <Route path="/peer-transfer" element={<Navigate to="/qr-transfer" replace />} />
      <Route path="/qr-transfer" element={<QRDataTransferPage />} />
      <Route path="/remote-sync" element={<RemoteSyncLayout />}>
        <Route index element={<RemoteSyncHome />} />
        <Route path="device" element={<RemoteSyncPage />} />
        <Route
          path="manage"
          lazy={async () => {
            const { UtilitiesApp } = await import('@/utilities/UtilitiesApp');
            return { Component: UtilitiesApp };
          }}
        />
      </Route>
      <Route path="/team-stats" element={<TeamStatsPage />} />
      <Route path="/strategy-overview" element={<StrategyOverviewPage />} />
      <Route path="/match-strategy" element={<MatchStrategyPage />} />
      <Route path="/pick-list" element={<PickListPage />} />
      <Route path="/scout-management" element={<ScoutManagementDashboardPage />} />
      <Route path="/pit-assignments" element={<PitAssignmentsPage />} />
      <Route path="/achievements" element={<AchievementsPage />} />
      <Route path="/match-validation" element={<MatchValidationPage />} />
      <Route path="/dev-utilities" element={<DevUtilitiesPage />} />
      {import.meta.env.DEV ? (
        <Route
          path="/qr-benchmark"
          lazy={async () => ({ Component: (await import('@/core/pages/QrBenchmarkPage')).default })}
        />
      ) : null}
      <Route path="*" element={<NotFoundPage />} />
    </Route>
  );
}

export function createFrameworkRouter<T extends ScoutingEntryBase>(
  options: CreateFrameworkRouterOptions<T>
): FrameworkRouter {
  const routes = buildFrameworkRoutes(options);

  if (options.kind === 'memory') {
    return createMemoryRouter(routes, {
      initialEntries: options.initialEntries ?? ['/'],
    });
  }

  return createBrowserRouter(routes);
}

function useFrameworkRuntime(runtime: FrameworkShellRuntimeOptions) {
  useEffect(() => {
    if (!runtime.trackPwaLifecycle) {
      return undefined;
    }

    const handleBeforeInstallPrompt = () => {
      analytics.trackEvent('pwa_install_prompt_shown');
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches
    ) {
      analytics.trackPWALaunched();
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, [runtime.trackPwaLifecycle]);

  useEffect(() => {
    if (!runtime.enableDebugGlobals) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      analytics.debug();
      (window as typeof window & { analytics: typeof analytics }).analytics = analytics;

      import('@/core/lib/achievementUtils').then(achievementUtils => {
        (
          window as Window & {
            achievements?: {
              backfillAll: typeof achievementUtils.backfillAchievementsForAllScouts;
            };
          }
        ).achievements = {
          backfillAll: achievementUtils.backfillAchievementsForAllScouts,
        };
      });

      import('@/core/lib/testDataGenerator').then(testData => {
        (
          window as Window & {
            dev?: {
              seedData: () => Promise<void>;
              seedScouts: typeof testData.generateRandomScouts;
              resetDB: typeof testData.resetEntireDatabase;
            };
          }
        ).dev = {
          seedData: () => testData.generateRandomScoutingData(30),
          seedScouts: testData.generateRandomScouts,
          resetDB: testData.resetEntireDatabase,
        };
      });

      import('@/db').then(databases => {
        (
          window as Window & {
            dbs?: {
              main: typeof databases.db;
              pit: typeof databases.pitDB;
              game: typeof databases.gameDB;
            };
          }
        ).dbs = {
          main: databases.db,
          pit: databases.pitDB,
          game: databases.gameDB,
        };
      });
    }, 2_000);

    return () => {
      window.clearTimeout(timer);
    };
  }, [runtime.enableDebugGlobals]);
}

export function FrameworkShell<T extends ScoutingEntryBase>({
  router,
  runtime,
  gameBindings,
  logo,
}: FrameworkShellProps<T>) {
  const resolvedRuntime = {
    ...defaultFrameworkShellRuntime,
    ...runtime,
  };
  const [showSplash, setShowSplash] = useState(() => {
    // Before any page reads the schedule.
    labelOldSchedule();
    return resolvedRuntime.showSplashScreen;
  });
  const resolvedRouter = useMemo(
    () => router ?? createFrameworkRouter({ gameBindings, homePageLogo: logo }),
    [router, gameBindings, logo]
  );

  useFrameworkRuntime(resolvedRuntime);

  useEffect(() => {
    if (router) return;
    void ensureStrategySnapshotsCurrent().catch(error => {
      console.error('Failed to initialize strategy snapshot cache:', error);
    });
  }, [router]);

  return (
    <RemoteSyncRuntimeProvider>
      {showSplash ? (
        <SplashScreen onComplete={() => setShowSplash(false)} />
      ) : (
        <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
          <ScoutProvider>
            <FullscreenProvider>
              <div className="min-h-screen bg-background">
                <RouterProvider router={resolvedRouter} />
                {resolvedRuntime.enablePwaPrompts ? (
                  <>
                    <InstallPrompt />
                    <PWAUpdatePrompt />
                  </>
                ) : null}
                <StatusBarSpacer />
              </div>
            </FullscreenProvider>
          </ScoutProvider>
        </ThemeProvider>
      )}
    </RemoteSyncRuntimeProvider>
  );
}
