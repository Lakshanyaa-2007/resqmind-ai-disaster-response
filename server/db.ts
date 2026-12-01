import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export interface AppDatabase {
  db: DatabaseSync;
  close: () => void;
}

export function createDatabase(dbPath?: string): AppDatabase {
  const targetPath = dbPath ?? path.resolve(process.cwd(), 'data', 'resqmind.sqlite');
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('coordinator', 'analyst', 'viewer')),
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS missions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      disaster_type TEXT NOT NULL,
      region TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'monitoring', 'closed')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
      file_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      file_type TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      source_type TEXT NOT NULL,
      temporal_phase TEXT NOT NULL CHECK (temporal_phase IN ('before', 'after', 'single')),
      disaster_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      duration_sec REAL,
      stored_path TEXT NOT NULL,
      annotated_path TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      processing_status TEXT NOT NULL DEFAULT 'pending',
      uploaded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS detections (
      id TEXT PRIMARY KEY,
      mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
      asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
      object_class TEXT NOT NULL,
      bbox_x REAL NOT NULL,
      bbox_y REAL NOT NULL,
      bbox_w REAL NOT NULL,
      bbox_h REAL NOT NULL,
      confidence REAL NOT NULL,
      uncertain INTEGER NOT NULL DEFAULT 0,
      track_id TEXT,
      frame_number INTEGER,
      video_timestamp_sec REAL,
      lat REAL,
      lng REAL,
      alt_m REAL,
      georef_status TEXT NOT NULL,
      georef_method TEXT,
      positional_uncertainty_m REAL,
      ground_truth_lat REAL,
      ground_truth_lng REAL,
      positional_error_m REAL,
      corrected_by TEXT,
      observation_source TEXT NOT NULL DEFAULT 'ai_prediction',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS damage_assessments (
      id TEXT PRIMARY KEY,
      mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
      asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
      before_asset_id TEXT,
      zone_name TEXT NOT NULL,
      disaster_category TEXT NOT NULL,
      affected_infrastructure_json TEXT NOT NULL,
      severity TEXT NOT NULL,
      supporting_evidence TEXT NOT NULL,
      confidence REAL NOT NULL,
      uncertain_findings_json TEXT NOT NULL,
      recommended_verification TEXT NOT NULL,
      multi_temporal_notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sos_reports (
      id TEXT PRIMARY KEY,
      incident_id TEXT UNIQUE NOT NULL,
      mission_id TEXT REFERENCES missions(id) ON DELETE SET NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      people_affected INTEGER,
      lat REAL,
      lng REAL,
      location_source TEXT NOT NULL CHECK (location_source IN ('gps', 'manual')),
      manual_landmark TEXT,
      contact_name TEXT,
      contact_phone TEXT,
      consent_given INTEGER NOT NULL DEFAULT 0,
      photo_path TEXT,
      voice_path TEXT,
      voice_transcript TEXT,
      status TEXT NOT NULL DEFAULT 'received',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS priority_assessments (
      id TEXT PRIMARY KEY,
      mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
      zone_name TEXT NOT NULL,
      lat REAL,
      lng REAL,
      damage_score REAL NOT NULL,
      people_score REAL NOT NULL,
      accessibility_score REAL NOT NULL,
      infrastructure_score REAL NOT NULL,
      total_score REAL NOT NULL,
      priority_category TEXT NOT NULL,
      contributing_factors_json TEXT NOT NULL,
      supporting_evidence TEXT NOT NULL,
      confidence_level TEXT NOT NULL,
      missing_data_notes_json TEXT NOT NULL DEFAULT '[]',
      rationale TEXT NOT NULL,
      manual_override_score REAL,
      override_reason TEXT,
      overridden_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rescue_teams (
      id TEXT PRIMARY KEY,
      team_id TEXT UNIQUE NOT NULL,
      team_name TEXT NOT NULL,
      specialisation TEXT NOT NULL,
      capacity INTEGER NOT NULL,
      availability TEXT NOT NULL CHECK (availability IN ('available', 'staged', 'deployed')),
      operating_area TEXT NOT NULL,
      current_assignment TEXT,
      base_lat REAL NOT NULL,
      base_lng REAL NOT NULL,
      resources_json TEXT NOT NULL,
      is_simulated INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS response_plans (
      id TEXT PRIMARY KEY,
      mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
      priority_id TEXT NOT NULL REFERENCES priority_assessments(id) ON DELETE CASCADE,
      zone_name TEXT NOT NULL,
      team_id TEXT NOT NULL,
      team_name TEXT NOT NULL,
      route_summary TEXT NOT NULL,
      route_path_json TEXT NOT NULL DEFAULT '[]',
      route_distance_km REAL,
      road_status TEXT NOT NULL,
      accessibility_notes TEXT NOT NULL,
      recommended_resources_json TEXT NOT NULL,
      rationale TEXT NOT NULL,
      approval_status TEXT NOT NULL DEFAULT 'pending',
      coordinator_notes TEXT,
      decided_by TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS road_edge_overrides (
      edge_id TEXT PRIMARY KEY,
      mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('accessible', 'blocked', 'flooded', 'unknown')),
      evidence_source TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_messages (
      id TEXT PRIMARY KEY,
      mission_id TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
      from_agent TEXT NOT NULL,
      to_agent TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      processing_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
  `);

  return {
    db,
    close: () => db.close(),
  };
}

export function writeAuditLog(
  db: DatabaseSync,
  actorId: string,
  actorRole: string,
  action: string,
  targetType: string,
  targetId: string,
  details: Record<string, unknown> = {},
): void {
  const id = `aud_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO audit_logs (id, actor_id, actor_role, action, target_type, target_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, actorId, actorRole, action, targetType, targetId, JSON.stringify(details), now);
}
