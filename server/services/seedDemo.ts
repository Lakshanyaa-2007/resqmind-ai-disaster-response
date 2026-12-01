import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import type { CameraMetadata } from '../../src/types/resqmind.ts';
import { renderAnnotatedImage } from './cvPipeline.ts';
import { estimateDetectionGroundLocation } from './georeferencing.ts';
import { buildMissionEdges, computeShortestAccessibleRoute } from './geospatial.ts';
import { computeDeterministicPriority } from './priorityEngine.ts';

const execFileAsync = promisify(execFile);

const DEMO_MISSION_ID = 'msn_chennai_flood_demo';

export async function ensureDemoDataSeeded(db: DatabaseSync, dataRootDir: string): Promise<void> {
  // Always ensure simulated rescue teams exist
  const teamCount = (db.prepare(`SELECT COUNT(*) as cnt FROM rescue_teams`).get() as { cnt: number }).cnt;
  if (teamCount === 0) {
    const teams = [
      {
        id: 'rt_1',
        teamId: 'SIM-NDRF-01',
        teamName: 'NDRF Water Rescue Alpha (Simulated)',
        specialisation: 'Floodwater & Boat Evacuation',
        capacity: 24,
        availability: 'available',
        operatingArea: 'Guindy / Velachery / Adyar',
        currentAssignment: null,
        baseLat: 13.0102,
        baseLng: 80.2135,
        resources: {
          vehicles: ['2x Amphibious Inflatable Rescue Boats', '1x 4x4 Troop Carrier'],
          equipment: ['Life Jackets (40)', 'Thermal Searchlights', 'Throw Lines'],
          medicalSupplies: 'Trauma & Hypothermia First-Aid Kits (20)',
          foodWaterUnits: 250,
        },
      },
      {
        id: 'rt_2',
        teamId: 'SIM-SDRF-02',
        teamName: 'SDRF Urban Debris & Bridge Unit (Simulated)',
        specialisation: 'Debris Clearance & Structural Triage',
        capacity: 18,
        availability: 'available',
        operatingArea: 'Adyar / Mylapore / Saidapet',
        currentAssignment: null,
        baseLat: 13.0732,
        baseLng: 80.2609,
        resources: {
          vehicles: ['1x Heavy Crane Utility Truck', '1x Emergency Support Van'],
          equipment: ['Hydraulic Cutters', 'Chainsaws', 'Portable Floodlights'],
          medicalSupplies: 'Emergency Trauma Pack (12)',
          foodWaterUnits: 120,
        },
      },
      {
        id: 'rt_3',
        teamId: 'SIM-MED-03',
        teamName: 'Chennai Rapid Medical Response (Simulated)',
        specialisation: 'Emergency Medical & Triage',
        capacity: 14,
        availability: 'available',
        operatingArea: 'T. Nagar / Kodambakkam / Saidapet',
        currentAssignment: null,
        baseLat: 13.0537,
        baseLng: 80.2646,
        resources: {
          vehicles: ['2x High-Clearance ALS Ambulances'],
          equipment: ['Portable Defibrillators', 'Oxygen Cylinders', 'Triage Tents'],
          medicalSupplies: 'IV Fluids, Antibiotics & Oral Rehydration (150 kits)',
          foodWaterUnits: 180,
        },
      },
      {
        id: 'rt_4',
        teamId: 'SIM-ENG-04',
        teamName: 'Metro Dewatering & Power Corps (Simulated)',
        specialisation: 'Flood Pumping & Electrical Safety',
        capacity: 16,
        availability: 'staged',
        operatingArea: 'Tambaram / Porur / Velachery',
        currentAssignment: null,
        baseLat: 12.9229,
        baseLng: 80.1145,
        resources: {
          vehicles: ['2x Mobile High-Capacity Pump Trucks'],
          equipment: ['Submersible Dewatering Pumps', 'Insulated Line-Safety Gear'],
          medicalSupplies: 'Standard Field First Aid (8)',
          foodWaterUnits: 100,
        },
      },
      {
        id: 'rt_5',
        teamId: 'SIM-BOAT-05',
        teamName: 'Coastal Relief Boat Detachment (Simulated)',
        specialisation: 'Deep-Water Rooftop Evacuation',
        capacity: 20,
        availability: 'available',
        operatingArea: 'Tambaram / Velachery South',
        currentAssignment: null,
        baseLat: 13.0063,
        baseLng: 80.2577,
        resources: {
          vehicles: ['3x Motorized Fiber Rescue Boats'],
          equipment: ['Drone Tether Relay', 'VHF Marine Radios', 'Floating Stretchers'],
          medicalSupplies: 'Waterborne Medical Kit (15)',
          foodWaterUnits: 300,
        },
      },
    ];

    const stmt = db.prepare(
      `INSERT INTO rescue_teams (
        id, team_id, team_name, specialisation, capacity, availability,
        operating_area, current_assignment, base_lat, base_lng, resources_json, is_simulated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    );
    for (const t of teams) {
      stmt.run(
        t.id,
        t.teamId,
        t.teamName,
        t.specialisation,
        t.capacity,
        t.availability,
        t.operatingArea,
        t.currentAssignment,
        t.baseLat,
        t.baseLng,
        JSON.stringify(t.resources),
      );
    }
  }

  // Check if demo mission already exists
  const existingMission = db
    .prepare(`SELECT id FROM missions WHERE id = ?`)
    .get(DEMO_MISSION_ID) as { id: string } | undefined;
  if (existingMission) return;

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO missions (id, title, disaster_type, region, status, is_demo, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', 1, ?, ?)`,
  ).run(
    DEMO_MISSION_ID,
    'Chennai Monsoon Flood – Demonstration Scenario (Synthetic Demo)',
    'Urban Flood & Infrastructure Disruption',
    'Chennai Metropolitan Region (Demo)',
    now,
    now,
  );

  const demoDir = path.join(dataRootDir, 'demo');
  const annDir = path.join(dataRootDir, 'annotated');
  fs.mkdirSync(demoDir, { recursive: true });
  fs.mkdirSync(annDir, { recursive: true });

  const assetImageDir = path.resolve(process.cwd(), 'src', 'assets', 'images');
  const findGenerated = (prefix: string): string | null => {
    if (!fs.existsSync(assetImageDir)) return null;
    const match = fs.readdirSync(assetImageDir).find((f) => f.startsWith(prefix) && f.endsWith('.jpg'));
    return match ? path.join(assetImageDir, match) : null;
  };

  const velSrc = findGenerated('demo_velachery_flood_uav');
  const adyarBeforeSrc = findGenerated('demo_adyar_bridge_before');
  const adyarAfterSrc = findGenerated('demo_adyar_bridge_after');
  const tambaramSrc = findGenerated('demo_tambaram_rescue_sat');

  const demoAssetsSpec: Array<{
    id: string;
    fileId: string;
    srcPath: string | null;
    filename: string;
    originalName: string;
    sourceType: 'uav_image' | 'satellite_image';
    temporalPhase: 'before' | 'after' | 'single';
    metadata: CameraMetadata;
    sampleDetections: Array<{
      objectClass: string;
      normBox: [number, number, number, number];
      confidence: number;
      uncertain: boolean;
      gtLat?: number;
      gtLng?: number;
    }>;
    sampleDamage?: {
      zoneName: string;
      disasterCategory: string;
      affectedInfrastructure: string[];
      severity: 'Critical' | 'High' | 'Moderate';
      supportingEvidence: string;
      confidence: number;
      uncertainFindings: string[];
      recommendedVerification: string;
      multiTemporalNotes: string | null;
      beforeAssetId: string | null;
    };
  }> = [
    {
      id: 'ast_demo_velachery',
      fileId: 'DEMO-UAV-VEL-01',
      srcPath: velSrc,
      filename: 'velachery_flood_uav_demo.jpg',
      originalName: 'velachery_flood_uav_demo.jpg',
      sourceType: 'uav_image',
      temporalPhase: 'after',
      metadata: {
        lat: 12.9815,
        lng: 80.218,
        altM: 65,
        fovDeg: 78,
        yawDeg: 15,
        pitchDeg: 18,
        gpsAccuracyM: 3.2,
        cameraModel: 'Synthetic Demo UAV Sensor',
        capturedAt: '2026-11-30T14:20:00Z',
        sourceLabel: 'Synthetic Demo UAV Feed – Velachery Residential Sector',
        isSyntheticDemo: true,
      },
      sampleDetections: [
        { objectClass: 'person', normBox: [260, 390, 390, 560], confidence: 0.91, uncertain: false, gtLat: 12.98159, gtLng: 80.21797 },
        { objectClass: 'rescue_boat', normBox: [710, 545, 790, 595], confidence: 0.94, uncertain: false, gtLat: 12.98146, gtLng: 80.21803 },
        { objectClass: 'vehicle', normBox: [645, 495, 700, 550], confidence: 0.88, uncertain: false, gtLat: 12.98151, gtLng: 80.21801 },
        { objectClass: 'floodwater', normBox: [420, 180, 960, 860], confidence: 0.96, uncertain: false },
        { objectClass: 'building', normBox: [220, 315, 675, 595], confidence: 0.93, uncertain: false },
      ],
      sampleDamage: {
        zoneName: 'Velachery',
        disasterCategory: 'Severe Urban Pluvial Flooding',
        affectedInfrastructure: ['Residential Ground Floors', 'Velachery Main Rd Approach', 'Local Power Distribution'],
        severity: 'Critical',
        supportingEvidence: 'Synthetic UAV imagery shows street-level floodwaters submerging parked vehicles while dozens of residents await evacuation on flat apartment rooftops.',
        confidence: 0.91,
        uncertainFindings: ['Exact water depth at street crown cannot be measured solely from oblique RGB imagery'],
        recommendedVerification: 'Deploy amphibious boat scout along Velachery Main Rd to confirm safe water draft and rooftop access.',
        multiTemporalNotes: null,
        beforeAssetId: null,
      },
    },
    {
      id: 'ast_demo_adyar_before',
      fileId: 'DEMO-UAV-ADY-PRE',
      srcPath: adyarBeforeSrc,
      filename: 'adyar_bridge_before_demo.jpg',
      originalName: 'adyar_bridge_before_demo.jpg',
      sourceType: 'uav_image',
      temporalPhase: 'before',
      metadata: {
        lat: 13.0124,
        lng: 80.2586,
        altM: 75,
        fovDeg: 80,
        yawDeg: 0,
        pitchDeg: 22,
        gpsAccuracyM: 3.0,
        cameraModel: 'Synthetic Demo UAV Baseline',
        capturedAt: '2026-10-12T10:00:00Z',
        sourceLabel: 'Synthetic Demo Pre-Disaster Baseline – Adyar River Bridge',
        isSyntheticDemo: true,
      },
      sampleDetections: [],
    },
    {
      id: 'ast_demo_adyar_after',
      fileId: 'DEMO-UAV-ADY-POST',
      srcPath: adyarAfterSrc,
      filename: 'adyar_bridge_after_demo.jpg',
      originalName: 'adyar_bridge_after_demo.jpg',
      sourceType: 'uav_image',
      temporalPhase: 'after',
      metadata: {
        lat: 13.0124,
        lng: 80.2586,
        altM: 75,
        fovDeg: 80,
        yawDeg: 0,
        pitchDeg: 22,
        gpsAccuracyM: 3.0,
        cameraModel: 'Synthetic Demo UAV Sensor',
        capturedAt: '2026-11-30T15:05:00Z',
        sourceLabel: 'Synthetic Demo Post-Flood UAV – Adyar River Bridge',
        isSyntheticDemo: true,
      },
      sampleDetections: [
        { objectClass: 'debris', normBox: [535, 310, 745, 575], confidence: 0.92, uncertain: false, gtLat: 13.01244, gtLng: 80.25852 },
        { objectClass: 'vehicle', normBox: [480, 280, 525, 335], confidence: 0.87, uncertain: false, gtLat: 13.01256, gtLng: 80.25841 },
        { objectClass: 'floodwater', normBox: [220, 420, 560, 760], confidence: 0.95, uncertain: false },
        { objectClass: 'damaged_infrastructure', normBox: [550, 320, 730, 570], confidence: 0.78, uncertain: true },
      ],
      sampleDamage: {
        zoneName: 'Adyar',
        disasterCategory: 'Riverine Overflow & Arterial Road Blockage',
        affectedInfrastructure: ['Adyar Bridge Deck', 'Santhome Approach Road', 'Riverside Retaining Edge'],
        severity: 'High',
        supportingEvidence: 'Multi-temporal comparison against baseline shows swollen muddy river overflowing approach lanes and uprooted tree/structural debris blocking southbound bridge traffic.',
        confidence: 0.89,
        uncertainFindings: ['Bridge pier scour beneath high water line is obscured and requires engineering inspection'],
        recommendedVerification: 'Dispatch debris clearance unit and civil engineer to inspect bridge deck guardrails and clear fallen tree.',
        multiTemporalNotes: 'Before-image shows clear 4-lane traffic; after-image shows full lane obstruction by fallen tree debris and inundated west bank.',
        beforeAssetId: 'ast_demo_adyar_before',
      },
    },
    {
      id: 'ast_demo_tambaram_sat',
      fileId: 'DEMO-SAT-TAM-01',
      srcPath: tambaramSrc,
      filename: 'tambaram_railway_sat_demo.jpg',
      originalName: 'tambaram_railway_sat_demo.jpg',
      sourceType: 'satellite_image',
      temporalPhase: 'after',
      // Intentionally omit altitude & FOV to demonstrate strict anti-hallucination georeferencing rules
      metadata: {
        lat: 12.9249,
        lng: 80.1000,
        altM: null,
        fovDeg: null,
        cameraModel: 'Synthetic Uncalibrated Satellite Tile (No Altitude/FOV)',
        capturedAt: '2026-11-30T11:30:00Z',
        sourceLabel: 'Synthetic Demo Satellite Tile – Tambaram Corridor (Missing Camera Intrinsics)',
        isSyntheticDemo: true,
      },
      sampleDetections: [
        { objectClass: 'floodwater', normBox: [260, 120, 740, 880], confidence: 0.9, uncertain: false },
        { objectClass: 'building', normBox: [140, 340, 520, 760], confidence: 0.86, uncertain: false },
        { objectClass: 'road', normBox: [120, 80, 900, 920], confidence: 0.62, uncertain: true },
      ],
      sampleDamage: {
        zoneName: 'Tambaram',
        disasterCategory: 'Suburban Floodplain & Rail Corridor Inundation',
        affectedInfrastructure: ['Suburban Arterial Streets', 'Low-lying Residential Blocks', 'Railway Embankment Perimeter'],
        severity: 'High',
        supportingEvidence: 'Overhead satellite frame indicates extensive standing floodwater surrounding residential grid adjacent to railway corridor.',
        confidence: 0.82,
        uncertainFindings: ['Camera altitude/orthorectification RPC metadata unavailable; detection coordinates withheld until calibrated'],
        recommendedVerification: 'Supply ortho-rectification GCPs or UAV overpass with GNSS/altitude telemetry for Tambaram.',
        multiTemporalNotes: null,
        beforeAssetId: null,
      },
    },
  ];

  for (const spec of demoAssetsSpec) {
    if (!spec.srcPath || !fs.existsSync(spec.srcPath)) continue;
    const destPath = path.join(demoDir, spec.filename);
    fs.copyFileSync(spec.srcPath, destPath);
    const buf = fs.readFileSync(destPath);
    const sharpMeta = await sharp(buf).metadata();
    const w = sharpMeta.width ?? 1280;
    const h = sharpMeta.height ?? 720;

    let annotatedPath: string | null = null;
    const drawDets = spec.sampleDetections.map((sd) => {
      const [ymin, xmin, ymax, xmax] = sd.normBox;
      const bbox = {
        x: Math.round((xmin / 1000) * w),
        y: Math.round((ymin / 1000) * h),
        w: Math.round(((xmax - xmin) / 1000) * w),
        h: Math.round(((ymax - ymin) / 1000) * h),
      };
      return { ...sd, bbox };
    });

    if (drawDets.length > 0) {
      annotatedPath = path.join(annDir, `${spec.id}.jpg`);
      await renderAnnotatedImage(
        buf,
        w,
        h,
        drawDets,
        annotatedPath,
        `DEMO ${spec.sourceType.toUpperCase()} · ${drawDets.length} DETECTIONS`,
      );
    }

    db.prepare(
      `INSERT INTO media_assets (
        id, mission_id, file_id, filename, original_name, file_type, mime_type,
        source_type, temporal_phase, disaster_type, file_size, width, height,
        duration_sec, stored_path, annotated_path, metadata_json, processing_status, uploaded_at
      ) VALUES (?, ?, ?, ?, ?, 'image', 'image/jpeg', ?, ?, 'Flood', ?, ?, ?, NULL, ?, ?, ?, 'completed', ?)`,
    ).run(
      spec.id,
      DEMO_MISSION_ID,
      spec.fileId,
      spec.filename,
      spec.originalName,
      spec.sourceType,
      spec.temporalPhase,
      buf.length,
      w,
      h,
      destPath,
      annotatedPath,
      JSON.stringify(spec.metadata),
      now,
    );

    for (const d of drawDets) {
      const geo = estimateDetectionGroundLocation(d.bbox, w, h, spec.metadata);
      const posErr =
        geo.lat !== null && geo.lng !== null && d.gtLat !== undefined && d.gtLng !== undefined
          ? Number(
              (
                Math.hypot((geo.lat - d.gtLat) * 111320, (geo.lng - d.gtLng) * 108400)
              ).toFixed(2),
            )
          : null;

      db.prepare(
        `INSERT INTO detections (
          id, mission_id, asset_id, object_class, bbox_x, bbox_y, bbox_w, bbox_h,
          confidence, uncertain, track_id, frame_number, video_timestamp_sec,
          lat, lng, alt_m, georef_status, georef_method, positional_uncertainty_m,
          ground_truth_lat, ground_truth_lng, positional_error_m, corrected_by,
          observation_source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'direct_observation', ?)`,
      ).run(
        `det_${spec.id.slice(-4)}_${Math.random().toString(36).slice(2, 7)}`,
        DEMO_MISSION_ID,
        spec.id,
        d.objectClass,
        d.bbox.x,
        d.bbox.y,
        d.bbox.w,
        d.bbox.h,
        d.confidence,
        d.uncertain ? 1 : 0,
        geo.lat,
        geo.lng,
        geo.altM,
        geo.georefStatus,
        geo.georefMethod,
        geo.positionalUncertaintyM,
        d.gtLat ?? null,
        d.gtLng ?? null,
        posErr,
        now,
      );
    }

    if (spec.sampleDamage) {
      db.prepare(
        `INSERT INTO damage_assessments (
          id, mission_id, asset_id, before_asset_id, zone_name, disaster_category,
          affected_infrastructure_json, severity, supporting_evidence, confidence,
          uncertain_findings_json, recommended_verification, multi_temporal_notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        `dmg_${spec.id.slice(-6)}`,
        DEMO_MISSION_ID,
        spec.id,
        spec.sampleDamage.beforeAssetId,
        spec.sampleDamage.zoneName,
        spec.sampleDamage.disasterCategory,
        JSON.stringify(spec.sampleDamage.affectedInfrastructure),
        spec.sampleDamage.severity,
        spec.sampleDamage.supportingEvidence,
        spec.sampleDamage.confidence,
        JSON.stringify(spec.sampleDamage.uncertainFindings),
        spec.sampleDamage.recommendedVerification,
        spec.sampleDamage.multiTemporalNotes,
        now,
      );
    }
  }

  // Generate a real synthetic 5-second UAV MP4 flyover video using ffmpeg for the Annotated Videos workflow
  if (velSrc && fs.existsSync(velSrc)) {
    const demoVideoPath = path.join(demoDir, 'chennai_velachery_uav_sweep_demo.mp4');
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-loop',
        '1',
        '-i',
        velSrc,
        '-vf',
        "scale=1280:720,zoompan=z='min(zoom+0.002,1.15)':d=100:s=960x540:fps=20",
        '-t',
        '4',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        demoVideoPath,
      ]);

      const vStat = fs.statSync(demoVideoPath);
      db.prepare(
        `INSERT INTO media_assets (
          id, mission_id, file_id, filename, original_name, file_type, mime_type,
          source_type, temporal_phase, disaster_type, file_size, width, height,
          duration_sec, stored_path, annotated_path, metadata_json, processing_status, uploaded_at
        ) VALUES (?, ?, ?, ?, ?, 'video', 'video/mp4', 'uav_video', 'after', 'Flood', ?, 960, 540, 4.0, ?, NULL, ?, 'pending', ?)`,
      ).run(
        'ast_demo_uav_video',
        DEMO_MISSION_ID,
        'DEMO-VID-VEL-01',
        'chennai_velachery_uav_sweep_demo.mp4',
        'chennai_velachery_uav_sweep_demo.mp4',
        vStat.size,
        demoVideoPath,
        JSON.stringify({
          lat: 12.9815,
          lng: 80.218,
          altM: 65,
          fovDeg: 78,
          yawDeg: 15,
          pitchDeg: 18,
          gpsAccuracyM: 3.5,
          sourceLabel: 'Synthetic Demo UAV Video Clip – Velachery Flyover',
          isSyntheticDemo: true,
        }),
        now,
      );
    } catch {
      // Non-fatal if ffmpeg zoompan unavailable
    }
  }

  // Seed Road Edge Overrides matching demo damage
  db.prepare(
    `INSERT OR IGNORE INTO road_edge_overrides (edge_id, mission_id, status, evidence_source, updated_at)
     VALUES ('e_ady_myl', ?, 'blocked', 'Demo UAV Adyar Bridge debris blockage', ?)`,
  ).run(DEMO_MISSION_ID, now);
  db.prepare(
    `INSERT OR IGNORE INTO road_edge_overrides (edge_id, mission_id, status, evidence_source, updated_at)
     VALUES ('e_vel_gui', ?, 'flooded', 'Demo UAV Velachery street inundation', ?)`,
  ).run(DEMO_MISSION_ID, now);

  // Seed Demonstration SOS Reports (clearly tagged as demo scenarios)
  const demoSos = [
    {
      id: 'sos_demo_1',
      incidentId: 'SOS-DEMO-1041',
      category: 'Trapped on Rooftop',
      description: '[DEMO] 6 residents including elderly person stranded on 2nd-floor terrace near Velachery Bypass.',
      people: 6,
      lat: 12.9809,
      lng: 80.2188,
      landmark: 'Velachery – Vijaya Nagar Bus Stand (Demo)',
      status: 'triaged',
    },
    {
      id: 'sos_demo_2',
      incidentId: 'SOS-DEMO-1042',
      category: 'Medical Emergency',
      description: '[DEMO] Dialysis patient needs evacuation near Saidapet railway subway approach.',
      people: 2,
      lat: 13.0213,
      lng: 80.2231,
      landmark: 'Saidapet – Jones Road (Demo)',
      status: 'received',
    },
    {
      id: 'sos_demo_3',
      incidentId: 'SOS-DEMO-1043',
      category: 'Blocked Road / Fallen Utility Pole',
      description: '[DEMO] Fallen utility pole and flooded lane blocking ambulance access in Kodambakkam.',
      people: 3,
      lat: 13.0521,
      lng: 80.2255,
      landmark: 'Kodambakkam – Arcot Road Junction (Demo)',
      status: 'received',
    },
  ];
  const sosStmt = db.prepare(
    `INSERT INTO sos_reports (
      id, incident_id, mission_id, category, description, people_affected,
      lat, lng, location_source, manual_landmark, contact_name, contact_phone,
      consent_given, photo_path, voice_path, voice_transcript, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'gps', ?, 'Demo Citizen Contact', 'Protected (Demo)', 1, NULL, NULL, NULL, ?, ?)`,
  );
  for (const s of demoSos) {
    sosStmt.run(s.id, s.incidentId, DEMO_MISSION_ID, s.category, s.description, s.people, s.lat, s.lng, s.landmark, s.status, now);
  }

  // Seed deterministic Priority Assessments and initial Response Plans for demo mission
  const missionEdges = buildMissionEdges([
    { edgeId: 'e_ady_myl', status: 'blocked', evidenceSource: 'Demo UAV Adyar Bridge debris blockage' },
    { edgeId: 'e_vel_gui', status: 'flooded', evidenceSource: 'Demo UAV Velachery street inundation' },
  ]);

  const demoZones = [
    {
      zoneName: 'Velachery',
      lat: 12.9815,
      lng: 80.218,
      severity: 'Critical' as const,
      detectedPeopleCount: 1,
      sosCount: 1,
      sosPeopleReported: 6,
      nodeId: 'velachery',
      infra: ['Residential Ground Floors', 'Velachery Main Rd Approach', 'Local Power Distribution'],
      evidence: 'Demo UAV rooftop crowd detection + Citizen SOS-DEMO-1041 (6 stranded residents).',
      teamId: 'SIM-NDRF-01',
      teamName: 'NDRF Water Rescue Alpha (Simulated)',
      resources: ['2x Amphibious Inflatable Rescue Boats', 'Life Jackets (40)', 'Trauma & Hypothermia First-Aid Kits (20)'],
    },
    {
      zoneName: 'Adyar',
      lat: 13.0012,
      lng: 80.2565,
      severity: 'High' as const,
      detectedPeopleCount: 0,
      sosCount: 0,
      sosPeopleReported: null,
      nodeId: 'adyar',
      infra: ['Adyar Bridge Deck', 'Santhome Approach Road'],
      evidence: 'Before/After UAV comparison confirms fallen tree debris and river overflow on Adyar Bridge.',
      teamId: 'SIM-SDRF-02',
      teamName: 'SDRF Urban Debris & Bridge Unit (Simulated)',
      resources: ['1x Heavy Crane Utility Truck', 'Hydraulic Cutters', 'Chainsaws'],
    },
    {
      zoneName: 'Tambaram',
      lat: 12.9249,
      lng: 80.1,
      severity: 'High' as const,
      detectedPeopleCount: 0,
      sosCount: 0,
      sosPeopleReported: null,
      nodeId: 'tambaram',
      infra: ['Suburban Arterial Streets', 'Railway Embankment Perimeter'],
      evidence: 'Demo satellite tile shows broad floodplain inundation (georeferencing withheld pending calibration).',
      teamId: 'SIM-BOAT-05',
      teamName: 'Coastal Relief Boat Detachment (Simulated)',
      resources: ['3x Motorized Fiber Rescue Boats', 'Drone Tether Relay', 'Waterborne Medical Kit (15)'],
    },
    {
      zoneName: 'Kodambakkam',
      lat: 13.0521,
      lng: 80.2255,
      severity: 'Moderate' as const,
      detectedPeopleCount: 0,
      sosCount: 1,
      sosPeopleReported: 3,
      nodeId: 'kodambakkam',
      infra: ['Arcot Rd Utility Line'],
      evidence: 'Citizen SOS-DEMO-1043 reporting fallen pole and blocked lane.',
      teamId: 'SIM-MED-03',
      teamName: 'Chennai Rapid Medical Response (Simulated)',
      resources: ['2x High-Clearance ALS Ambulances', 'IV Fluids & Oral Rehydration (150 kits)'],
    },
    {
      zoneName: 'Saidapet',
      lat: 13.0213,
      lng: 80.2231,
      severity: 'Moderate' as const,
      detectedPeopleCount: 0,
      sosCount: 1,
      sosPeopleReported: 2,
      nodeId: 'saidapet',
      infra: ['Saidapet Railway Subway'],
      evidence: 'Citizen SOS-DEMO-1042 medical evacuation request.',
      teamId: 'SIM-ENG-04',
      teamName: 'Metro Dewatering & Power Corps (Simulated)',
      resources: ['2x Mobile High-Capacity Pump Trucks', 'Submersible Dewatering Pumps'],
    },
  ];

  for (const dz of demoZones) {
    const route = computeShortestAccessibleRoute('base_ndrf_guindy', dz.nodeId, missionEdges, true);
    const pri = computeDeterministicPriority(DEMO_MISSION_ID, {
      zoneName: dz.zoneName,
      lat: dz.lat,
      lng: dz.lng,
      severity: dz.severity,
      detectedPeopleCount: dz.detectedPeopleCount,
      sosCount: dz.sosCount,
      sosPeopleReported: dz.sosPeopleReported,
      roadStatus: route.roadStatus,
      affectedInfrastructure: dz.infra,
      supportingEvidence: dz.evidence,
    });
    const priId = `pri_demo_${dz.nodeId}`;
    db.prepare(
      `INSERT INTO priority_assessments (
        id, mission_id, zone_name, lat, lng, damage_score, people_score,
        accessibility_score, infrastructure_score, total_score, priority_category,
        contributing_factors_json, supporting_evidence, confidence_level,
        missing_data_notes_json, rationale, manual_override_score, override_reason,
        overridden_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
    ).run(
      priId,
      DEMO_MISSION_ID,
      pri.zoneName,
      pri.lat,
      pri.lng,
      pri.damageScore,
      pri.peopleScore,
      pri.accessibilityScore,
      pri.infrastructureScore,
      pri.totalScore,
      pri.priorityCategory,
      JSON.stringify(pri.contributingFactors),
      pri.supportingEvidence,
      pri.confidenceLevel,
      JSON.stringify(pri.missingDataNotes),
      pri.rationale,
      now,
    );

    db.prepare(
      `INSERT INTO response_plans (
        id, mission_id, priority_id, zone_name, team_id, team_name,
        route_summary, route_path_json, route_distance_km, road_status,
        accessibility_notes, recommended_resources_json, rationale,
        approval_status, coordinator_notes, decided_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?)`,
    ).run(
      `pln_demo_${dz.nodeId}`,
      DEMO_MISSION_ID,
      priId,
      dz.zoneName,
      dz.teamId,
      dz.teamName,
      route.reachable ? `${route.pathNodeNames.join(' -> ')} (${route.roadNames.join(', ')})` : 'No passable road route',
      JSON.stringify(route.pathCoords),
      route.totalDistanceKm,
      route.roadStatus,
      route.notes,
      JSON.stringify(dz.resources),
      `Recommended ${dz.teamName} for ${dz.zoneName} (Priority ${pri.totalScore}/100 - ${pri.priorityCategory}). Simulated resource awaiting coordinator approval.`,
      now,
    );
  }
}
