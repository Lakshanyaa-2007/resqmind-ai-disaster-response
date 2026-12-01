import React, { useState } from 'react';
import { Check, Edit3, X } from 'lucide-react';
import { api, type MissionOverviewResponse } from '../api/client';
import type { AuthUser, PriorityAssessment, RescueTeam, ResponsePlan, SosReport } from '../types/resqmind';

interface RescueCoordinationViewProps {
  overview: MissionOverviewResponse;
  user: AuthUser | null;
  onUpdated: () => void;
  onRequireAuth: () => void;
}

export const RescueCoordinationView: React.FC<RescueCoordinationViewProps> = ({
  overview,
  user,
  onUpdated,
  onRequireAuth,
}) => {
  const isCoordinator = user?.role === 'coordinator';
  const canTriageSos = Boolean(user && (user.role === 'coordinator' || user.role === 'analyst'));

  const [overrideTarget, setOverrideTarget] = useState<PriorityAssessment | null>(null);
  const [overrideScore, setOverrideScore] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [planNotes, setPlanNotes] = useState<Record<string, string>>({});
  const [planTeamOverride, setPlanTeamOverride] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  const submitOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideTarget) return;
    setFeedback(null);
    try {
      await api.overridePriority(overrideTarget.id, {
        overrideScore: Number(overrideScore),
        reason: overrideReason,
      });
      setFeedback(`Priority override audited for ${overrideTarget.zoneName}.`);
      setOverrideTarget(null);
      setOverrideScore('');
      setOverrideReason('');
      onUpdated();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Override failed.');
    }
  };

  const handlePlanDecision = async (
    plan: ResponsePlan,
    decision: 'approved' | 'rejected' | 'modified',
  ) => {
    if (!isCoordinator) {
      onRequireAuth();
      return;
    }
    setFeedback(null);
    try {
      await api.decideResponsePlan(plan.id, {
        approvalStatus: decision,
        coordinatorNotes: planNotes[plan.id] || undefined,
        teamId: planTeamOverride[plan.id] || plan.teamId,
      });
      setFeedback(`Response plan for ${plan.zoneName} marked as ${decision} (simulated dispatch).`);
      onUpdated();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to record decision.');
    }
  };

  const handleSosStatus = async (sos: SosReport, status: SosReport['status']) => {
    if (!canTriageSos) {
      onRequireAuth();
      return;
    }
    try {
      await api.updateSosStatus(sos.id, status);
      onUpdated();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to update SOS status.');
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-800">
          {feedback}
        </div>
      )}

      {/* Priority Assessment Breakdown + Manual Override */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Agent 4 · Deterministic Priority Engine Breakdown
            </h2>
            <p className="text-xs text-slate-500">
              Weighted formula: 35% Damage Severity + 30% Affected People + 20% Accessibility Risk + 15% Critical Infrastructure.
            </p>
          </div>
          {!isCoordinator && (
            <button
              type="button"
              onClick={onRequireAuth}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
            >
              Coordinator Sign In to Override / Approve
            </button>
          )}
        </div>

        {overrideTarget && (
          <form onSubmit={submitOverride} className="mt-4 rounded-lg border border-orange-200 bg-orange-50/40 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">
                Adjust Priority Score · {overrideTarget.zoneName} (Current: {overrideTarget.totalScore})
              </span>
              <button type="button" onClick={() => setOverrideTarget(null)} className="text-xs text-slate-500">
                Cancel
              </button>
            </div>
            <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-4">
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                required
                placeholder="New Score (0-100)"
                value={overrideScore}
                onChange={(e) => setOverrideScore(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
              />
              <input
                type="text"
                required
                minLength={4}
                placeholder="Mandatory coordinator justification for audit log"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs sm:col-span-2"
              />
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Save Override
              </button>
            </div>
          </form>
        )}

        <div className="mt-4 space-y-3">
          {overview.priorityAssessments.map((p) => (
            <div key={p.id} className="rounded-lg border border-slate-200 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {p.zoneName} · {p.priorityCategory} Priority
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    Confidence: {p.confidenceLevel} · Evidence: {p.supportingEvidence}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right font-mono tabular-nums">
                    <div className="text-lg font-bold text-slate-900">
                      {p.manualOverrideScore ?? p.totalScore}/100
                    </div>
                    {p.manualOverrideScore !== null && (
                      <div className="text-[11px] text-orange-700">
                        Overridden from {p.totalScore} by {p.overriddenBy}
                      </div>
                    )}
                  </div>
                  {isCoordinator && (
                    <button
                      type="button"
                      onClick={() => {
                        setOverrideTarget(p);
                        setOverrideScore(String(p.manualOverrideScore ?? p.totalScore));
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Edit3 className="h-3 w-3" />
                      Adjust
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4 font-mono tabular-nums">
                <div className="rounded bg-slate-50 px-2.5 py-1.5 text-slate-700">
                  Damage (35%): {p.contributingFactors.damageSeverityComponent}
                </div>
                <div className="rounded bg-slate-50 px-2.5 py-1.5 text-slate-700">
                  People (30%): {p.contributingFactors.affectedPeopleComponent}
                </div>
                <div className="rounded bg-slate-50 px-2.5 py-1.5 text-slate-700">
                  Access (20%): {p.contributingFactors.accessibilityRiskComponent}
                </div>
                <div className="rounded bg-slate-50 px-2.5 py-1.5 text-slate-700">
                  Infra (15%): {p.contributingFactors.infrastructureImpactComponent}
                </div>
              </div>

              {p.missingDataNotes.length > 0 && (
                <div className="mt-2 text-xs text-amber-800">
                  Data Gaps Noted: {p.missingDataNotes.join(' ')}
                </div>
              )}
              {p.overrideReason && (
                <div className="mt-1 text-xs text-slate-600">
                  Override Reason: {p.overrideReason}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Agent 5 Response Plan Approvals */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">
          Agent 5 · Rescue Response Recommendations (Simulated Resources)
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          All resources are simulated; plans require explicit coordinator approval and never dispatch real emergency personnel automatically.
        </p>

        <div className="mt-4 space-y-4">
          {overview.responsePlans.map((plan) => (
            <div key={plan.id} className="rounded-lg border border-slate-200 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                <div>
                  <span className="text-sm font-semibold text-slate-900">{plan.zoneName}</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span className="text-xs font-medium text-slate-700">{plan.teamName}</span>
                </div>
                <span
                  className={`text-xs font-bold uppercase ${
                    plan.approvalStatus === 'approved'
                      ? 'text-emerald-700'
                      : plan.approvalStatus === 'rejected'
                        ? 'text-red-600'
                        : 'text-amber-700'
                  }`}
                >
                  {plan.approvalStatus}
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-1 gap-3 md:grid-cols-2 text-xs">
                <div className="space-y-1 text-slate-600">
                  <div>
                    <span className="font-semibold text-slate-800">Route:</span> {plan.routeSummary}
                  </div>
                  <div>
                    <span className="font-semibold text-slate-800">Road Status:</span> {plan.roadStatus}
                    {plan.routeDistanceKm !== null ? ` (${plan.routeDistanceKm} km)` : ''} — {plan.accessibilityNotes}
                  </div>
                  <div>
                    <span className="font-semibold text-slate-800">Resources:</span>{' '}
                    {plan.recommendedResources.join(', ')}
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="text-slate-600">{plan.rationale}</p>
                  {isCoordinator && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <select
                        value={planTeamOverride[plan.id] ?? plan.teamId}
                        onChange={(e) =>
                          setPlanTeamOverride((prev) => ({ ...prev, [plan.id]: e.target.value }))
                        }
                        className="rounded border border-slate-200 px-2 py-1 text-xs"
                      >
                        {overview.rescueTeams.map((t) => (
                          <option key={t.teamId} value={t.teamId}>
                            {t.teamName} ({t.availability})
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        placeholder="Coordinator notes (optional)"
                        value={planNotes[plan.id] ?? ''}
                        onChange={(e) =>
                          setPlanNotes((prev) => ({ ...prev, [plan.id]: e.target.value }))
                        }
                        className="flex-1 min-w-[160px] rounded border border-slate-200 px-2.5 py-1 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handlePlanDecision(plan, 'approved')}
                        className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        <Check className="h-3 w-3" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePlanDecision(plan, 'modified')}
                        className="rounded bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Modify
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePlanDecision(plan, 'rejected')}
                        className="inline-flex items-center gap-1 rounded border border-red-200 px-2.5 py-1 text-xs font-semibold text-red-600 hover:bg-red-50"
                      >
                        <X className="h-3 w-3" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Coordinator SOS Triage Inbox */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">Citizen SOS Triage Queue</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Citizen contact details are restricted to signed-in coordinators and analysts.
        </p>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-500">
                <th className="py-2 font-medium">Incident ID</th>
                <th className="py-2 font-medium">Category</th>
                <th className="py-2 font-medium">Location / Landmark</th>
                <th className="py-2 font-medium text-right">People</th>
                <th className="py-2 font-medium">Description</th>
                <th className="py-2 font-medium">Contact (Protected)</th>
                <th className="py-2 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.sosReports.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900">{s.incidentId}</td>
                  <td className="py-2.5 pr-3 font-medium text-slate-800">{s.category}</td>
                  <td className="py-2.5 pr-3 text-slate-600">
                    {s.manualLandmark ?? (s.lat !== null ? `${s.lat.toFixed(4)}, ${s.lng?.toFixed(4)}` : 'Unknown')}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                    {s.peopleAffected ?? '—'}
                  </td>
                  <td className="max-w-xs py-2.5 pr-3 text-slate-600">{s.description}</td>
                  <td className="py-2.5 pr-3 text-slate-600">
                    {canTriageSos
                      ? s.consentGiven
                        ? `${s.contactName ?? 'Consented'} (${s.contactPhone ?? 'No phone'})`
                        : 'No contact consent'
                      : 'Sign in required'}
                  </td>
                  <td className="py-2.5 text-right">
                    <select
                      value={s.status}
                      onChange={(e) => handleSosStatus(s, e.target.value as SosReport['status'])}
                      className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium"
                    >
                      <option value="received">received</option>
                      <option value="triaged">triaged</option>
                      <option value="assigned">assigned</option>
                      <option value="resolved">resolved</option>
                    </select>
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

interface ResourcePlanningViewProps {
  teams: RescueTeam[];
  user: AuthUser | null;
  onUpdated: () => void;
  onRequireAuth: () => void;
}

export const ResourcePlanningView: React.FC<ResourcePlanningViewProps> = ({
  teams,
  user,
  onUpdated,
  onRequireAuth,
}) => {
  const isCoordinator = user?.role === 'coordinator';

  const changeAvailability = async (team: RescueTeam, availability: RescueTeam['availability']) => {
    if (!isCoordinator) {
      onRequireAuth();
      return;
    }
    await api.updateRescueTeam(team.id, {
      availability,
      currentAssignment: availability === 'available' ? null : team.currentAssignment,
    });
    onUpdated();
  };

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
        <strong>Simulated Resources Notice:</strong> All rescue units, vehicles, medical packs, and food/water supplies listed below are simulated planning assets for coordination prototyping.
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {teams.map((t) => (
          <div key={t.id} className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <div className="text-sm font-semibold text-slate-900">{t.teamName}</div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {t.teamId} · {t.specialisation} · Capacity: {t.capacity} personnel
                </div>
              </div>
              <select
                value={t.availability}
                onChange={(e) => changeAvailability(t, e.target.value as RescueTeam['availability'])}
                className={`rounded border px-2.5 py-1 text-xs font-semibold ${
                  t.availability === 'available'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : t.availability === 'staged'
                      ? 'border-amber-300 bg-amber-50 text-amber-800'
                      : 'border-slate-300 bg-slate-100 text-slate-700'
                }`}
              >
                <option value="available">available</option>
                <option value="staged">staged</option>
                <option value="deployed">deployed</option>
              </select>
            </div>

            <div className="mt-3 space-y-1.5 text-xs text-slate-600">
              <div>
                <span className="font-semibold text-slate-800">Operating Area:</span> {t.operatingArea}
              </div>
              <div>
                <span className="font-semibold text-slate-800">Current Assignment:</span>{' '}
                {t.currentAssignment ?? 'Standby at staging base'}
              </div>
              <div>
                <span className="font-semibold text-slate-800">Emergency Vehicles:</span>{' '}
                {t.resources.vehicles.join(', ')}
              </div>
              <div>
                <span className="font-semibold text-slate-800">Rescue Equipment:</span>{' '}
                {t.resources.equipment.join(', ')}
              </div>
              <div>
                <span className="font-semibold text-slate-800">Medical & Relief Supplies:</span>{' '}
                {t.resources.medicalSupplies} · <span className="font-mono tabular-nums">{t.resources.foodWaterUnits}</span> food/water kits
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
