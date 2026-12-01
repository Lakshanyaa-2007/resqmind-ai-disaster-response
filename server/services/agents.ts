import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CameraMetadata,
  DetectionRecord,
  DisasterSeverity,
  EdgeInferenceConfig,
  MediaAsset,
  RescueTeam,
} from '../../src/types/resqmind.ts';
import { writeAuditLog } from '../db.ts';
import {
  normalizedBoxToPixelBox,
  processVideoWithDetections,
  renderAnnotatedImage,
  severityRank,
  type MultimodalVisionClient,
} from './cvPipeline.ts';
import { estimateDetectionGroundLocation, haversineDistanceMeters } from './georeferencing.ts';
import {
  buildMissionEdges,
  CHENNAI_NODES,
  computeShortestAccessibleRoute,
  findNearestNode,
} from './geospatial.ts';
import { computeDeterministicPriority, type PriorityWeights } from './priorityEngine.ts';

function inferZoneFromMetadata(meta: CameraMetadata, originalName: string): {
  zoneName: string;
  lat: number | null;
  lng: number | null;
} {
  if (typeof meta.lat === 'number' && typeof meta.lng === 'number') {
    const nearest = findNearestNode(meta.lat, meta.lng, ['locality', 'junction']);
    return { zoneName: nearest.node.name, lat: meta.lat, lng: meta.lng };
  }
  const lower = originalName.toLowerCase();
  for (const node of CHENNAI_NODES) {
    if (lower.includes(node.id) || lower.includes(node.name.toLowerCase())) {
      return { zoneName: node.name, lat: node.lat, lng: node.lng };
    }
  }
  return { zoneName: 'Unreferenced Sector', lat: null, lng: null };
}

