import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import express, { type Express, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type {
  CameraMetadata,
  DetectionRecord,
  EdgeInferenceConfig,
  MediaAsset,
} from '../src/types/resqmind.ts';
import { writeAuditLog } from './db.ts';
import {
  attachAuthUser,
  createRateLimiter,
  hasCoordinatorAccount,
  hashPassword,
  isEnvPasscodeConfigured,
  issueSessionToken,
  requireRole,
  resolveSafePath,
  sanitizeUntrustedText,
  validateMagicBytes,
  verifyPassword,
  type AuthenticatedRequest,
} from './security.ts';
import { runFullAgentPipeline } from './services/agents.ts';
import {
  DEFAULT_EDGE_CONFIG,
  extractImageMetadataAndExif,
  GeminiVisionClient,
  normalizedBoxToPixelBox,
  probeVideoFile,
  processVideoWithDetections,
  type MultimodalVisionClient,
} from './services/cvPipeline.ts';
import { generateValidatedDetectionsCsv, generateValidatedDetectionsGeoJson } from './services/exports.ts';
import {
  estimateDetectionGroundLocation,
  evaluateGeorefAccuracy,
  haversineDistanceMeters,
} from './services/georeferencing.ts';
import {
  analyseGraphConnectivity,
  buildMissionEdges,
  CHENNAI_NODES,
  computeShortestAccessibleRoute,
  findNearestHospitals,
} from './services/geospatial.ts';

export interface ServerDeps {
  db: DatabaseSync;
  dataRootDir: string;
  visionClient?: MultimodalVisionClient;
}

const ALLOWED_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.mp4',
  '.csv',
  '.geojson',
  '.json',
]);

