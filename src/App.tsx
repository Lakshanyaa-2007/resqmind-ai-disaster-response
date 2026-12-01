import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Boxes,
  Compass,
  FileSpreadsheet,
  Film,
  FolderKanban,
  LayoutDashboard,
  Map as MapIcon,
  Menu,
  Play,
  ScanSearch,
  Shield,
  Siren,
  UploadCloud,
  X,
} from 'lucide-react';
import { api, type MissionOverviewResponse } from './api/client';
import { AuthModal } from './components/AuthModal';
import { CitizenSosView } from './components/CitizenSosView';
import { DataUploadView } from './components/DataUploadView';
import { DamageAssessmentView, ObjectDetectionView } from './components/DetectionAndDamageViews';
import { ChennaiDisasterMapView, GeospatialIntelligenceView } from './components/GeospatialAndMapViews';
import { MissionManagementView, OverviewView } from './components/OverviewAndMissions';
import { RescueCoordinationView, ResourcePlanningView } from './components/RescueAndResourcesViews';
import { AnnotatedVideosView, ReportsAndExportsView } from './components/VideoAndReportsViews';
import type { AuthBootstrapStatus, AuthUser, Mission } from './types/resqmind';

type NavKey =
  | 'overview'
  | 'upload'
  | 'missions'
  | 'detection'
  | 'damage'
  | 'geospatial'
  | 'map'
  | 'sos'
  | 'rescue'
  | 'resources'
  | 'videos'
  | 'reports';

const NAV_ITEMS: Array<{ key: NavKey; label: string; icon: React.FC<{ className?: string }> }> = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'upload', label: 'Data Upload', icon: UploadCloud },
  { key: 'missions', label: 'Mission Management', icon: FolderKanban },
  { key: 'detection', label: 'AI Object Detection', icon: ScanSearch },
  { key: 'damage', label: 'Damage Assessment', icon: AlertTriangle },
  { key: 'geospatial', label: 'Geospatial Intelligence', icon: Compass },
  { key: 'map', label: 'Chennai Disaster Map', icon: MapIcon },
  { key: 'sos', label: 'Citizen SOS', icon: Siren },
  { key: 'rescue', label: 'Rescue Coordination', icon: Activity },
  { key: 'resources', label: 'Resource Planning', icon: Boxes },
  { key: 'videos', label: 'Annotated Videos', icon: Film },
  { key: 'reports', label: 'Reports & Exports', icon: FileSpreadsheet },
];

