export type UserRole = 'coordinator' | 'analyst' | 'viewer';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthBootstrapStatus {
  hasCoordinator: boolean;
  envPasscodeActive: boolean;
}

export type DisasterSeverity =
  | 'Critical'
  | 'High'
  | 'Moderate'
  | 'Low'
  | 'Insufficient evidence';

export type TemporalPhase = 'before' | 'after' | 'single';

export type MediaSourceType =
  | 'satellite_image'
  | 'uav_image'
  | 'uav_video'
  | 'gnss_metadata'
  | 'geo_dataset';

export type ProcessingStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface Mission {
  id: string;
  title: string;
  disasterType: string;
  region: string;
  status: 'active' | 'monitoring' | 'closed';
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CameraMetadata {
  lat?: number | null;
  lng?: number | null;
  altM?: number | null;
  focalLengthMm?: number | null;
  sensorWidthMm?: number | null;
  fovDeg?: number | null;
  yawDeg?: number | null;
  pitchDeg?: number | null;
  gpsAccuracyM?: number | null;
  cameraModel?: string | null;
  capturedAt?: string | null;
  sourceLabel?: string | null;
  isSyntheticDemo?: boolean;
}

export interface MediaAsset {
  id: string;
  missionId: string;
  fileId: string;
  filename: string;
  originalName: string;
  fileType: 'image' | 'video' | 'csv' | 'geojson' | 'json';
  mimeType: string;
  sourceType: MediaSourceType;
  temporalPhase: TemporalPhase;
  disasterType: string;
  fileSize: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  metadata: CameraMetadata;
  processingStatus: ProcessingStatus;
  hasAnnotatedImage: boolean;
  hasAnnotatedVideo: boolean;
  uploadedAt: string;
}

export interface BoundingBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type GeorefStatus =
  | 'georeferenced'
  | 'approximate'
  | 'manual_corrected'
  | 'insufficient_metadata';

export interface DetectionRecord {
  id: string;
  missionId: string;
  assetId: string;
  objectClass: string;
  bbox: BoundingBox;
  confidence: number;
  uncertain: boolean;
  trackId: string | null;
  frameNumber: number | null;
  videoTimestampSec: number | null;
  lat: number | null;
  lng: number | null;
  altM: number | null;
  georefStatus: GeorefStatus;
  georefMethod: string | null;
  positionalUncertaintyM: number | null;
  groundTruthLat: number | null;
  groundTruthLng: number | null;
  positionalErrorM: number | null;
  correctedBy: string | null;
  observationSource: 'direct_observation' | 'ai_prediction';
  createdAt: string;
}

export interface DamageAssessment {
  id: string;
  missionId: string;
  assetId: string;
  beforeAssetId: string | null;
  zoneName: string;
  disasterCategory: string;
  affectedInfrastructure: string[];
  severity: DisasterSeverity;
  supportingEvidence: string;
  confidence: number;
  uncertainFindings: string[];
  recommendedVerification: string;
  multiTemporalNotes: string | null;
  createdAt: string;
}

export interface SosReport {
  id: string;
  incidentId: string;
  missionId: string | null;
  category: string;
  description: string;
  peopleAffected: number | null;
  lat: number | null;
  lng: number | null;
  locationSource: 'gps' | 'manual';
  manualLandmark: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  consentGiven: boolean;
  hasPhoto: boolean;
  voiceTranscript: string | null;
  status: 'received' | 'triaged' | 'assigned' | 'resolved';
  createdAt: string;
}

export interface PriorityBreakdown {
  damageSeverityComponent: number;
  affectedPeopleComponent: number;
  accessibilityRiskComponent: number;
  infrastructureImpactComponent: number;
}

export interface PriorityAssessment {
  id: string;
  missionId: string;
  zoneName: string;
  lat: number | null;
  lng: number | null;
  damageScore: number;
  peopleScore: number;
  accessibilityScore: number;
  infrastructureScore: number;
  totalScore: number;
  priorityCategory: 'Critical' | 'High' | 'Moderate' | 'Low';
  contributingFactors: PriorityBreakdown;
  supportingEvidence: string;
  confidenceLevel: 'High' | 'Medium' | 'Low';
  missingDataNotes: string[];
  rationale: string;
  manualOverrideScore: number | null;
  overrideReason: string | null;
  overriddenBy: string | null;
  createdAt: string;
}

export interface RescueTeam {
  id: string;
  teamId: string;
  teamName: string;
  specialisation: string;
  capacity: number;
  availability: 'available' | 'staged' | 'deployed';
  operatingArea: string;
  currentAssignment: string | null;
  baseLat: number;
  baseLng: number;
  resources: {
    vehicles: string[];
    equipment: string[];
    medicalSupplies: string;
    foodWaterUnits: number;
  };
  isSimulated: boolean;
}

export interface ResponsePlan {
  id: string;
  missionId: string;
  priorityId: string;
  zoneName: string;
  teamId: string;
  teamName: string;
  routeSummary: string;
  routePathCoords: [number, number][];
  routeDistanceKm: number | null;
  roadStatus: 'accessible' | 'partial_detour' | 'blocked_isolated' | 'unknown';
  accessibilityNotes: string;
  recommendedResources: string[];
  rationale: string;
  approvalStatus: 'pending' | 'approved' | 'rejected' | 'modified';
  coordinatorNotes: string | null;
  decidedBy: string | null;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface RoadNode {
  id: string;
  name: string;
  lat: number;
  lng: number;
  kind: 'locality' | 'junction' | 'hospital' | 'shelter' | 'rescue_base';
}

export interface RoadEdge {
  id: string;
  from: string;
  to: string;
  roadName: string;
  distanceKm: number;
  status: 'accessible' | 'blocked' | 'flooded' | 'unknown';
  evidenceSource: string;
}

export interface EdgeInferenceConfig {
  inferenceSize: 640 | 960 | 1280;
  confidenceThreshold: number;
  batchSize: number;
  videoSampleFps: number;
  maxVideoFrames: number;
  computeDevice: 'cpu';
  modelBackend: 'gemini-4-hydrogen-multimodal' | 'yolo-python-extension';
  pythonServiceConfigured: boolean;
}

export interface GeorefAccuracyMetrics {
  totalDetections: number;
  georeferencedCount: number;
  insufficientMetadataCount: number;
  georeferencedPercentage: number;
  groundTruthSampleCount: number;
  meanPositionalErrorM: number | null;
  targetErrorM: number;
  meetsTarget: boolean | null;
}
