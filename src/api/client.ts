import type {
  AuditLog,
  AuthBootstrapStatus,
  AuthUser,
  DamageAssessment,
  DetectionRecord,
  EdgeInferenceConfig,
  GeorefAccuracyMetrics,
  MediaAsset,
  Mission,
  PriorityAssessment,
  RescueTeam,
  ResponsePlan,
  RoadEdge,
  RoadNode,
  SosReport,
} from '../types/resqmind';

export interface MissionOverviewResponse {
  mission: Mission;
  assets: MediaAsset[];
  detections: DetectionRecord[];
  damageAssessments: DamageAssessment[];
  sosReports: SosReport[];
  priorityAssessments: PriorityAssessment[];
  rescueTeams: RescueTeam[];
  responsePlans: ResponsePlan[];
  roadNodes: RoadNode[];
  roadEdges: RoadEdge[];
  connectivity: {
    totalEdges: number;
    accessibleEdges: number;
    blockedOrFloodedEdges: number;
    unknownEdges: number;
    isolatedNodes: string[];
  };
  georefAccuracy: GeorefAccuracyMetrics;
  agentMessages: Array<{
    id: string;
    fromAgent: string;
    toAgent: string;
    payload: Record<string, unknown>;
    processingMs: number;
    createdAt: string;
  }>;
}

class ApiClient {
  private token: string | null = null;

  setToken(token: string | null) {
    this.token = token;
  }

  getToken(): string | null {
    return this.token;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { ...extra };
    if (this.token) {
      h['Authorization'] = `Bearer ${this.token}`;
    }
    return h;
  }

  async request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(url, {
      ...init,
      headers: this.headers((init.headers as Record<string, string>) || {}),
    });
    const text = await res.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text };
    }
    if (!res.ok) {
      const msg = (data as { error?: string })?.error || `Request failed (${res.status})`;
      throw new Error(msg);
    }
    return data as T;
  }

  getAuthStatus() {
    return this.request<AuthBootstrapStatus & { user: AuthUser | null }>('/api/auth/status');
  }

  bootstrapCoordinator(body: { name: string; email: string; password: string }) {
    return this.request<{ token: string; user: AuthUser }>('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  login(body: { email: string; password: string }) {
    return this.request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  createUser(body: { name: string; email: string; password: string; role: 'analyst' | 'viewer' }) {
    return this.request<{ id: string; email: string; name: string; role: string }>('/api/auth/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  getMissions() {
    return this.request<{ missions: Mission[] }>('/api/missions');
  }

  createMission(body: { title: string; disasterType: string; region: string }) {
    return this.request<{ mission: Mission }>('/api/missions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  getMissionOverview(missionId: string) {
    return this.request<MissionOverviewResponse>(`/api/missions/${encodeURIComponent(missionId)}/overview`);
  }

  uploadAsset(missionId: string, formData: FormData) {
    return this.request<{ asset: MediaAsset }>(`/api/missions/${encodeURIComponent(missionId)}/uploads`, {
      method: 'POST',
      body: formData,
    });
  }

  runAgents(missionId: string) {
    return this.request<{
      result: {
        detectionsCreated: number;
        assessmentsCreated: number;
        prioritiesCreated: number;
        plansCreated: number;
        processingTimeMs: number;
        errors: string[];
      };
    }>(`/api/missions/${encodeURIComponent(missionId)}/run-agents`, {
      method: 'POST',
    });
  }

  processVideo(missionId: string, assetId: string) {
    return this.request<{ framesProcessed: number; detectionsCount: number; durationSec: number }>(
      `/api/missions/${encodeURIComponent(missionId)}/assets/${encodeURIComponent(assetId)}/process-video`,
      { method: 'POST' },
    );
  }

  correctGeoref(
    detectionId: string,
    body: { lat: number; lng: number; groundTruthLat?: number | null; groundTruthLng?: number | null },
  ) {
    return this.request<{ ok: boolean; positionalErrorM: number | null }>(
      `/api/detections/${encodeURIComponent(detectionId)}/georef`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  updateRoadEdge(
    missionId: string,
    edgeId: string,
    body: { status: RoadEdge['status']; evidenceSource: string },
  ) {
    return this.request<{ ok: boolean }>(
      `/api/missions/${encodeURIComponent(missionId)}/road-edges/${encodeURIComponent(edgeId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
  }

  computeRoute(missionId: string, fromNode: string, toNode: string, allowUnknown = true) {
    return this.request<{
      route: {
        reachable: boolean;
        pathNodeIds: string[];
        pathNodeNames: string[];
        pathCoords: [number, number][];
        roadNames: string[];
        totalDistanceKm: number | null;
        roadStatus: string;
        usesUnknownSegments: boolean;
        notes: string;
      };
      nearbyHospitals: Array<{ node: RoadNode; distanceKm: number }>;
    }>(
      `/api/missions/${encodeURIComponent(missionId)}/route?fromNode=${encodeURIComponent(fromNode)}&toNode=${encodeURIComponent(toNode)}&allowUnknown=${allowUnknown}`,
    );
  }

  overridePriority(priorityId: string, body: { overrideScore: number; reason: string }) {
    return this.request<{ ok: boolean }>(`/api/priorities/${encodeURIComponent(priorityId)}/override`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  decideResponsePlan(
    planId: string,
    body: { approvalStatus: 'approved' | 'rejected' | 'modified'; coordinatorNotes?: string; teamId?: string },
  ) {
    return this.request<{ ok: boolean }>(`/api/response-plans/${encodeURIComponent(planId)}/decision`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  updateRescueTeam(
    teamRowId: string,
    body: { availability: RescueTeam['availability']; currentAssignment?: string | null },
  ) {
    return this.request<{ ok: boolean }>(`/api/rescue-teams/${encodeURIComponent(teamRowId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  submitSos(formData: FormData) {
    return this.request<{
      incidentId: string;
      status: string;
      createdAt: string;
      disclaimer: string;
    }>('/api/sos', {
      method: 'POST',
      body: formData,
    });
  }

  checkSosStatus(incidentId: string) {
    return this.request<{
      incidentId: string;
      category: string;
      status: string;
      locationSource: string;
      approximateArea: string;
      createdAt: string;
    }>(`/api/sos/status/${encodeURIComponent(incidentId)}`);
  }

  updateSosStatus(sosId: string, status: SosReport['status']) {
    return this.request<{ ok: boolean }>(`/api/sos/${encodeURIComponent(sosId)}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
  }

  getEdgeConfig() {
    return this.request<{ edgeConfig: EdgeInferenceConfig }>('/api/edge-config');
  }

  updateEdgeConfig(cfg: Partial<EdgeInferenceConfig>) {
    return this.request<{ edgeConfig: EdgeInferenceConfig }>('/api/edge-config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cfg),
    });
  }

  getAuditLogs() {
    return this.request<{ logs: AuditLog[] }>('/api/audit-logs');
  }
}

export const api = new ApiClient();