export default function App() {
  const [activeNav, setActiveNav] = useState<NavKey>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [authStatus, setAuthStatus] = useState<AuthBootstrapStatus>({
    hasCoordinator: true,
    envPasscodeActive: false,
  });
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [missions, setMissions] = useState<Mission[]>([]);
  const [activeMissionId, setActiveMissionId] = useState<string>('');
  const [overview, setOverview] = useState<MissionOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningAgents, setRunningAgents] = useState(false);
  const [agentBanner, setAgentBanner] = useState<string | null>(null);

  const loadMissionData = useCallback(async (missionId: string) => {
    const data = await api.getMissionOverview(missionId);
    setOverview(data);
  }, []);

  const bootstrapApp = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [aStatus, mRes] = await Promise.all([api.getAuthStatus(), api.getMissions()]);
      setAuthStatus({
        hasCoordinator: aStatus.hasCoordinator,
        envPasscodeActive: aStatus.envPasscodeActive,
      });
      if (aStatus.user) setUser(aStatus.user);
      setMissions(mRes.missions);
      const firstId = mRes.missions[0]?.id ?? '';
      setActiveMissionId(firstId);
      if (firstId) {
        await loadMissionData(firstId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load ResQMind workspace.');
    } finally {
      setLoading(false);
    }
  }, [loadMissionData]);

  useEffect(() => {
    bootstrapApp();
  }, [bootstrapApp]);

  const handleSelectMission = async (missionId: string) => {
    setActiveMissionId(missionId);
    setAgentBanner(null);
    try {
      await loadMissionData(missionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch mission.');
    }
  };

  const handleRunAgents = async () => {
    if (!activeMissionId) return;
    if (!user || (user.role !== 'coordinator' && user.role !== 'analyst')) {
      setAuthModalOpen(true);
      return;
    }
    setRunningAgents(true);
    setAgentBanner(null);
    setError(null);
    try {
      const res = await api.runAgents(activeMissionId);
      setAgentBanner(
        `5-Agent Pipeline completed in ${res.result.processingTimeMs} ms: ${res.result.detectionsCreated} detections, ${res.result.assessmentsCreated} damage assessments, ${res.result.prioritiesCreated} ranked zones, ${res.result.plansCreated} response plans.${res.result.errors.length > 0 ? ` Warnings: ${res.result.errors.join('; ')}` : ''}`,
      );
      await loadMissionData(activeMissionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agent pipeline execution failed.');
    } finally {
      setRunningAgents(false);
    }
  };

  const activeNavMeta = NAV_ITEMS.find((item) => item.key === activeNav) ?? NAV_ITEMS[0];

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Dark Navy Command Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col bg-[#0B1324] text-slate-200 transition-transform lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <div className="text-base font-bold tracking-tight text-white">ResQMind AI</div>
            <div className="text-[11px] text-slate-400">Disaster Assessment & Response</div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded p-1 text-slate-400 hover:text-white lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.key;
            const isSos = item.key === 'sos';
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setActiveNav(item.key);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? isSos
                      ? 'bg-red-600 text-white'
                      : 'bg-orange-600 text-white'
                    : isSos
                      ? 'text-orange-300 hover:bg-slate-800/80 hover:text-white'
                      : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4 text-xs text-slate-400">
          {user ? (
            <div>
              <div className="font-semibold text-white truncate">{user.name}</div>
              <div className="mt-0.5 text-[11px] text-slate-400">Role: {user.role}</div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="mt-2 text-[11px] font-semibold text-orange-400 hover:underline"
              >
                Manage Session
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalOpen(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Shield className="h-3.5 w-3.5 text-orange-400" />
              {!authStatus.hasCoordinator && !authStatus.envPasscodeActive
                ? 'Setup Coordinator Access'
                : 'Operator Sign In'}
            </button>
          )}
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 3-Zone Top Header */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-slate-900">
                {activeNavMeta.label}
              </div>
              <div className="truncate text-xs text-slate-500">
                {overview ? `${overview.mission.title} · ${overview.mission.region}` : 'Loading mission context...'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveNav('sos')}
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap shrink-0"
            >
              Citizen SOS
            </button>
            <button
              type="button"
              onClick={handleRunAgents}
              disabled={runningAgents || !activeMissionId}
              className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              {runningAgents ? 'Running Agents...' : 'Run 5-Agent Pipeline'}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6">
          {error && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
              {error}
            </div>
          )}
          {agentBanner && (
            <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900">
              {agentBanner}
            </div>
          )}

          {loading || !overview ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              Loading ResQMind AI disaster intelligence workspace...
            </div>
          ) : (
            <>
              {activeNav === 'overview' && (
                <OverviewView
                  overview={overview}
                  user={user}
                  runningAgents={runningAgents}
                  onRunAgents={handleRunAgents}
                  onNavigate={(k) => setActiveNav(k as NavKey)}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {activeNav === 'upload' && (
                <DataUploadView
                  missionId={activeMissionId}
                  missionTitle={overview.mission.title}
                  assets={overview.assets}
                  user={user}
                  onUploaded={() => loadMissionData(activeMissionId)}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {activeNav === 'missions' && (
                <MissionManagementView
                  missions={missions}
                  activeMissionId={activeMissionId}
                  overview={overview}
                  user={user}
                  onSelectMission={handleSelectMission}
                  onMissionCreated={(m) => {
                    setMissions((prev) => [m, ...prev]);
                    handleSelectMission(m.id);
                  }}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {activeNav === 'detection' && (
                <ObjectDetectionView assets={overview.assets} detections={overview.detections} />
              )}
              {activeNav === 'damage' && (
                <DamageAssessmentView
                  assets={overview.assets}
                  assessments={overview.damageAssessments}
                />
              )}
              {activeNav === 'geospatial' && (
                <GeospatialIntelligenceView
                  missionId={activeMissionId}
                  overview={overview}
                  user={user}
                  onUpdated={() => loadMissionData(activeMissionId)}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {activeNav === 'map' && (
                <ChennaiDisasterMapView missionId={activeMissionId} overview={overview} />
              )}
              {activeNav === 'sos' && (
                <CitizenSosView
                  activeMissionId={activeMissionId}
                  onSosSubmitted={() => loadMissionData(activeMissionId)}
                />
              )}
              {activeNav === 'rescue' && (
                <RescueCoordinationView
                  overview={overview}
                  user={user}
                  onUpdated={() => loadMissionData(activeMissionId)}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {activeNav === 'resources' && (
                <ResourcePlanningView
                  teams={overview.rescueTeams}
                  user={user}
                  onUpdated={() => loadMissionData(activeMissionId)}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {activeNav === 'videos' && (
                <AnnotatedVideosView
                  missionId={activeMissionId}
                  assets={overview.assets}
                  detections={overview.detections}
                  user={user}
                  onUpdated={() => loadMissionData(activeMissionId)}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
              {activeNav === 'reports' && (
                <ReportsAndExportsView
                  missionId={activeMissionId}
                  georefAccuracy={overview.georefAccuracy}
                  user={user}
                  onRequireAuth={() => setAuthModalOpen(true)}
                />
              )}
            </>
          )}
        </main>
      </div>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        status={authStatus}
        currentUser={user}
        onAuthenticated={(u) => {
          setUser(u);
          setAuthStatus((prev) => ({ ...prev, hasCoordinator: true }));
          if (activeMissionId) loadMissionData(activeMissionId);
        }}
        onSignOut={() => {
          setUser(null);
          if (activeMissionId) loadMissionData(activeMissionId);
        }}
      />
    </div>
  );
}