export function createResQMindApp(deps: ServerDeps): Express {
  const { db, dataRootDir } = deps;
  const visionClient = deps.visionClient ?? new GeminiVisionClient();
  let edgeConfig: EdgeInferenceConfig = { ...DEFAULT_EDGE_CONFIG };

  const uploadsDir = path.join(dataRootDir, 'uploads');
  const sosMediaDir = path.join(dataRootDir, 'sos_media');
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(sosMediaDir, { recursive: true });

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(attachAuthUser);

  const authLimiter = createRateLimiter(25, 60_000);
  const sosLimiter = createRateLimiter(20, 60_000);
  const uploadLimiter = createRateLimiter(30, 60_000);
  const agentLimiter = createRateLimiter(15, 60_000);

  const uploadMiddleware = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024 },
  });

  const sosUploadMiddleware = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
  });

  // ── Health ────────────────────────────────────────────────────────────────
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'ResQMind AI Backend',
      computeDevice: edgeConfig.computeDevice,
      modelBackend: edgeConfig.modelBackend,
    });
  });

  // ── Auth & First-Run Coordinator Bootstrap ────────────────────────────────
  app.get('/api/auth/status', (req: AuthenticatedRequest, res: Response) => {
    res.json({
      hasCoordinator: hasCoordinatorAccount(db),
      envPasscodeActive: isEnvPasscodeConfigured(),
      user: req.authUser ?? null,
    });
  });

  const BootstrapSchema = z.object({
    name: z.string().min(2).max(80),
    email: z.string().email().max(120),
    password: z.string().min(6).max(120),
  });

  app.post('/api/auth/bootstrap', authLimiter, (req, res) => {
    if (isEnvPasscodeConfigured()) {
      res.status(409).json({ error: 'Coordinator passcode is managed via server environment configuration.' });
      return;
    }
    if (hasCoordinatorAccount(db)) {
      res.status(409).json({ error: 'Coordinator account already claimed. Please sign in.' });
      return;
    }

    const parsed = BootstrapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid setup details. Password must be at least 6 characters.' });
      return;
    }

    const { hash, salt } = hashPassword(parsed.data.password);
    const id = `usr_${crypto.randomUUID().slice(0, 10)}`;
    const cleanEmail = parsed.data.email.trim().toLowerCase();
    const cleanName = sanitizeUntrustedText(parsed.data.name, 80);

    try {
      db.prepare(
        `INSERT INTO users (id, email, name, role, password_hash, salt, created_at)
         VALUES (?, ?, ?, 'coordinator', ?, ?, ?)`,
      ).run(id, cleanEmail, cleanName, hash, salt, new Date().toISOString());
    } catch {
      res.status(409).json({ error: 'Coordinator account already exists.' });
      return;
    }

    const user = { id, email: cleanEmail, name: cleanName, role: 'coordinator' as const };
    const token = issueSessionToken(user);
    writeAuditLog(db, id, 'coordinator', 'BOOTSTRAP_COORDINATOR', 'user', id, { email: cleanEmail });
    res.status(201).json({ token, user });
  });

  const LoginSchema = z.object({
    email: z.string().min(2).max(120),
    password: z.string().min(1).max(120),
  });

  app.post('/api/auth/login', authLimiter, (req, res) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Email and password/passcode are required.' });
      return;
    }

    const email = parsed.data.email.trim().toLowerCase();
    const password = parsed.data.password;

    // Check env passcode override first for coordinator login
    if (isEnvPasscodeConfigured() && password === process.env.COORDINATOR_PASSCODE) {
      const user = {
        id: 'usr_env_coordinator',
        email: email || 'coordinator@resqmind.local',
        name: 'Command Coordinator',
        role: 'coordinator' as const,
      };
      const token = issueSessionToken(user);
      writeAuditLog(db, user.id, user.role, 'LOGIN_ENV_PASSCODE', 'user', user.id, {});
      res.json({ token, user });
      return;
    }

    const row = db
      .prepare(`SELECT id, email, name, role, password_hash, salt FROM users WHERE email = ?`)
      .get(email) as
      | {
          id: string;
          email: string;
          name: string;
          role: 'coordinator' | 'analyst' | 'viewer';
          password_hash: string;
          salt: string;
        }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash, row.salt)) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const user = { id: row.id, email: row.email, name: row.name, role: row.role };
    const token = issueSessionToken(user);
    writeAuditLog(db, user.id, user.role, 'LOGIN', 'user', user.id, {});
    res.json({ token, user });
  });

  const CreateUserSchema = z.object({
    name: z.string().min(2).max(80),
    email: z.string().email().max(120),
    password: z.string().min(6).max(120),
    role: z.enum(['analyst', 'viewer']),
  });

  app.post(
    '/api/auth/users',
    requireRole(['coordinator']),
    (req: AuthenticatedRequest, res: Response) => {
      const parsed = CreateUserSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid user parameters.' });
        return;
      }
      const { hash, salt } = hashPassword(parsed.data.password);
      const id = `usr_${crypto.randomUUID().slice(0, 10)}`;
      const cleanEmail = parsed.data.email.trim().toLowerCase();
      const cleanName = sanitizeUntrustedText(parsed.data.name, 80);

      try {
        db.prepare(
          `INSERT INTO users (id, email, name, role, password_hash, salt, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, cleanEmail, cleanName, parsed.data.role, hash, salt, new Date().toISOString());
      } catch {
        res.status(409).json({ error: 'Email already registered.' });
        return;
      }

      writeAuditLog(db, req.authUser!.id, req.authUser!.role, 'CREATE_USER', 'user', id, {
        role: parsed.data.role,
      });
      res.status(201).json({ id, email: cleanEmail, name: cleanName, role: parsed.data.role });
    },
  );

  // ── Missions ──────────────────────────────────────────────────────────────
  app.get('/api/missions', (_req, res) => {
    const rows = db
      .prepare(`SELECT * FROM missions ORDER BY is_demo DESC, updated_at DESC`)
      .all() as Array<Record<string, unknown>>;

    res.json({
      missions: rows.map((r) => ({
        id: r.id,
        title: r.title,
        disasterType: r.disaster_type,
        region: r.region,
        status: r.status,
        isDemo: Boolean(r.is_demo),
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  });

  const CreateMissionSchema = z.object({
    title: z.string().min(3).max(140),
    disasterType: z.string().min(2).max(80),
    region: z.string().min(2).max(120),
  });

  app.post(
    '/api/missions',
    requireRole(['coordinator', 'analyst']),
    (req: AuthenticatedRequest, res: Response) => {
      const parsed = CreateMissionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid mission payload.' });
        return;
      }
      const id = `msn_${crypto.randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();
      const title = sanitizeUntrustedText(parsed.data.title, 140);
      const disasterType = sanitizeUntrustedText(parsed.data.disasterType, 80);
      const region = sanitizeUntrustedText(parsed.data.region, 120);

      db.prepare(
        `INSERT INTO missions (id, title, disaster_type, region, status, is_demo, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', 0, ?, ?)`,
      ).run(id, title, disasterType, region, now, now);

      writeAuditLog(db, req.authUser!.id, req.authUser!.role, 'CREATE_MISSION', 'mission', id, {
        title,
      });

      res.status(201).json({
        mission: { id, title, disasterType, region, status: 'active', isDemo: false, createdAt: now, updatedAt: now },
      });
    },
  );

  app.get('/api/missions/:id/overview', (req: AuthenticatedRequest, res: Response) => {
    const missionId = req.params.id;
    const mRow = db.prepare(`SELECT * FROM missions WHERE id = ?`).get(missionId) as
      | Record<string, unknown>
      | undefined;
    if (!mRow) {
      res.status(404).json({ error: 'Mission not found.' });
      return;
    }

    const canViewPrivateCitizenInfo =
      req.authUser && (req.authUser.role === 'coordinator' || req.authUser.role === 'analyst');

    const assetRows = db
      .prepare(`SELECT * FROM media_assets WHERE mission_id = ? ORDER BY uploaded_at DESC`)
      .all(missionId) as Array<Record<string, unknown>>;
    const assets: MediaAsset[] = assetRows.map((r) => ({
      id: r.id as string,
      missionId: r.mission_id as string,
      fileId: r.file_id as string,
      filename: r.filename as string,
      originalName: r.original_name as string,
      fileType: r.file_type as MediaAsset['fileType'],
      mimeType: r.mime_type as string,
      sourceType: r.source_type as MediaAsset['sourceType'],
      temporalPhase: r.temporal_phase as MediaAsset['temporalPhase'],
      disasterType: r.disaster_type as string,
      fileSize: r.file_size as number,
      width: r.width as number | null,
      height: r.height as number | null,
      durationSec: r.duration_sec as number | null,
      metadata: JSON.parse((r.metadata_json as string) || '{}'),
      processingStatus: r.processing_status as MediaAsset['processingStatus'],
      hasAnnotatedImage: Boolean(r.annotated_path && r.file_type === 'image'),
      hasAnnotatedVideo: Boolean(r.annotated_path && r.file_type === 'video'),
      uploadedAt: r.uploaded_at as string,
    }));

    const detRows = db
      .prepare(`SELECT * FROM detections WHERE mission_id = ? ORDER BY created_at DESC, frame_number ASC`)
      .all(missionId) as Array<Record<string, unknown>>;
    const detections: DetectionRecord[] = detRows.map((r) => ({
      id: r.id as string,
      missionId: r.mission_id as string,
      assetId: r.asset_id as string,
      objectClass: r.object_class as string,
      bbox: {
        x: r.bbox_x as number,
        y: r.bbox_y as number,
        w: r.bbox_w as number,
        h: r.bbox_h as number,
      },
      confidence: r.confidence as number,
      uncertain: Boolean(r.uncertain),
      trackId: r.track_id as string | null,
      frameNumber: r.frame_number as number | null,
      videoTimestampSec: r.video_timestamp_sec as number | null,
      lat: r.lat as number | null,
      lng: r.lng as number | null,
      altM: r.alt_m as number | null,
      georefStatus: r.georef_status as DetectionRecord['georefStatus'],
      georefMethod: r.georef_method as string | null,
      positionalUncertaintyM: r.positional_uncertainty_m as number | null,
      groundTruthLat: r.ground_truth_lat as number | null,
      groundTruthLng: r.ground_truth_lng as number | null,
      positionalErrorM: r.positional_error_m as number | null,
      correctedBy: r.corrected_by as string | null,
      observationSource: r.observation_source as DetectionRecord['observationSource'],
      createdAt: r.created_at as string,
    }));

    const dmgRows = db
      .prepare(`SELECT * FROM damage_assessments WHERE mission_id = ? ORDER BY created_at DESC`)
      .all(missionId) as Array<Record<string, unknown>>;
    const damageAssessments = dmgRows.map((r) => ({
      id: r.id,
      missionId: r.mission_id,
      assetId: r.asset_id,
      beforeAssetId: r.before_asset_id,
      zoneName: r.zone_name,
      disasterCategory: r.disaster_category,
      affectedInfrastructure: JSON.parse((r.affected_infrastructure_json as string) || '[]'),
      severity: r.severity,
      supportingEvidence: r.supporting_evidence,
      confidence: r.confidence,
      uncertainFindings: JSON.parse((r.uncertain_findings_json as string) || '[]'),
      recommendedVerification: r.recommended_verification,
      multiTemporalNotes: r.multi_temporal_notes,
      createdAt: r.created_at,
    }));

    const sosRows = db
      .prepare(`SELECT * FROM sos_reports WHERE mission_id = ? OR mission_id IS NULL ORDER BY created_at DESC`)
      .all(missionId) as Array<Record<string, unknown>>;
    const sosReports = sosRows.map((r) => ({
      id: r.id,
      incidentId: r.incident_id,
      missionId: r.mission_id,
      category: r.category,
      description: canViewPrivateCitizenInfo
        ? r.description
        : 'Protected citizen report (sign in as coordinator/analyst to inspect full details)',
      peopleAffected: r.people_affected,
      lat: r.lat,
      lng: r.lng,
      locationSource: r.location_source,
      manualLandmark: r.manual_landmark,
      contactName: canViewPrivateCitizenInfo ? r.contact_name : null,
      contactPhone: canViewPrivateCitizenInfo ? r.contact_phone : null,
      consentGiven: Boolean(r.consent_given),
      hasPhoto: Boolean(r.photo_path),
      voiceTranscript: canViewPrivateCitizenInfo ? r.voice_transcript : null,
      status: r.status,
      createdAt: r.created_at,
    }));

    const priRows = db
      .prepare(`SELECT * FROM priority_assessments WHERE mission_id = ? ORDER BY COALESCE(manual_override_score, total_score) DESC`)
      .all(missionId) as Array<Record<string, unknown>>;
    const priorityAssessments = priRows.map((r) => ({
      id: r.id,
      missionId: r.mission_id,
      zoneName: r.zone_name,
      lat: r.lat,
      lng: r.lng,
      damageScore: r.damage_score,
      peopleScore: r.people_score,
      accessibilityScore: r.accessibility_score,
      infrastructureScore: r.infrastructure_score,
      totalScore: r.total_score,
      priorityCategory: r.priority_category,
      contributingFactors: JSON.parse((r.contributing_factors_json as string) || '{}'),
      supportingEvidence: r.supporting_evidence,
      confidenceLevel: r.confidence_level,
      missingDataNotes: JSON.parse((r.missing_data_notes_json as string) || '[]'),
      rationale: r.rationale,
      manualOverrideScore: r.manual_override_score,
      overrideReason: r.override_reason,
      overriddenBy: r.overridden_by,
      createdAt: r.created_at,
    }));

    const teamRows = db
      .prepare(`SELECT * FROM rescue_teams ORDER BY team_id ASC`)
      .all() as Array<Record<string, unknown>>;
    const rescueTeams = teamRows.map((r) => ({
      id: r.id,
      teamId: r.team_id,
      teamName: r.team_name,
      specialisation: r.specialisation,
      capacity: r.capacity,
      availability: r.availability,
      operatingArea: r.operating_area,
      currentAssignment: r.current_assignment,
      baseLat: r.base_lat,
      baseLng: r.base_lng,
      resources: JSON.parse((r.resources_json as string) || '{}'),
      isSimulated: Boolean(r.is_simulated),
    }));

    const planRows = db
      .prepare(`SELECT * FROM response_plans WHERE mission_id = ? ORDER BY created_at DESC`)
      .all(missionId) as Array<Record<string, unknown>>;
    const responsePlans = planRows.map((r) => ({
      id: r.id,
      missionId: r.mission_id,
      priorityId: r.priority_id,
      zoneName: r.zone_name,
      teamId: r.team_id,
      teamName: r.team_name,
      routeSummary: r.route_summary,
      routePathCoords: JSON.parse((r.route_path_json as string) || '[]'),
      routeDistanceKm: r.route_distance_km,
      roadStatus: r.road_status,
      accessibilityNotes: r.accessibility_notes,
      recommendedResources: JSON.parse((r.recommended_resources_json as string) || '[]'),
      rationale: r.rationale,
      approvalStatus: r.approval_status,
      coordinatorNotes: r.coordinator_notes,
      decidedBy: r.decided_by,
      createdAt: r.created_at,
    }));

    const edgeOverrides = db
      .prepare(`SELECT edge_id, status, evidence_source FROM road_edge_overrides WHERE mission_id = ?`)
      .all(missionId) as Array<{
      edge_id: string;
      status: 'accessible' | 'blocked' | 'flooded' | 'unknown';
      evidence_source: string;
    }>;
    const roadEdges = buildMissionEdges(
      edgeOverrides.map((e) => ({
        edgeId: e.edge_id,
        status: e.status,
        evidenceSource: e.evidence_source,
      })),
    );

    const agentMsgRows = db
      .prepare(`SELECT * FROM agent_messages WHERE mission_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(missionId) as Array<Record<string, unknown>>;

    res.json({
      mission: {
        id: mRow.id,
        title: mRow.title,
        disasterType: mRow.disaster_type,
        region: mRow.region,
        status: mRow.status,
        isDemo: Boolean(mRow.is_demo),
        createdAt: mRow.created_at,
        updatedAt: mRow.updated_at,
      },
      assets,
      detections,
      damageAssessments,
      sosReports,
      priorityAssessments,
      rescueTeams,
      responsePlans,
      roadNodes: CHENNAI_NODES,
      roadEdges,
      connectivity: analyseGraphConnectivity(roadEdges),
      georefAccuracy: evaluateGeorefAccuracy(detections),
      agentMessages: agentMsgRows.map((m) => ({
        id: m.id,
        fromAgent: m.from_agent,
        toAgent: m.to_agent,
        payload: JSON.parse((m.payload_json as string) || '{}'),
        processingMs: m.processing_ms,
        createdAt: m.created_at,
      })),
    });
  });

  // ── Multimodal Data Upload ────────────────────────────────────────────────
  app.post(
    '/api/missions/:id/uploads',
    requireRole(['coordinator', 'analyst']),
    uploadLimiter,
    uploadMiddleware.single('file'),
    async (req: AuthenticatedRequest, res: Response) => {
      const missionId = req.params.id;
      const exists = db.prepare(`SELECT id FROM missions WHERE id = ?`).get(missionId);
      if (!exists) {
        res.status(404).json({ error: 'Mission not found.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No file attached.' });
        return;
      }

      const ext = path.extname(req.file.originalname).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        res.status(400).json({ error: `Unsupported file extension '${ext}'. Allowed: JPG, JPEG, PNG, MP4, CSV, GeoJSON, JSON.` });
        return;
      }

      if (!validateMagicBytes(req.file.buffer, ext)) {
        res.status(400).json({ error: 'File contents failed magic-byte signature validation.' });
        return;
      }

      const sourceType = z
        .enum(['satellite_image', 'uav_image', 'uav_video', 'gnss_metadata', 'geo_dataset'])
        .catch('uav_image')
        .parse(req.body.sourceType);
      const temporalPhase = z.enum(['before', 'after', 'single']).catch('single').parse(req.body.temporalPhase);
      const disasterType = sanitizeUntrustedText(req.body.disasterType || 'Flood', 60);

      let overrideMeta: Partial<CameraMetadata> = {};
      if (req.body.metadataJson && typeof req.body.metadataJson === 'string') {
        try {
          const parsedMeta = JSON.parse(req.body.metadataJson) as Record<string, unknown>;
          const num = (v: unknown) =>
            typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
          overrideMeta = {
            lat: num(parsedMeta.lat),
            lng: num(parsedMeta.lng),
            altM: num(parsedMeta.altM),
            fovDeg: num(parsedMeta.fovDeg),
            focalLengthMm: num(parsedMeta.focalLengthMm),
            sensorWidthMm: num(parsedMeta.sensorWidthMm),
            yawDeg: num(parsedMeta.yawDeg),
            pitchDeg: num(parsedMeta.pitchDeg),
            gpsAccuracyM: num(parsedMeta.gpsAccuracyM),
            sourceLabel: typeof parsedMeta.sourceLabel === 'string' ? sanitizeUntrustedText(parsedMeta.sourceLabel, 140) : null,
          };
        } catch {
          res.status(400).json({ error: 'Invalid metadataJson payload.' });
          return;
        }
      }

      const assetId = `ast_${crypto.randomUUID().slice(0, 10)}`;
      const fileId = `FILE-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      const safeStoredName = `${assetId}${ext}`;
      const storedPath = resolveSafePath(uploadsDir, safeStoredName);
      fs.writeFileSync(storedPath, req.file.buffer);

      let fileType: MediaAsset['fileType'] = 'image';
      let width: number | null = null;
      let height: number | null = null;
      let durationSec: number | null = null;
      let metadata: CameraMetadata = overrideMeta;

      if (ext === '.mp4') {
        fileType = 'video';
        try {
          const vInfo = await probeVideoFile(storedPath);
          width = vInfo.width;
          height = vInfo.height;
          durationSec = vInfo.durationSec;
        } catch {
          // Non-fatal probe fallback
        }
      } else if (ext === '.csv') {
        fileType = 'csv';
      } else if (ext === '.geojson') {
        fileType = 'geojson';
        try {
          const gj = JSON.parse(req.file.buffer.toString('utf8'));
          if (gj.type !== 'FeatureCollection' && gj.type !== 'Feature') {
            res.status(400).json({ error: 'GeoJSON file must be a FeatureCollection or Feature.' });
            return;
          }
        } catch {
          res.status(400).json({ error: 'Invalid GeoJSON syntax.' });
          return;
        }
      } else if (ext === '.json') {
        fileType = 'json';
        try {
          JSON.parse(req.file.buffer.toString('utf8'));
        } catch {
          res.status(400).json({ error: 'Invalid JSON metadata file.' });
          return;
        }
      } else {
        fileType = 'image';
        const extracted = await extractImageMetadataAndExif(req.file.buffer, overrideMeta);
        width = extracted.width;
        height = extracted.height;
        metadata = extracted.metadata;
      }

      const now = new Date().toISOString();
      const safeOriginalName = sanitizeUntrustedText(path.basename(req.file.originalname), 120);

      db.prepare(
        `INSERT INTO media_assets (
          id, mission_id, file_id, filename, original_name, file_type, mime_type,
          source_type, temporal_phase, disaster_type, file_size, width, height,
          duration_sec, stored_path, annotated_path, metadata_json, processing_status, uploaded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'pending', ?)`,
      ).run(
        assetId,
        missionId,
        fileId,
        safeStoredName,
        safeOriginalName,
        fileType,
        req.file.mimetype,
        sourceType,
        temporalPhase,
        disasterType,
        req.file.size,
        width,
        height,
        durationSec,
        storedPath,
        JSON.stringify(metadata),
        now,
      );

      db.prepare(`UPDATE missions SET updated_at = ? WHERE id = ?`).run(now, missionId);
      writeAuditLog(db, req.authUser!.id, req.authUser!.role, 'UPLOAD_MEDIA', 'media_asset', assetId, {
        fileId,
        fileType,
        sourceType,
        fileSize: req.file.size,
      });

      res.status(201).json({
        asset: {
          id: assetId,
          missionId,
          fileId,
          filename: safeStoredName,
          originalName: safeOriginalName,
          fileType,
          mimeType: req.file.mimetype,
          sourceType,
          temporalPhase,
          disasterType,
          fileSize: req.file.size,
          width,
          height,
          durationSec,
          metadata,
          processingStatus: 'pending',
          hasAnnotatedImage: false,
          hasAnnotatedVideo: false,
          uploadedAt: now,
        },
      });
    },
  );

  // Serve raw or annotated files securely with path confinement
  app.get('/api/media/:assetId/file', (req, res) => {
    const row = db
      .prepare(`SELECT stored_path, mime_type FROM media_assets WHERE id = ?`)
      .get(req.params.assetId) as { stored_path: string; mime_type: string } | undefined;
    if (!row || !fs.existsSync(row.stored_path)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }
    res.type(row.mime_type);
    res.sendFile(path.resolve(row.stored_path));
  });

  app.get('/api/media/:assetId/annotated', (req, res) => {
    const row = db
      .prepare(`SELECT annotated_path, file_type FROM media_assets WHERE id = ?`)
      .get(req.params.assetId) as { annotated_path: string | null; file_type: string } | undefined;
    if (!row || !row.annotated_path || !fs.existsSync(row.annotated_path)) {
      res.status(404).json({ error: 'Annotated output has not been generated for this asset yet.' });
      return;
    }
    if (req.query.download === '1') {
      res.download(path.resolve(row.annotated_path));
      return;
    }
    res.type(row.file_type === 'video' ? 'video/mp4' : 'image/jpeg');
    res.sendFile(path.resolve(row.annotated_path));
  });

  // ── Edge Config & AI Pipeline Execution ───────────────────────────────────
  app.get('/api/edge-config', (_req, res) => {
    res.json({ edgeConfig });
  });

  const EdgeConfigSchema = z.object({
    inferenceSize: z.union([z.literal(640), z.literal(960), z.literal(1280)]),
    confidenceThreshold: z.number().min(0.2).max(0.9),
    batchSize: z.number().int().min(1).max(16),
    videoSampleFps: z.number().min(0.5).max(4),
    maxVideoFrames: z.number().int().min(1).max(12),
  });

  app.put(
    '/api/edge-config',
    requireRole(['coordinator', 'analyst']),
    (req: AuthenticatedRequest, res: Response) => {
      const parsed = EdgeConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid edge inference configuration.' });
        return;
      }
      edgeConfig = {
        ...edgeConfig,
        ...parsed.data,
      };
      writeAuditLog(db, req.authUser!.id, req.authUser!.role, 'UPDATE_EDGE_CONFIG', 'system', 'edge_config', parsed.data);
      res.json({ edgeConfig });
    },
  );

  app.post(
    '/api/missions/:id/run-agents',
    requireRole(['coordinator', 'analyst']),
    agentLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      const missionId = req.params.id;
      const mExists = db.prepare(`SELECT id FROM missions WHERE id = ?`).get(missionId);
      if (!mExists) {
        res.status(404).json({ error: 'Mission not found.' });
        return;
      }

      try {
        const result = await runFullAgentPipeline({
          db,
          missionId,
          visionClient,
          edgeConfig,
          actorId: req.authUser!.id,
          actorRole: req.authUser!.role,
          workRootDir: dataRootDir,
        });
        if (result.errors.length > 0 && result.detectionsCreated === 0 && result.assessmentsCreated === 0) {
          res.status(502).json({
            error: result.errors[0],
            details: result.errors,
          });
          return;
        }
        res.json({ result });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Agent pipeline execution failed.',
        });
      }
    },
  );

  app.post(
    '/api/missions/:id/assets/:assetId/process-video',
    requireRole(['coordinator', 'analyst']),
    agentLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      const { id: missionId, assetId } = req.params;
      const row = db
        .prepare(`SELECT * FROM media_assets WHERE id = ? AND mission_id = ?`)
        .get(assetId, missionId) as Record<string, unknown> | undefined;

      if (!row || row.file_type !== 'video') {
        res.status(404).json({ error: 'Video asset not found in this mission.' });
        return;
      }

      const storedPath = row.stored_path as string;
      if (!fs.existsSync(storedPath)) {
        res.status(404).json({ error: 'Video file missing on disk.' });
        return;
      }

      try {
        db.prepare(`UPDATE media_assets SET processing_status = 'processing' WHERE id = ?`).run(assetId);
        const workDir = path.join(dataRootDir, 'video_work', assetId);
        const annVideoPath = path.join(dataRootDir, 'annotated', `${assetId}.mp4`);
        const metadata = JSON.parse((row.metadata_json as string) || '{}') as CameraMetadata;

        const out = await processVideoWithDetections({
          videoPath: storedPath,
          workDir,
          annotatedVideoPath: annVideoPath,
          visionClient,
          config: edgeConfig,
          contextHint: `${row.original_name as string} | ${metadata.sourceLabel ?? ''}`,
        });

        db.prepare(`DELETE FROM detections WHERE asset_id = ? AND corrected_by IS NULL`).run(assetId);
        const now = new Date().toISOString();
        for (const fd of out.frameDetections) {
          const geo = estimateDetectionGroundLocation(fd.bbox, out.width, out.height, metadata);
          db.prepare(
            `INSERT INTO detections (
              id, mission_id, asset_id, object_class, bbox_x, bbox_y, bbox_w, bbox_h,
              confidence, uncertain, track_id, frame_number, video_timestamp_sec,
              lat, lng, alt_m, georef_status, georef_method, positional_uncertainty_m,
              ground_truth_lat, ground_truth_lng, positional_error_m, corrected_by,
              observation_source, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, 'ai_prediction', ?)`,
          ).run(
            `det_${crypto.randomUUID().slice(0, 10)}`,
            missionId,
            assetId,
            fd.objectClass,
            fd.bbox.x,
            fd.bbox.y,
            fd.bbox.w,
            fd.bbox.h,
            fd.confidence,
            fd.uncertain ? 1 : 0,
            fd.trackId,
            fd.frameNumber,
            fd.timestampSec,
            geo.lat,
            geo.lng,
            geo.altM,
            geo.georefStatus,
            geo.georefMethod,
            geo.positionalUncertaintyM,
            now,
          );
        }

        db.prepare(
          `UPDATE media_assets SET annotated_path = ?, width = ?, height = ?, duration_sec = ?, processing_status = 'completed' WHERE id = ?`,
        ).run(annVideoPath, out.width, out.height, out.durationSec, assetId);

        writeAuditLog(db, req.authUser!.id, req.authUser!.role, 'PROCESS_VIDEO', 'media_asset', assetId, {
          framesProcessed: out.framesProcessed,
          detectionsCount: out.frameDetections.length,
        });

        res.json({
          framesProcessed: out.framesProcessed,
          detectionsCount: out.frameDetections.length,
          durationSec: out.durationSec,
        });
      } catch (err) {
        db.prepare(`UPDATE media_assets SET processing_status = 'failed' WHERE id = ?`).run(assetId);
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Video annotation pipeline failed.',
        });
      }
    },
  );

  // ── Manual Georeference Correction & Ground Truth Evaluation ──────────────
  const GeorefPatchSchema = z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    groundTruthLat: z.number().min(-90).max(90).nullable().optional(),
    groundTruthLng: z.number().min(-180).max(180).nullable().optional(),
  });

  app.patch(
    '/api/detections/:id/georef',
    requireRole(['coordinator', 'analyst']),
    (req: AuthenticatedRequest, res: Response) => {
      const parsed = GeorefPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid latitude and longitude are required.' });
        return;
      }

      const row = db
        .prepare(`SELECT id, ground_truth_lat, ground_truth_lng FROM detections WHERE id = ?`)
        .get(req.params.id) as
        | { id: string; ground_truth_lat: number | null; ground_truth_lng: number | null }
        | undefined;
      if (!row) {
        res.status(404).json({ error: 'Detection record not found.' });
        return;
      }

      const gtLat = parsed.data.groundTruthLat !== undefined ? parsed.data.groundTruthLat : row.ground_truth_lat;
      const gtLng = parsed.data.groundTruthLng !== undefined ? parsed.data.groundTruthLng : row.ground_truth_lng;
      const posErr =
        gtLat !== null && gtLng !== null
          ? Number(haversineDistanceMeters(parsed.data.lat, parsed.data.lng, gtLat, gtLng).toFixed(2))
          : null;

      db.prepare(
        `UPDATE detections
         SET lat = ?, lng = ?, georef_status = 'manual_corrected', georef_method = 'coordinator_manual_correction',
             positional_uncertainty_m = 2.0, ground_truth_lat = ?, ground_truth_lng = ?,
             positional_error_m = ?, corrected_by = ?
         WHERE id = ?`,
      ).run(parsed.data.lat, parsed.data.lng, gtLat, gtLng, posErr, req.authUser!.email, req.params.id);

      writeAuditLog(db, req.authUser!.id, req.authUser!.role, 'MANUAL_GEOREF_CORRECTION', 'detection', req.params.id, {
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        positionalErrorM: posErr,
      });

      res.json({ ok: true, positionalErrorM: posErr });
    },
  );

  // ── Road Network & Shortest Path Routing ──────────────────────────────────
  app.patch(
    '/api/missions/:id/road-edges/:edgeId',
    requireRole(['coordinator', 'analyst']),
    (req: AuthenticatedRequest, res: Response) => {
      const schema = z.object({
        status: z.enum(['accessible', 'blocked', 'flooded', 'unknown']),
        evidenceSource: z.string().min(2).max(200),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid road status update.' });
        return;
      }

      const cleanEvidence = sanitizeUntrustedText(parsed.data.evidenceSource, 200);
      db.prepare(
        `INSERT INTO road_edge_overrides (edge_id, mission_id, status, evidence_source, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(edge_id) DO UPDATE SET status=excluded.status, evidence_source=excluded.evidence_source, updated_at=excluded.updated_at`,
      ).run(req.params.edgeId, req.params.id, parsed.data.status, cleanEvidence, new Date().toISOString());

      writeAuditLog(db, req.authUser!.id, req.authUser!.role, 'UPDATE_ROAD_STATUS', 'road_edge', req.params.edgeId, {
        status: parsed.data.status,
      });
      res.json({ ok: true });
    },
  );

  app.get('/api/missions/:id/route', (req, res) => {
    const fromNode = String(req.query.fromNode || 'base_ndrf_guindy');
    const toNode = String(req.query.toNode || 'velachery');
    const allowUnknown = req.query.allowUnknown !== 'false';

    const edgeOverrides = db
      .prepare(`SELECT edge_id, status, evidence_source FROM road_edge_overrides WHERE mission_id = ?`)
      .all(req.params.id) as Array<{
      edge_id: string;
      status: 'accessible' | 'blocked' | 'flooded' | 'unknown';
      evidence_source: string;
    }>;

    const edges = buildMissionEdges(
      edgeOverrides.map((e) => ({
        edgeId: e.edge_id,
        status: e.status,
        evidenceSource: e.evidence_source,
      })),
    );
    const route = computeShortestAccessibleRoute(fromNode, toNode, edges, allowUnknown);
    const targetNode = CHENNAI_NODES.find((n) => n.id === toNode);
    const nearbyHospitals = targetNode ? findNearestHospitals(targetNode.lat, targetNode.lng, 3) : [];

    res.json({ route, nearbyHospitals });
  });

  // ── Priority Overrides & Response Plan Approvals ──────────────────────────
  app.patch(
    '/api/priorities/:id/override',
    requireRole(['coordinator']),
    (req: AuthenticatedRequest, res: Response) => {
      const schema = z.object({
        overrideScore: z.number().min(0).max(100),
        reason: z.string().min(4).max(300),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid overrideScore (0-100) and reason are required.' });
        return;
      }

      const reason = sanitizeUntrustedText(parsed.data.reason, 300);
      db.prepare(
        `UPDATE priority_assessments SET manual_override_score = ?, override_reason = ?, overridden_by = ? WHERE id = ?`,
      ).run(parsed.data.overrideScore, reason, req.authUser!.email, req.params.id);

      writeAuditLog(db, req.authUser!.id, req.authUser!.role, 'OVERRIDE_PRIORITY', 'priority', req.params.id, {
        overrideScore: parsed.data.overrideScore,
        reason,
      });
      res.json({ ok: true });
    },
  );

  app.patch(
    '/api/response-plans/:id/decision',
    requireRole(['coordinator']),
    (req: AuthenticatedRequest, res: Response) => {
      const schema = z.object({
        approvalStatus: z.enum(['approved', 'rejected', 'modified']),
        coordinatorNotes: z.string().max(400).optional(),
        teamId: z.string().max(40).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid coordinator decision payload.' });
        return;
      }

      const plan = db.prepare(`SELECT * FROM response_plans WHERE id = ?`).get(req.params.id) as
        | Record<string, unknown>
        | undefined;
      if (!plan) {
        res.status(404).json({ error: 'Response plan not found.' });
        return;
      }

      let teamId = plan.team_id as string;
      let teamName = plan.team_name as string;
      if (parsed.data.teamId && parsed.data.teamId !== teamId) {
        const newTeam = db
          .prepare(`SELECT team_id, team_name FROM rescue_teams WHERE team_id = ?`)
          .get(parsed.data.teamId) as { team_id: string; team_name: string } | undefined;
        if (newTeam) {
          teamId = newTeam.team_id;
          teamName = newTeam.team_name;
        }
      }

      const notes = sanitizeUntrustedText(parsed.data.coordinatorNotes ?? '', 400);
      db.prepare(
        `UPDATE response_plans SET approval_status = ?, coordinator_notes = ?, decided_by = ?, team_id = ?, team_name = ? WHERE id = ?`,
      ).run(parsed.data.approvalStatus, notes, req.authUser!.email, teamId, teamName, req.params.id);

      if (parsed.data.approvalStatus === 'approved' || parsed.data.approvalStatus === 'modified') {
        db.prepare(
          `UPDATE rescue_teams SET availability = 'deployed', current_assignment = ? WHERE team_id = ?`,
        ).run(`${plan.zone_name as string} (Simulated Dispatch)`, teamId);
      }

      writeAuditLog(db, req.authUser!.id, req.authUser!.role, 'DECIDE_RESPONSE_PLAN', 'response_plan', req.params.id, {
        approvalStatus: parsed.data.approvalStatus,
        teamId,
      });

      res.json({ ok: true });
    },
  );

  app.patch(
    '/api/rescue-teams/:id',
    requireRole(['coordinator']),
    (req: AuthenticatedRequest, res: Response) => {
      const schema = z.object({
        availability: z.enum(['available', 'staged', 'deployed']),
        currentAssignment: z.string().max(120).nullable().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid team update payload.' });
        return;
      }

      db.prepare(`UPDATE rescue_teams SET availability = ?, current_assignment = ? WHERE id = ?`).run(
        parsed.data.availability,
        parsed.data.currentAssignment ? sanitizeUntrustedText(parsed.data.currentAssignment, 120) : null,
        req.params.id,
      );
      writeAuditLog(db, req.authUser!.id, req.authUser!.role, 'UPDATE_RESCUE_TEAM', 'rescue_team', req.params.id, parsed.data);
      res.json({ ok: true });
    },
  );

  // ── Citizen SOS (No registration required; PII protected) ─────────────────
  app.post(
    '/api/sos',
    sosLimiter,
    sosUploadMiddleware.single('photo'),
    (req, res) => {
      const category = sanitizeUntrustedText(req.body.category || 'Flood / Trapped', 80);
      const description = sanitizeUntrustedText(req.body.description || 'Emergency assistance requested', 600);
      const locationSource = req.body.locationSource === 'gps' ? 'gps' : 'manual';
      const manualLandmark = req.body.manualLandmark ? sanitizeUntrustedText(req.body.manualLandmark, 140) : null;
      const peopleNum =
        req.body.peopleAffected !== undefined && req.body.peopleAffected !== ''
          ? Number(req.body.peopleAffected)
          : null;
      const lat =
        req.body.lat !== undefined && req.body.lat !== '' && Number.isFinite(Number(req.body.lat))
          ? Number(req.body.lat)
          : null;
      const lng =
        req.body.lng !== undefined && req.body.lng !== '' && Number.isFinite(Number(req.body.lng))
          ? Number(req.body.lng)
          : null;

      if (locationSource === 'gps' && (lat === null || lng === null)) {
        res.status(400).json({ error: 'GPS coordinates missing. Please use manual locality fallback.' });
        return;
      }
      if (locationSource === 'manual' && !manualLandmark) {
        res.status(400).json({ error: 'Please select or enter a locality or landmark when GPS is unavailable.' });
        return;
      }

      const consentGiven = req.body.consentGiven === 'true' || req.body.consentGiven === true;
      const contactName = consentGiven && req.body.contactName ? sanitizeUntrustedText(req.body.contactName, 80) : null;
      const contactPhone = consentGiven && req.body.contactPhone ? sanitizeUntrustedText(req.body.contactPhone, 30) : null;
      const voiceTranscript = req.body.voiceTranscript ? sanitizeUntrustedText(req.body.voiceTranscript, 500) : null;
      const missionId = typeof req.body.missionId === 'string' && req.body.missionId ? req.body.missionId : null;

      let photoPath: string | null = null;
      if (req.file) {
        const ext = path.extname(req.file.originalname).toLowerCase();
        if ((ext === '.jpg' || ext === '.jpeg' || ext === '.png') && validateMagicBytes(req.file.buffer, ext)) {
          const pName = `sos_${crypto.randomUUID().slice(0, 10)}${ext}`;
          photoPath = resolveSafePath(sosMediaDir, pName);
          fs.writeFileSync(photoPath, req.file.buffer);
        }
      }

      const id = `sos_${crypto.randomUUID().slice(0, 10)}`;
      const incidentId = `SOS-${crypto.randomInt(10000, 99999)}`;
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO sos_reports (
          id, incident_id, mission_id, category, description, people_affected,
          lat, lng, location_source, manual_landmark, contact_name, contact_phone,
          consent_given, photo_path, voice_path, voice_transcript, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'received', ?)`,
      ).run(
        id,
        incidentId,
        missionId,
        category,
        description,
        peopleNum !== null && Number.isFinite(peopleNum) && peopleNum >= 0 ? Math.round(peopleNum) : null,
        lat,
        lng,
        locationSource,
        manualLandmark,
        contactName,
        contactPhone,
        consentGiven ? 1 : 0,
        photoPath,
        voiceTranscript,
        now,
      );

      res.status(201).json({
        incidentId,
        status: 'received',
        createdAt: now,
        disclaimer:
          'SOS logged in ResQMind AI coordination queue. This application does NOT automatically dial or dispatch government 112 emergency services. Call 112 directly if in immediate danger.',
      });
    },
  );

  // Public non-PII incident status check
  app.get('/api/sos/status/:incidentId', (req, res) => {
    const row = db
      .prepare(
        `SELECT incident_id, category, status, location_source, manual_landmark, created_at
         FROM sos_reports WHERE incident_id = ?`,
      )
      .get(req.params.incidentId.trim().toUpperCase()) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Incident ID not found.' });
      return;
    }

    res.json({
      incidentId: row.incident_id,
      category: row.category,
      status: row.status,
      locationSource: row.location_source,
      approximateArea: row.manual_landmark ?? 'GPS Coordinate Provided (Protected)',
      createdAt: row.created_at,
    });
  });

  app.patch(
    '/api/sos/:id/status',
    requireRole(['coordinator', 'analyst']),
    (req: AuthenticatedRequest, res: Response) => {
      const schema = z.object({
        status: z.enum(['received', 'triaged', 'assigned', 'resolved']),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid SOS status.' });
        return;
      }
      db.prepare(`UPDATE sos_reports SET status = ? WHERE id = ?`).run(parsed.data.status, req.params.id);
      writeAuditLog(db, req.authUser!.id, req.authUser!.role, 'UPDATE_SOS_STATUS', 'sos_report', req.params.id, {
        status: parsed.data.status,
      });
      res.json({ ok: true });
    },
  );

  // ── Validated GeoJSON & CSV Exports ───────────────────────────────────────
  app.get('/api/missions/:id/export/csv', (req, res) => {
    const missionId = req.params.id;
    const assetsById = buildAssetsMap(db, missionId);
    const detections = fetchDetections(db, missionId);
    const result = generateValidatedDetectionsCsv(detections, assetsById);
    if (!result.valid) {
      res.status(422).json({ error: 'CSV export failed validation.', validationErrors: result.validationErrors });
      return;
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="${missionId}_detections.csv"`);
    }
    res.send(result.csv);
  });

  app.get('/api/missions/:id/export/geojson', (req, res) => {
    const missionId = req.params.id;
    const assetsById = buildAssetsMap(db, missionId);
    const detections = fetchDetections(db, missionId);
    const result = generateValidatedDetectionsGeoJson(detections, assetsById);
    if (!result.valid) {
      res.status(422).json({ error: 'GeoJSON export failed validation.', validationErrors: result.validationErrors });
      return;
    }
    res.setHeader('Content-Type', 'application/geo+json; charset=utf-8');
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="${missionId}_detections.geojson"`);
    }
    res.json(result.geojson);
  });

  // ── Audit Logs (Protected) ────────────────────────────────────────────────
  app.get(
    '/api/audit-logs',
    requireRole(['coordinator', 'analyst']),
    (_req, res) => {
      const rows = db
        .prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100`)
        .all() as Array<Record<string, unknown>>;
      res.json({
        logs: rows.map((r) => ({
          id: r.id,
          actorId: r.actor_id,
          actorRole: r.actor_role,
          action: r.action,
          targetType: r.target_type,
          targetId: r.target_id,
          details: JSON.parse((r.details_json as string) || '{}'),
          createdAt: r.created_at,
        })),
      });
    },
  );

  return app;
}

