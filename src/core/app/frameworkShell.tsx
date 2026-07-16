import { useEffect, useMemo, useState } from 'react';
import {
  createBrowserRouter,
  createRoutesFromElements,
  Route,
  RouterProvider,
} from 'react-router-dom';
import type {
  DataTransformation,
  GameConfig,
  ScoutingEntryBase,
  ScoringCalculations,
  StrategyAnalysis,
  UIComponents,
  ValidationRules,
} from '@/types';
import { ThemeProvider } from '@/core/components/theme-provider';
import { InstallPrompt } from '@/core/components/pwa/InstallPrompt';
import { PWAUpdatePrompt } from '@/core/components/pwa/PWAUpdatePrompt';
import { SplashScreen } from '@/core/components/SplashScreen';
import { StatusBarSpacer } from '@/core/components/StatusBarSpacer';
import { WebRTCDataRequestDialog } from '@/core/components/webrtc/WebRTCDataRequestDialog';
import { WebRTCNotifications } from '@/core/components/webrtc/WebRTCNotifications';
import { WebRTCPushedDataDialog } from '@/core/components/webrtc/WebRTCPushedDataDialog';
import { FullscreenProvider } from '@/core/contexts/FullscreenContext';
import { GameProvider } from '@/core/contexts/GameContext';
import { ScoutProvider } from '@/core/contexts/ScoutContext';
import { RemoteSyncRuntimeProvider } from '@/core/contexts/RemoteSyncRuntimeContext';
import { WebRTCProvider } from '@/core/contexts/WebRTCContext';
import MainLayout from '@/core/layouts/MainLayout';
import { analytics } from '@/core/lib/analytics';
import { ensureStrategySnapshotsCurrent } from '@/core/lib/strategySnapshotCache';
import AchievementsPage from '@/core/pages/AchievementsPage';
import APIDataPage from '@/core/pages/APIDataPage';
import AutoScoringPage from '@/core/pages/AutoScoringPage';
import AutoStartPage from '@/core/pages/AutoStartPage';
import ClearDataPage from '@/core/pages/ClearDataPage';
import DevUtilitiesPage from '@/core/pages/DevUtilitiesPage';
import EndgamePage from '@/core/pages/EndgamePage';
import GameStartPage from '@/core/pages/GameStartPage';
import HomePage from '@/core/pages/HomePage';
import JSONDataTransferPage from '@/core/pages/JSONDataTransferPage';
import MatchStrategyPage from '@/core/pages/MatchStrategyPage';
import { MatchValidationPage } from '@/core/pages/MatchValidationPage';
import NotFoundPage from '@/core/pages/NotFoundPage';
import PeerTransferPage from '@/core/pages/PeerTransferPage';
import PickListPage from '@/core/pages/PickListPage';
import PitAssignmentsPage from '@/core/pages/PitAssignmentsPage';
import { PitScoutingPage } from '@/core/pages/PitScoutingPage';
import QRDataTransferPage from '@/core/pages/QRDataTransferPage';
import RemoteSyncPage from '@/core/pages/RemoteSyncPage';
import ScoutManagementDashboardPage from '@/core/pages/ScoutManagementDashboardPage';
import StrategyOverviewPage from '@/core/pages/StrategyOverviewPage';
import TeamStatsPage from '@/core/pages/TeamStatsPage';
import TeleopScoringPage from '@/core/pages/TeleopScoringPage';

export interface FrameworkShellGameBindings<T extends ScoutingEntryBase> {
  config: GameConfig;
  scoring: ScoringCalculations<T>;
  validation: ValidationRules<T>;
  analysis: StrategyAnalysis<T>;
  transformation: DataTransformation;
  ui: UIComponents<T>;
}

export interface FrameworkShellProps<T extends ScoutingEntryBase> {
  gameBindings: FrameworkShellGameBindings<T>;
  logo: string;
}

