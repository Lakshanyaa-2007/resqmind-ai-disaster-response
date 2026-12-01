import React, { useState } from 'react';
import { ArrowRight, Layers, Play, Plus } from 'lucide-react';
import { api, type MissionOverviewResponse } from '../api/client';
import type { AuthUser, Mission } from '../types/resqmind';

interface OverviewViewProps {
  overview: MissionOverviewResponse;
  user: AuthUser | null;
  runningAgents: boolean;
  onRunAgents: () => void;
  onNavigate: (tab: string) => void;
  onRequireAuth: () => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  overview,
  user,
  runningAgents,
  onRunAgents,
  onNavigate,
  onRequireAuth,
}) => {
  const {
    mission,
    assets,
    detections,
    damageAssessments,
    sosReports,
    priorityAssessments,
    rescueTeams,
    responsePlans,
    georefAccuracy,
    agentMessages,
  } = overview;

  const highPriorityCount = priorityAssessments.filter(
    (p) => (p.manualOverrideScore ?? p.totalScore) >= 55,
  ).length;
  const availableTeamsCount = rescueTeams.filter((t) => t.availability === 'available').length;
  const pendingPlans = responsePlans.filter((p) => p.approvalStatus === 'pending').length;

  return (
    <div className="space-y-6">
      {mission.isDemo && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <div>
            <span className="font-semibold">Demonstration Mission Active</span>
            <span className="mx-2 text-amber-400">·</span>
            <span>
              Chennai Monsoon Flood scenario uses synthetic UAV/satellite imagery and simulated rescue teams for workflow demonstration, not live emergency telemetry.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('map')}
            className="whitespace-nowrap shrink-0 text-xs font-semibold text-amber-900 underline hover:text-amber-700"
          >
            Inspect Chennai Map
          </button>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Mission Assets</div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">{assets.length}</div>
          <div className="mt-1 text-xs text-slate-500">
            {assets.filter((a) => a.fileType === 'image').length} images ·{' '}
            {assets.filter((a) => a.fileType === 'video').length} videos
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Total Detections</div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">{detections.length}</div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {georefAccuracy.georeferencedPercentage}% georeferenced
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Assessed Zones</div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
            {damageAssessments.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {damageAssessments.filter((d) => d.severity === 'Critical' || d.severity === 'High').length} high/critical
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Citizen SOS Alerts</div>
          <div className="mt-1.5 text-2xl font-bold text-orange-600 tabular-nums">
            {sosReports.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {sosReports.filter((s) => s.status === 'received').length} awaiting triage
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">High-Priority Sectors</div>
          <div className="mt-1.5 text-2xl font-bold text-red-600 tabular-nums">
            {highPriorityCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">Priority score &ge; 55</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Rescue Availability</div>
          <div className="mt-1.5 text-2xl font-bold text-emerald-700 tabular-nums">
            {availableTeamsCount}/{rescueTeams.length}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {pendingPlans} plans pending review
          </div>
        </div>
      </div>

      {/* Main Split: Priority Rankings + Latest Recommendations */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Agent 4 · Emergency Priority Rankings
              </h2>
              <p className="text-xs text-slate-500">
                Deterministic weights: Damage 35% · Affected People 30% · Accessibility 20% · Infrastructure 15%
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('rescue')}
              className="whitespace-nowrap shrink-0 text-xs font-semibold text-orange-600 hover:underline"
            >
              Inspect & Override
            </button>
          </div>

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs text-slate-500">
                  <th className="py-2 font-medium">Zone</th>
                  <th className="py-2 font-medium">Severity</th>
                  <th className="py-2 font-medium text-right">Score</th>
                  <th className="py-2 font-medium">Confidence</th>
                  <th className="py-2 font-medium">Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {priorityAssessments.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                      No priority rankings computed yet. Run the 5-Agent Pipeline to evaluate uploaded imagery and SOS reports.
                    </td>
                  </tr>
                ) : (
                  priorityAssessments.map((p) => {
                    const effectiveScore = p.manualOverrideScore ?? p.totalScore;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-3 font-medium text-slate-900">{p.zoneName}</td>
                        <td className="py-2.5 pr-3 text-xs font-semibold">
                          <span
                            className={
                              p.priorityCategory === 'Critical'
                                ? 'text-red-600'
                                : p.priorityCategory === 'High'
                                  ? 'text-orange-600'
                                  : 'text-slate-700'
                            }
                          >
                            {p.priorityCategory}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {effectiveScore}
                          {p.manualOverrideScore !== null ? ' (ovr)' : ''}
                        </td>
                        <td className="py-2.5 pr-3 text-xs text-slate-600">{p.confidenceLevel}</td>
                        <td className="max-w-xs truncate py-2.5 text-xs text-slate-600" title={p.rationale}>
                          {p.rationale}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Agent 5 · Latest Response Plans
              </h2>
              <p className="text-xs text-slate-500">
                Simulated team allocations & verified road routes
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('rescue')}
              className="whitespace-nowrap shrink-0 text-xs font-semibold text-orange-600 hover:underline"
            >
              Review All
            </button>
          </div>

          <div className="mt-3 divide-y divide-slate-100">
            {responsePlans.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                No rescue response plans generated yet.
              </div>
            ) : (
              responsePlans.slice(0, 4).map((plan) => (
                <div key={plan.id} className="py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{plan.zoneName}</span>
                    <span
                      className={`text-xs font-semibold ${
                        plan.approvalStatus === 'approved'
                          ? 'text-emerald-700'
                          : plan.approvalStatus === 'rejected'
                            ? 'text-red-600'
                            : 'text-amber-700'
                      }`}
                    >
                      {plan.approvalStatus.toUpperCase()}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-600">
                    {plan.teamName} · {plan.roadStatus}
                    {plan.routeDistanceKm !== null ? ` · ${plan.routeDistanceKm} km` : ''}
                  </div>
                  <div className="mt-1 truncate text-xs text-slate-500" title={plan.routeSummary}>
                    Route: {plan.routeSummary}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* 5-Agent Workflow & Structured JSON Exchange Log */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Multi-Agent Coordination Pipeline
            </h2>
            <p className="text-xs text-slate-500">
              End-to-end execution across Image Intelligence, Damage Assessment, Georeferencing, Prioritisation, and Response Planning
            </p>
          </div>
          {user && (user.role === 'coordinator' || user.role === 'analyst') ? (
            <button
              type="button"
              onClick={onRunAgents}
              disabled={runningAgents}
              className="inline-flex items-center gap-2 rounded-lg bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              {runningAgents ? 'Running 5-Agent Pipeline...' : 'Run 5-Agent Pipeline'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onRequireAuth}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Sign In to Run Agents
            </button>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-5">
          {[
            { step: 'Agent 1', title: 'Image Intelligence', desc: `${detections.length} objects detected across imagery & frames` },
            { step: 'Agent 2', title: 'Damage Assessment', desc: `${damageAssessments.length} severity evaluations (multi-temporal)` },
            { step: 'Agent 3', title: 'Geospatial Intel', desc: `${georefAccuracy.georeferencedCount} georeferenced · ${overview.connectivity.blockedOrFloodedEdges} blocked links` },
            { step: 'Agent 4', title: 'Prioritisation', desc: `${priorityAssessments.length} ranked zones (35/30/20/15 model)` },
            { step: 'Agent 5', title: 'Response Planning', desc: `${responsePlans.length} team & route plans drafted` },
          ].map((a) => (
            <div key={a.step} className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex items-center justify-between text-xs font-semibold text-orange-600">
                <span>{a.step}</span>
                <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
              </div>
              <div className="mt-1 text-sm font-semibold text-slate-900">{a.title}</div>
              <div className="mt-1 text-xs text-slate-600">{a.desc}</div>
            </div>
          ))}
        </div>

        {agentMessages.length > 0 && (
          <div className="mt-4 border-t border-slate-100 pt-3">
            <div className="mb-2 text-xs font-semibold text-slate-700">
              Recent Inter-Agent Structured JSON Handoffs
            </div>
            <div className="space-y-1.5 font-mono text-xs">
              {agentMessages.slice(0, 5).map((m) => (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-100 bg-slate-50 px-3 py-1.5 text-slate-700"
                >
                  <span>
                    {m.fromAgent} &rarr; {m.toAgent}
                  </span>
                  <span className="text-slate-500">
                    {JSON.stringify(m.payload)} · {m.processingMs} ms
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface MissionManagementViewProps {
  missions: Mission[];
  activeMissionId: string;
  overview: MissionOverviewResponse;
  user: AuthUser | null;
  onSelectMission: (id: string) => void;
  onMissionCreated: (mission: Mission) => void;
  onRequireAuth: () => void;
}

export const MissionManagementView: React.FC<MissionManagementViewProps> = ({
  missions,
  activeMissionId,
  overview,
  user,
  onSelectMission,
  onMissionCreated,
  onRequireAuth,
}) => {
  const [title, setTitle] = useState('');
  const [disasterType, setDisasterType] = useState('Urban Flood');
  const [region, setRegion] = useState('Chennai Metropolitan Region');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const res = await api.createMission({ title, disasterType, region });
      setTitle('');
      onMissionCreated(res.mission);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create mission.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
          <h2 className="text-base font-semibold text-slate-900">Disaster Missions</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Select a mission to inspect multi-source imagery, telemetry, detections, and response plans together.
          </p>

          <div className="mt-4 divide-y divide-slate-100">
            {missions.map((m) => {
              const isSelected = m.id === activeMissionId;
              return (
                <div
                  key={m.id}
                  className={`flex flex-wrap items-center justify-between gap-3 py-3.5 ${
                    isSelected ? 'bg-slate-50 -mx-2 px-2 rounded-lg' : ''
                  }`}
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{m.title}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {m.disasterType} · {m.region} · {m.isDemo ? 'Synthetic Demo Data' : 'Field Mission'} · Status: {m.status}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectMission(m.id)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                      isSelected
                        ? 'bg-slate-900 text-white'
                        : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {isSelected ? 'Active Mission' : 'Switch Mission'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
          <h2 className="text-base font-semibold text-slate-900">Create New Mission</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Group satellite imagery, UAV feeds, GNSS metadata, and SOS reports under one coordinated mission.
          </p>

          {!user || (user.role !== 'coordinator' && user.role !== 'analyst') ? (
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
              Sign in as a coordinator or analyst to create new disaster missions.
              <div className="mt-3">
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="rounded-lg bg-slate-900 px-3.5 py-2 font-semibold text-white hover:bg-slate-800"
                >
                  Sign In
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleCreate} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Mission Title</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. North Chennai Cyclone Surge Assessment"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Disaster Type</label>
                <select
                  value={disasterType}
                  onChange={(e) => setDisasterType(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                >
                  <option value="Urban Flood">Urban Flood</option>
                  <option value="Cyclone Surge">Cyclone Surge</option>
                  <option value="Structural Collapse">Structural Collapse</option>
                  <option value="Landslide">Landslide</option>
                  <option value="Industrial Fire">Industrial Fire</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Target Region</label>
                <input
                  type="text"
                  required
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>
              {error && <p className="text-xs font-medium text-red-600">{error}</p>}
              <button
                type="submit"
                disabled={creating}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-orange-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {creating ? 'Creating Mission...' : 'Create Disaster Mission'}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Multi-Source & Multi-Temporal Provenance Matrix */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Layers className="h-4 w-4 text-slate-600" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Multi-Source & Multi-Temporal Intelligence Inventory
            </h2>
            <p className="text-xs text-slate-500">
              Clearly distinguishes direct observations, citizen reports, AI predictions, and verified geographic datasets
            </p>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-500">
                <th className="py-2 font-medium">File ID</th>
                <th className="py-2 font-medium">Source Name</th>
                <th className="py-2 font-medium">Type</th>
                <th className="py-2 font-medium">Temporal Phase</th>
                <th className="py-2 font-medium">GNSS / Camera</th>
                <th className="py-2 font-medium">Status</th>
                <th className="py-2 font-medium text-right">Uploaded</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.assets.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-3 font-mono font-medium text-slate-800">{a.fileId}</td>
                  <td className="py-2.5 pr-3 font-medium text-slate-900">{a.originalName}</td>
                  <td className="py-2.5 pr-3 text-slate-600">{a.sourceType}</td>
                  <td className="py-2.5 pr-3 text-slate-600">{a.temporalPhase}</td>
                  <td className="py-2.5 pr-3 font-mono text-slate-600 tabular-nums">
                    {a.metadata.lat != null && a.metadata.lng != null
                      ? `${a.metadata.lat.toFixed(4)}, ${a.metadata.lng.toFixed(4)}${a.metadata.altM ? ` · ${a.metadata.altM}m` : ' · No Alt'}`
                      : 'No GNSS metadata'}
                  </td>
                  <td className="py-2.5 pr-3 font-medium text-slate-700">{a.processingStatus}</td>
                  <td className="py-2.5 text-right font-mono text-slate-500 tabular-nums">
                    {new Date(a.uploadedAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