function buildAssetsMap(db: DatabaseSync, missionId: string): Map<string, MediaAsset> {
  const rows = db.prepare(`SELECT * FROM media_assets WHERE mission_id = ?`).all(missionId) as Array<
    Record<string, unknown>
  >;
  const map = new Map<string, MediaAsset>();
  for (const r of rows) {
    map.set(r.id as string, {
      id: r.id as string,
      missionId: r.mission_id as string,
      fileId: r.file_id as string,
      filename: r.filename as string,
      originalName: r.original_name as string,
      fileType: r.file_type as MediaAsset['fileType'],
      mimeType: r.mime_type as string,
      sourceType: r.source_type as MediaAsset['sourceType'],
      temporalPhase: r.temporal_phase as MediaAsset['temporalPhase'],
      disasterType: r.disaster_type as string,
      fileSize: r.file_size as number,
      width: r.width as number | null,
      height: r.height as number | null,
      durationSec: r.duration_sec as number | null,
      metadata: JSON.parse((r.metadata_json as string) || '{}'),
      processingStatus: r.processing_status as MediaAsset['processingStatus'],
      hasAnnotatedImage: Boolean(r.annotated_path && r.file_type === 'image'),
      hasAnnotatedVideo: Boolean(r.annotated_path && r.file_type === 'video'),
      uploadedAt: r.uploaded_at as string,
    });
  }
  return map;
}