export function FrameworkShell<T extends ScoutingEntryBase>({
  gameBindings,
  logo,
}: FrameworkShellProps<T>) {
  const router = useMemo(
    () =>
      createBrowserRouter(
        createRoutesFromElements(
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
            <Route index element={<HomePage logo={logo} />} />
            <Route path="/game-start" element={<GameStartPage />} />
            <Route path="/auto-start" element={<AutoStartPage />} />
            <Route path="/auto-scoring" element={<AutoScoringPage />} />
            <Route path="/teleop-scoring" element={<TeleopScoringPage />} />
            <Route path="/endgame" element={<EndgamePage />} />
            <Route path="/clear-data" element={<ClearDataPage />} />
            <Route path="/pit-scouting" element={<PitScoutingPage />} />
            <Route path="/api-data" element={<APIDataPage />} />
            <Route path="/json-transfer" element={<JSONDataTransferPage />} />
            <Route path="/peer-transfer" element={<PeerTransferPage />} />
            <Route path="/qr-transfer" element={<QRDataTransferPage />} />
            <Route path="/remote-sync" element={<RemoteSyncPage />} />
            <Route path="/team-stats" element={<TeamStatsPage />} />
            <Route path="/strategy-overview" element={<StrategyOverviewPage />} />
            <Route path="/match-strategy" element={<MatchStrategyPage />} />
            <Route path="/pick-list" element={<PickListPage />} />
            <Route path="/scout-management" element={<ScoutManagementDashboardPage />} />
            <Route path="/pit-assignments" element={<PitAssignmentsPage />} />
            <Route path="/achievements" element={<AchievementsPage />} />
            <Route path="/match-validation" element={<MatchValidationPage />} />
            <Route path="/dev-utilities" element={<DevUtilitiesPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        )
      ),
    [gameBindings, logo]
  );
  const [showSplash, setShowSplash] = useState(true);

  useEffect(() => {
    void ensureStrategySnapshotsCurrent().catch(error => {
      console.error('Failed to initialize strategy snapshot cache:', error);
    });

    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/sw.js');
    }

    const handleBeforeInstallPrompt = () => {
      analytics.trackEvent('pwa_install_prompt_shown');
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    if (window.matchMedia('(display-mode: standalone)').matches) {
      analytics.trackPWALaunched();
    }

    let debugTimer: ReturnType<typeof setTimeout> | undefined;
    if (process.env.NODE_ENV === 'development') {
      debugTimer = setTimeout(() => {
        analytics.debug();
        (window as typeof window & { analytics: typeof analytics }).analytics = analytics;

        void import('@/core/lib/achievementUtils').then(achievementUtils => {
          (window as typeof window & { achievements?: object }).achievements = {
            backfillAll: achievementUtils.backfillAchievementsForAllScouts,
          };
        });

        void import('@/core/lib/testDataGenerator').then(testData => {
          (window as typeof window & { dev?: object }).dev = {
            seedData: () => testData.generateRandomScoutingData(30),
            seedScouts: testData.generateRandomScouts,
            resetDB: testData.resetEntireDatabase,
          };
          console.log('🧪 Dev utilities available on window.dev');
        });

        void import('@/db').then(db => {
          (window as typeof window & { dbs?: object }).dbs = {
            main: db.db,
            pit: db.pitDB,
            game: db.gameDB,
          };
          console.log('🗄️ Databases available at window.dbs');
        });
      }, 2000);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      if (debugTimer) {
        clearTimeout(debugTimer);
      }
    };
  }, []);

  return (
    <RemoteSyncRuntimeProvider>
      {showSplash ? (
        <SplashScreen onComplete={() => setShowSplash(false)} />
      ) : (
        <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
          <ScoutProvider>
            <FullscreenProvider>
              <WebRTCProvider>
                <div className="min-h-screen bg-background">
                  <RouterProvider router={router} />
                  <InstallPrompt />
                  <PWAUpdatePrompt />
                  <StatusBarSpacer />
                  <WebRTCDataRequestDialog />
                  <WebRTCPushedDataDialog />
                  <WebRTCNotifications />
                </div>
              </WebRTCProvider>
            </FullscreenProvider>
          </ScoutProvider>
        </ThemeProvider>
      )}
    </RemoteSyncRuntimeProvider>
  );
}