function recordAgentMessage(
  db: DatabaseSync,
  missionId: string,
  fromAgent: string,
  toAgent: string,
  payload: unknown,
  processingMs: number,
): void {
  db.prepare(
    `INSERT INTO agent_messages (id, mission_id, from_agent, to_agent, payload_json, processing_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `msg_${crypto.randomUUID().slice(0, 10)}`,
    missionId,
    fromAgent,
    toAgent,
    JSON.stringify(payload),
    processingMs,
    new Date().toISOString(),
  );
}

export async function runFullAgentPipeline(params: {
  db: DatabaseSync;
  missionId: string;
  visionClient: MultimodalVisionClient;
  edgeConfig: EdgeInferenceConfig;
  actorId: string;
  actorRole: string;
  weights?: PriorityWeights;
  workRootDir: string;
}): Promise<{
  detectionsCreated: number;
  assessmentsCreated: number;
  prioritiesCreated: number;
  plansCreated: number;
  processingTimeMs: number;
  errors: string[];
}> {
  const startedAt = Date.now();
  const { db, missionId, visionClient, edgeConfig } = params;
  const errors: string[] = [];

  const assetRows = db
    .prepare(`SELECT * FROM media_assets WHERE mission_id = ? ORDER BY uploaded_at ASC`)
    .all(missionId) as Array<Record<string, unknown>>;

  const assets: Array<MediaAsset & { storedPath: string; annotatedPath: string | null }> =
    assetRows.map((r) => ({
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
      metadata: JSON.parse((r.metadata_json as string) || '{}') as CameraMetadata,
      processingStatus: r.processing_status as MediaAsset['processingStatus'],
      hasAnnotatedImage: Boolean(r.annotated_path && r.file_type === 'image'),
      hasAnnotatedVideo: Boolean(r.annotated_path && r.file_type === 'video'),
      uploadedAt: r.uploaded_at as string,
      storedPath: r.stored_path as string,
      annotatedPath: r.annotated_path as string | null,
    }));

  // Clear previous pipeline outputs for clean deterministic re-run while preserving manual overrides?
  // Better: replace auto-generated detections/assessments/priorities/plans for this mission
  db.prepare(`DELETE FROM detections WHERE mission_id = ? AND corrected_by IS NULL`).run(missionId);
  db.prepare(`DELETE FROM damage_assessments WHERE mission_id = ?`).run(missionId);
  db.prepare(`DELETE FROM response_plans WHERE mission_id = ?`).run(missionId);
  db.prepare(`DELETE FROM priority_assessments WHERE mission_id = ?`).run(missionId);

  let detectionsCreated = 0;
  let assessmentsCreated = 0;

  // STEP 1 & 2: Agent 1 (Image Intelligence) + Agent 3 Georeferencing
  const t1 = Date.now();
  const detectionsByAsset = new Map<string, DetectionRecord[]>();

  for (const asset of assets) {
    if (asset.fileType !== 'image' && asset.fileType !== 'video') continue;
    if (asset.temporalPhase === 'before') {
      db.prepare(`UPDATE media_assets SET processing_status = 'completed' WHERE id = ?`).run(asset.id);
      continue;
    }

    if (!fs.existsSync(asset.storedPath)) {
      errors.push(`Asset file missing on disk: ${asset.originalName}`);
      continue;
    }

    try {
      db.prepare(`UPDATE media_assets SET processing_status = 'processing' WHERE id = ?`).run(asset.id);

      if (asset.fileType === 'image') {
        const buf = fs.readFileSync(asset.storedPath);
        const w = asset.width ?? 1280;
        const h = asset.height ?? 720;

        const raw = await visionClient.detectObjectsInImage(
          buf,
          asset.mimeType,
          `${asset.sourceType} | ${asset.originalName} | ${asset.metadata.sourceLabel ?? ''}`,
          edgeConfig,
        );

        const createdList: DetectionRecord[] = [];
        for (const d of raw.detections) {
          const bbox = normalizedBoxToPixelBox(d.box_2d, w, h);
          const geo = estimateDetectionGroundLocation(bbox, w, h, asset.metadata);
          const detId = `det_${crypto.randomUUID().slice(0, 10)}`;
          const now = new Date().toISOString();
          const uncertain = d.uncertain || d.confidence < edgeConfig.confidenceThreshold ? 1 : 0;

          db.prepare(
            `INSERT INTO detections (
              id, mission_id, asset_id, object_class, bbox_x, bbox_y, bbox_w, bbox_h,
              confidence, uncertain, track_id, frame_number, video_timestamp_sec,
              lat, lng, alt_m, georef_status, georef_method, positional_uncertainty_m,
              ground_truth_lat, ground_truth_lng, positional_error_m, corrected_by,
              observation_source, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, 'ai_prediction', ?)`,
          ).run(
            detId,
            missionId,
            asset.id,
            d.objectClass,
            bbox.x,
            bbox.y,
            bbox.w,
            bbox.h,
            Number(d.confidence.toFixed(3)),
            uncertain,
            geo.lat,
            geo.lng,
            geo.altM,
            geo.georefStatus,
            geo.georefMethod,
            geo.positionalUncertaintyM,
            now,
          );

          detectionsCreated++;
          createdList.push({
            id: detId,
            missionId,
            assetId: asset.id,
            objectClass: d.objectClass,
            bbox,
            confidence: Number(d.confidence.toFixed(3)),
            uncertain: Boolean(uncertain),
            trackId: null,
            frameNumber: null,
            videoTimestampSec: null,
            lat: geo.lat,
            lng: geo.lng,
            altM: geo.altM,
            georefStatus: geo.georefStatus,
            georefMethod: geo.georefMethod,
            positionalUncertaintyM: geo.positionalUncertaintyM,
            groundTruthLat: null,
            groundTruthLng: null,
            positionalErrorM: null,
            correctedBy: null,
            observationSource: 'ai_prediction',
            createdAt: now,
          });
        }

        const annPath = path.join(params.workRootDir, 'annotated', `${asset.id}.jpg`);
        await renderAnnotatedImage(
          buf,
          w,
          h,
          createdList,
          annPath,
          `${asset.sourceType.toUpperCase()} · ${createdList.length} OBJECTS DETECTED`,
        );

        db.prepare(
          `UPDATE media_assets SET annotated_path = ?, processing_status = 'completed' WHERE id = ?`,
        ).run(annPath, asset.id);
        detectionsByAsset.set(asset.id, createdList);
      } else if (asset.fileType === 'video') {
        const workDir = path.join(params.workRootDir, 'video_work', asset.id);
        const annVideoPath = path.join(params.workRootDir, 'annotated', `${asset.id}.mp4`);
        const videoOut = await processVideoWithDetections({
          videoPath: asset.storedPath,
          workDir,
          annotatedVideoPath: annVideoPath,
          visionClient,
          config: edgeConfig,
          contextHint: `${asset.originalName} | ${asset.metadata.sourceLabel ?? ''}`,
        });

        const createdList: DetectionRecord[] = [];
        for (const fd of videoOut.frameDetections) {
          const geo = estimateDetectionGroundLocation(
            fd.bbox,
            videoOut.width,
            videoOut.height,
            asset.metadata,
          );
          const detId = `det_${crypto.randomUUID().slice(0, 10)}`;
          const now = new Date().toISOString();

          db.prepare(
            `INSERT INTO detections (
              id, mission_id, asset_id, object_class, bbox_x, bbox_y, bbox_w, bbox_h,
              confidence, uncertain, track_id, frame_number, video_timestamp_sec,
              lat, lng, alt_m, georef_status, georef_method, positional_uncertainty_m,
              ground_truth_lat, ground_truth_lng, positional_error_m, corrected_by,
              observation_source, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, 'ai_prediction', ?)`,
          ).run(
            detId,
            missionId,
            asset.id,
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
          detectionsCreated++;
          createdList.push({
            id: detId,
            missionId,
            assetId: asset.id,
            objectClass: fd.objectClass,
            bbox: fd.bbox,
            confidence: fd.confidence,
            uncertain: fd.uncertain,
            trackId: fd.trackId,
            frameNumber: fd.frameNumber,
            videoTimestampSec: fd.timestampSec,
            lat: geo.lat,
            lng: geo.lng,
            altM: geo.altM,
            georefStatus: geo.georefStatus,
            georefMethod: geo.georefMethod,
            positionalUncertaintyM: geo.positionalUncertaintyM,
            groundTruthLat: null,
            groundTruthLng: null,
            positionalErrorM: null,
            correctedBy: null,
            observationSource: 'ai_prediction',
            createdAt: now,
          });
        }

        db.prepare(
          `UPDATE media_assets SET annotated_path = ?, width = ?, height = ?, duration_sec = ?, processing_status = 'completed' WHERE id = ?`,
        ).run(annVideoPath, videoOut.width, videoOut.height, videoOut.durationSec, asset.id);
        detectionsByAsset.set(asset.id, createdList);
      }
    } catch (err) {
      db.prepare(`UPDATE media_assets SET processing_status = 'failed' WHERE id = ?`).run(asset.id);
      errors.push(`Agent 1 failed on ${asset.originalName}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  recordAgentMessage(
    db,
    missionId,
    'Agent 1 (Image Intelligence)',
    'Agent 2 (Damage Assessment)',
    { detectionsCreated, assetsProcessed: detectionsByAsset.size },
    Date.now() - t1,
  );

  // STEP 3: Agent 2 (Damage Assessment Agent, with multi-temporal before/after pairing)
  const t2 = Date.now();
  const beforeImages = assets.filter((a) => a.fileType === 'image' && a.temporalPhase === 'before');

  for (const asset of assets) {
    if (asset.temporalPhase === 'before') continue;
    if (asset.fileType !== 'image') continue;
    if (!fs.existsSync(asset.storedPath)) continue;

    const dets = detectionsByAsset.get(asset.id) ?? [];
    const zoneInfo = inferZoneFromMetadata(asset.metadata, asset.originalName);

    // Match before image by locality/zone hint if available
    const matchedBefore = beforeImages.find((b) => {
      const bZone = inferZoneFromMetadata(b.metadata, b.originalName);
      return bZone.zoneName === zoneInfo.zoneName;
    });

    const summaryMap = new Map<string, number>();
    for (const d of dets) {
      summaryMap.set(d.objectClass, (summaryMap.get(d.objectClass) ?? 0) + 1);
    }
    const detectedSummary =
      summaryMap.size > 0
        ? Array.from(summaryMap.entries())
            .map(([cls, cnt]) => `${cnt}x ${cls}`)
            .join(', ')
        : 'No high-confidence object detections';

    try {
      const afterBuf = fs.readFileSync(asset.storedPath);
      const beforeBuf =
        matchedBefore && fs.existsSync(matchedBefore.storedPath)
          ? fs.readFileSync(matchedBefore.storedPath)
          : undefined;

      const dmg = await visionClient.assessDisasterDamage({
        afterBuffer: afterBuf,
        afterMimeType: asset.mimeType,
        beforeBuffer: beforeBuf,
        beforeMimeType: matchedBefore?.mimeType,
        zoneName: zoneInfo.zoneName,
        detectedSummary,
      });

      const dmgId = `dmg_${crypto.randomUUID().slice(0, 10)}`;
      db.prepare(
        `INSERT INTO damage_assessments (
          id, mission_id, asset_id, before_asset_id, zone_name, disaster_category,
          affected_infrastructure_json, severity, supporting_evidence, confidence,
          uncertain_findings_json, recommended_verification, multi_temporal_notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        dmgId,
        missionId,
        asset.id,
        matchedBefore?.id ?? null,
        zoneInfo.zoneName,
        dmg.disasterCategory,
        JSON.stringify(dmg.affectedInfrastructure),
        dmg.severity,
        dmg.supportingEvidence,
        Number(dmg.confidence.toFixed(3)),
        JSON.stringify(dmg.uncertainFindings),
        dmg.recommendedVerification,
        dmg.multiTemporalNotes ?? null,
        new Date().toISOString(),
      );
      assessmentsCreated++;

      // Propagate blocked road conditions to road_edge_overrides if bridge/road damage is Critical/High
      if (
        (dmg.severity === 'Critical' || dmg.severity === 'High') &&
        dmg.affectedInfrastructure.some((i) => /bridge|road|arterial|highway/i.test(i))
      ) {
        if (zoneInfo.zoneName === 'Adyar') {
          db.prepare(
            `INSERT INTO road_edge_overrides (edge_id, mission_id, status, evidence_source, updated_at)
             VALUES (?, ?, 'blocked', ?, ?)
             ON CONFLICT(edge_id) DO UPDATE SET status=excluded.status, evidence_source=excluded.evidence_source, updated_at=excluded.updated_at`,
          ).run('e_ady_myl', missionId, `Agent 2 Damage Assessment (${dmg.severity})`, new Date().toISOString());
        }
        if (zoneInfo.zoneName === 'Velachery') {
          db.prepare(
            `INSERT INTO road_edge_overrides (edge_id, mission_id, status, evidence_source, updated_at)
             VALUES (?, ?, 'flooded', ?, ?)
             ON CONFLICT(edge_id) DO UPDATE SET status=excluded.status, evidence_source=excluded.evidence_source, updated_at=excluded.updated_at`,
          ).run('e_vel_gui', missionId, `Agent 2 Flood Assessment (${dmg.severity})`, new Date().toISOString());
        }
      }
    } catch (err) {
      errors.push(`Agent 2 failed on ${asset.originalName}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  recordAgentMessage(
    db,
    missionId,
    'Agent 2 (Damage Assessment)',
    'Agent 3 (Geospatial Intelligence)',
    { assessmentsCreated },
    Date.now() - t2,
  );

  // STEP 4 & 5: Agent 3 (Geospatial Intelligence) + Agent 4 (Emergency Prioritisation)
  const t3 = Date.now();
  const dmgRows = db
    .prepare(`SELECT * FROM damage_assessments WHERE mission_id = ?`)
    .all(missionId) as Array<Record<string, unknown>>;
  const sosRows = db
    .prepare(`SELECT * FROM sos_reports WHERE mission_id = ? OR mission_id IS NULL`)
    .all(missionId) as Array<Record<string, unknown>>;
  const allDetections = db
    .prepare(`SELECT * FROM detections WHERE mission_id = ?`)
    .all(missionId) as Array<Record<string, unknown>>;

  const edgeOverrides = db
    .prepare(`SELECT edge_id, status, evidence_source FROM road_edge_overrides WHERE mission_id = ?`)
    .all(missionId) as Array<{ edge_id: string; status: 'accessible' | 'blocked' | 'flooded' | 'unknown'; evidence_source: string }>;

  const missionEdges = buildMissionEdges(
    edgeOverrides.map((e) => ({ edgeId: e.edge_id, status: e.status, evidenceSource: e.evidence_source })),
  );

  // Aggregate intelligence by zone (merging damage assessments + SOS localities)
  const zoneMap = new Map<
    string,
    {
      zoneName: string;
      lat: number | null;
      lng: number | null;
      severity: DisasterSeverity;
      infra: Set<string>;
      evidenceParts: string[];
      assetIds: Set<string>;
      sosCount: number;
      sosPeople: number | null;
    }
  >();

  for (const d of dmgRows) {
    const zName = d.zone_name as string;
    const node = CHENNAI_NODES.find((n) => n.name === zName);
    const cur = zoneMap.get(zName) ?? {
      zoneName: zName,
      lat: node?.lat ?? null,
      lng: node?.lng ?? null,
      severity: d.severity as DisasterSeverity,
      infra: new Set<string>(),
      evidenceParts: [],
      assetIds: new Set<string>(),
      sosCount: 0,
      sosPeople: null,
    };
    if (severityRank(d.severity as DisasterSeverity) > severityRank(cur.severity)) {
      cur.severity = d.severity as DisasterSeverity;
    }
    const infraList = JSON.parse((d.affected_infrastructure_json as string) || '[]') as string[];
    infraList.forEach((item) => cur.infra.add(item));
    cur.evidenceParts.push(d.supporting_evidence as string);
    cur.assetIds.add(d.asset_id as string);
    zoneMap.set(zName, cur);
  }

  for (const sos of sosRows) {
    const sLat = sos.lat as number | null;
    const sLng = sos.lng as number | null;
    let zName = (sos.manual_landmark as string) || 'Unlocated SOS';
    if (sLat !== null && sLng !== null) {
      const nearest = findNearestNode(sLat, sLng, ['locality', 'junction']);
      zName = nearest.node.name;
    } else {
      const matched = CHENNAI_NODES.find((n) =>
        zName.toLowerCase().includes(n.name.toLowerCase()),
      );
      if (matched) zName = matched.name;
    }

    const node = CHENNAI_NODES.find((n) => n.name === zName);
    const cur = zoneMap.get(zName) ?? {
      zoneName: zName,
      lat: node?.lat ?? sLat,
      lng: node?.lng ?? sLng,
      severity: 'Moderate' as DisasterSeverity,
      infra: new Set<string>(),
      evidenceParts: [],
      assetIds: new Set<string>(),
      sosCount: 0,
      sosPeople: null,
    };
    cur.sosCount += 1;
    if (typeof sos.people_affected === 'number') {
      cur.sosPeople = (cur.sosPeople ?? 0) + sos.people_affected;
    }
    cur.evidenceParts.push(`Citizen SOS (${sos.category}): ${sos.description}`);
    zoneMap.set(zName, cur);
  }

  const prioritiesCreatedList: Array<{
    id: string;
    zoneName: string;
    lat: number | null;
    lng: number | null;
    totalScore: number;
    priorityCategory: string;
    roadStatus: string;
    severity: DisasterSeverity;
  }> = [];

  for (const zone of zoneMap.values()) {
    const peopleInZoneAssets = allDetections.filter(
      (det) =>
        det.object_class === 'person' &&
        (zone.assetIds.has(det.asset_id as string) ||
          (zone.lat !== null &&
            zone.lng !== null &&
            det.lat !== null &&
            det.lng !== null &&
            haversineDistanceMeters(zone.lat, zone.lng, det.lat as number, det.lng as number) < 2500)),
    ).length;

    let roadStatus: 'accessible' | 'partial_detour' | 'blocked_isolated' | 'unknown' = 'unknown';
    const zoneNode = CHENNAI_NODES.find((n) => n.name === zone.zoneName);
    if (zoneNode) {
      const routeFromHq = computeShortestAccessibleRoute('base_ndrf_guindy', zoneNode.id, missionEdges, true);
      roadStatus = routeFromHq.roadStatus;
    }

    const computed = computeDeterministicPriority(
      missionId,
      {
        zoneName: zone.zoneName,
        lat: zone.lat,
        lng: zone.lng,
        severity: zone.severity,
        detectedPeopleCount: peopleInZoneAssets,
        sosCount: zone.sosCount,
        sosPeopleReported: zone.sosPeople,
        roadStatus,
        affectedInfrastructure: Array.from(zone.infra),
        supportingEvidence: zone.evidenceParts.join(' | ').slice(0, 600),
      },
      params.weights,
    );

    const priorityId = `pri_${crypto.randomUUID().slice(0, 10)}`;
    db.prepare(
      `INSERT INTO priority_assessments (
        id, mission_id, zone_name, lat, lng, damage_score, people_score,
        accessibility_score, infrastructure_score, total_score, priority_category,
        contributing_factors_json, supporting_evidence, confidence_level,
        missing_data_notes_json, rationale, manual_override_score, override_reason,
        overridden_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
    ).run(
      priorityId,
      missionId,
      computed.zoneName,
      computed.lat,
      computed.lng,
      computed.damageScore,
      computed.peopleScore,
      computed.accessibilityScore,
      computed.infrastructureScore,
      computed.totalScore,
      computed.priorityCategory,
      JSON.stringify(computed.contributingFactors),
      computed.supportingEvidence,
      computed.confidenceLevel,
      JSON.stringify(computed.missingDataNotes),
      computed.rationale,
      new Date().toISOString(),
    );

    prioritiesCreatedList.push({
      id: priorityId,
      zoneName: computed.zoneName,
      lat: computed.lat,
      lng: computed.lng,
      totalScore: computed.totalScore,
      priorityCategory: computed.priorityCategory,
      roadStatus,
      severity: zone.severity,
    });
  }

  recordAgentMessage(
    db,
    missionId,
    'Agent 3 & Agent 4 (Geospatial + Prioritisation)',
    'Agent 5 (Emergency Response Planning)',
    { zonesRanked: prioritiesCreatedList.length },
    Date.now() - t3,
  );

  // STEP 6: Agent 5 (Emergency Response Planning Agent)
  const t4 = Date.now();
  const teamRows = db
    .prepare(`SELECT * FROM rescue_teams ORDER BY availability ASC, capacity DESC`)
    .all() as Array<Record<string, unknown>>;

  const teams: RescueTeam[] = teamRows.map((r) => ({
    id: r.id as string,
    teamId: r.team_id as string,
    teamName: r.team_name as string,
    specialisation: r.specialisation as string,
    capacity: r.capacity as number,
    availability: r.availability as RescueTeam['availability'],
    operatingArea: r.operating_area as string,
    currentAssignment: r.current_assignment as string | null,
    baseLat: r.base_lat as number,
    baseLng: r.base_lng as number,
    resources: JSON.parse(r.resources_json as string),
    isSimulated: Boolean(r.is_simulated),
  }));

  prioritiesCreatedList.sort((a, b) => b.totalScore - a.totalScore);
  const usedTeamIds = new Set<string>();
  let plansCreated = 0;

  for (const pri of prioritiesCreatedList) {
    // Score teams by availability, specialisation match, and proximity
    const scoredTeams = teams
      .map((team) => {
        let fit = 0;
        if (team.availability === 'available') fit += 40;
        else if (team.availability === 'staged') fit += 20;
        else fit -= 20;

        if (usedTeamIds.has(team.teamId)) fit -= 25;
        if (/water|flood|amphibious/i.test(team.specialisation)) fit += 25;
        if (pri.roadStatus === 'blocked_isolated' && /boat|amphibious|water/i.test(team.specialisation)) {
          fit += 30;
        }
        if (pri.lat !== null && pri.lng !== null) {
          const dist = haversineDistanceMeters(team.baseLat, team.baseLng, pri.lat, pri.lng) / 1000;
          fit += Math.max(0, 20 - dist);
        }
        return { team, fit };
      })
      .sort((a, b) => b.fit - a.fit);

    const best = scoredTeams[0]?.team;
    if (!best) continue;
    usedTeamIds.add(best.teamId);

    const startNode = findNearestNode(best.baseLat, best.baseLng).node;
    const endNode = CHENNAI_NODES.find((n) => n.name === pri.zoneName) ??
      (pri.lat !== null && pri.lng !== null ? findNearestNode(pri.lat, pri.lng, ['locality', 'junction']).node : null);

    let routeSummary = 'Direct route cannot be computed (zone coordinates unavailable)';
    let routeCoords: [number, number][] = [];
    let routeDist: number | null = null;
    let routeStatus: 'accessible' | 'partial_detour' | 'blocked_isolated' | 'unknown' = 'unknown';
    let accessNotes = 'Road status unverified.';

    if (endNode) {
      const route = computeShortestAccessibleRoute(startNode.id, endNode.id, missionEdges, true);
      routeSummary = route.reachable
        ? `${route.pathNodeNames.join(' -> ')} (${route.roadNames.join(', ') || 'Local sector'})`
        : `Blocked from ${startNode.name} to ${endNode.name}`;
      routeCoords = route.pathCoords;
      routeDist = route.totalDistanceKm;
      routeStatus = route.roadStatus;
      accessNotes = route.notes;
    }

    const recommendedResources = [
      ...best.resources.vehicles.slice(0, 2),
      ...best.resources.equipment.slice(0, 2),
      best.resources.medicalSupplies,
    ];

    const rationale = `Assigned ${best.teamName} (${best.specialisation}, capacity ${best.capacity}, status: ${best.availability}) to ${pri.zoneName} (Priority ${pri.totalScore}/100 - ${pri.priorityCategory}). ${accessNotes} Simulated resource pending coordinator approval.`;

    db.prepare(
      `INSERT INTO response_plans (
        id, mission_id, priority_id, zone_name, team_id, team_name,
        route_summary, route_path_json, route_distance_km, road_status,
        accessibility_notes, recommended_resources_json, rationale,
        approval_status, coordinator_notes, decided_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?)`,
    ).run(
      `pln_${crypto.randomUUID().slice(0, 10)}`,
      missionId,
      pri.id,
      pri.zoneName,
      best.teamId,
      best.teamName,
      routeSummary,
      JSON.stringify(routeCoords),
      routeDist,
      routeStatus,
      accessNotes,
      JSON.stringify(recommendedResources),
      rationale,
      new Date().toISOString(),
    );
    plansCreated++;
  }

  recordAgentMessage(
    db,
    missionId,
    'Agent 5 (Emergency Response Planning)',
    'Coordinator Dashboard',
    { plansCreated },
    Date.now() - t4,
  );

  writeAuditLog(db, params.actorId, params.actorRole, 'RUN_AGENT_PIPELINE', 'mission', missionId, {
    detectionsCreated,
    assessmentsCreated,
    prioritiesCreated: prioritiesCreatedList.length,
    plansCreated,
    processingTimeMs: Date.now() - startedAt,
  });

  return {
    detectionsCreated,
    assessmentsCreated,
    prioritiesCreated: prioritiesCreatedList.length,
    plansCreated,
    processingTimeMs: Date.now() - startedAt,
    errors,
  };
}