function fetchDetections(db: DatabaseSync, missionId: string): DetectionRecord[] {
  const rows = db.prepare(`SELECT * FROM detections WHERE mission_id = ? ORDER BY created_at DESC`).all(missionId) as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: r.id as string,
    missionId: r.mission_id as string,
    assetId: r.asset_id as string,
    objectClass: r.object_class as string,
    bbox: {
      x: r.bbox_x as number,
      y: r.bbox_y as number,
      w: r.bbox_w as number,
      h: r.bbox_h as number,
    },
    confidence: r.confidence as number,
    uncertain: Boolean(r.uncertain),
    trackId: r.track_id as string | null,
    frameNumber: r.frame_number as number | null,
    videoTimestampSec: r.video_timestamp_sec as number | null,
    lat: r.lat as number | null,
    lng: r.lng as number | null,
    altM: r.alt_m as number | null,
    georefStatus: r.georef_status as DetectionRecord['georefStatus'],
    georefMethod: r.georef_method as string | null,
    positionalUncertaintyM: r.positional_uncertainty_m as number | null,
    groundTruthLat: r.ground_truth_lat as number | null,
    groundTruthLng: r.ground_truth_lng as number | null,
    positionalErrorM: r.positional_error_m as number | null,
    correctedBy: r.corrected_by as string | null,
    observationSource: r.observation_source as DetectionRecord['observationSource'],
    createdAt: r.created_at as string,
  }));
}
