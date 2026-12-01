import React, { useState } from 'react';
import { UploadCloud } from 'lucide-react';
import { api } from '../api/client';
import type { AuthUser, MediaAsset, MediaSourceType, TemporalPhase } from '../types/resqmind';

interface DataUploadViewProps {
  missionId: string;
  missionTitle: string;
  assets: MediaAsset[];
  user: AuthUser | null;
  onUploaded: () => void;
  onRequireAuth: () => void;
}

export const DataUploadView: React.FC<DataUploadViewProps> = ({
  missionId,
  missionTitle,
  assets,
  user,
  onUploaded,
  onRequireAuth,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [sourceType, setSourceType] = useState<MediaSourceType>('uav_image');
  const [temporalPhase, setTemporalPhase] = useState<TemporalPhase>('after');
  const [disasterType, setDisasterType] = useState('Flood');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [altM, setAltM] = useState('');
  const [fovDeg, setFovDeg] = useState('');
  const [yawDeg, setYawDeg] = useState('');
  const [pitchDeg, setPitchDeg] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const canUpload = Boolean(user && (user.role === 'coordinator' || user.role === 'analyst'));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Please select a file to upload.');
      return;
    }
    setError(null);
    setSuccessMsg(null);
    setUploading(true);

    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('sourceType', sourceType);
      fd.append('temporalPhase', temporalPhase);
      fd.append('disasterType', disasterType);
      fd.append(
        'metadataJson',
        JSON.stringify({
          lat: lat ? Number(lat) : null,
          lng: lng ? Number(lng) : null,
          altM: altM ? Number(altM) : null,
          fovDeg: fovDeg ? Number(fovDeg) : null,
          yawDeg: yawDeg ? Number(yawDeg) : null,
          pitchDeg: pitchDeg ? Number(pitchDeg) : null,
          sourceLabel: sourceLabel || null,
        }),
      );

      const res = await api.uploadAsset(missionId, fd);
      setSuccessMsg(`Uploaded ${res.asset.originalName} (${res.asset.fileId}). Ready for agent analysis.`);
      setFile(null);
      onUploaded();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-7">
        <h2 className="text-base font-semibold text-slate-900">Multimodal Disaster Data Upload</h2>
        <p className="mt-1 text-xs text-slate-500">
          Target Mission: <span className="font-semibold text-slate-800">{missionTitle}</span> · Supports JPG, JPEG, PNG, MP4 (up to 50 MB), CSV, GeoJSON, and JSON camera metadata.
        </p>

        {!canUpload ? (
          <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm text-slate-600">
            Authorised coordinator or analyst authentication is required to ingest imagery, UAV videos, or geographic metadata into a mission.
            <div className="mt-3">
              <button
                type="button"
                onClick={onRequireAuth}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Sign In to Upload Data
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5">
              <label className="flex cursor-pointer flex-col items-center justify-center text-center">
                <UploadCloud className="h-7 w-7 text-slate-400" />
                <span className="mt-2 text-sm font-medium text-slate-800">
                  {file ? file.name : 'Choose satellite/UAV image, MP4 video, CSV, or GeoJSON'}
                </span>
                <span className="mt-1 text-xs text-slate-500">
                  EXIF GPS, altitude, and focal length are automatically extracted when present
                </span>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.mp4,.csv,.geojson,.json"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="sr-only"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Data Source Type</label>
                <select
                  value={sourceType}
                  onChange={(e) => setSourceType(e.target.value as MediaSourceType)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value="uav_image">UAV / Drone Image</option>
                  <option value="satellite_image">Satellite Image</option>
                  <option value="uav_video">UAV Video (MP4)</option>
                  <option value="gnss_metadata">GNSS / Camera Metadata</option>
                  <option value="geo_dataset">CSV / GeoJSON Dataset</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Temporal Phase</label>
                <select
                  value={temporalPhase}
                  onChange={(e) => setTemporalPhase(e.target.value as TemporalPhase)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                >
                  <option value="after">After Disaster</option>
                  <option value="before">Before Disaster (Baseline)</option>
                  <option value="single">Single Snapshot</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Disaster Category</label>
                <input
                  type="text"
                  value={disasterType}
                  onChange={(e) => setDisasterType(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4">
              <div className="mb-2 text-xs font-semibold text-slate-700">
                Optional GNSS & Camera Telemetry (Leave blank if unavailable — coordinates are never fabricated)
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <input
                  type="number"
                  step="any"
                  placeholder="Latitude (e.g. 12.9815)"
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Longitude (e.g. 80.2180)"
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Altitude AGL (m)"
                  value={altM}
                  onChange={(e) => setAltM(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Camera FOV (deg)"
                  value={fovDeg}
                  onChange={(e) => setFovDeg(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Yaw / Heading (deg)"
                  value={yawDeg}
                  onChange={(e) => setYawDeg(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Pitch Tilt (deg)"
                  value={pitchDeg}
                  onChange={(e) => setPitchDeg(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>
              <input
                type="text"
                placeholder="Sector / Source Label (e.g. Velachery Bypass UAV Run 2)"
                value={sourceLabel}
                onChange={(e) => setSourceLabel(e.target.value)}
                className="mt-3 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>

            {error && <p className="text-xs font-medium text-red-600">{error}</p>}
            {successMsg && <p className="text-xs font-medium text-emerald-700">{successMsg}</p>}

            <button
              type="submit"
              disabled={uploading || !file}
              className="rounded-lg bg-orange-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              {uploading ? 'Validating & Uploading...' : 'Upload to Mission'}
            </button>
          </form>
        )}
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-5">
        <h3 className="text-sm font-semibold text-slate-900">Mission Upload Queue</h3>
        <p className="mt-0.5 text-xs text-slate-500">
          {assets.length} validated files stored for this mission
        </p>

        <div className="mt-4 divide-y divide-slate-100">
          {assets.map((a) => (
            <div key={a.id} className="py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-semibold text-slate-900">{a.originalName}</span>
                <span className="font-mono text-xs text-slate-500 shrink-0">{a.processingStatus}</span>
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {a.fileId} · {a.sourceType} · {a.temporalPhase} · {(a.fileSize / 1024).toFixed(0)} KB
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
