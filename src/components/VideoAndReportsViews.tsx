import React, { useEffect, useState } from 'react';
import { Download, Film, Play, ShieldCheck } from 'lucide-react';
import { api } from '../api/client';
import type {
  AuditLog,
  AuthUser,
  DetectionRecord,
  EdgeInferenceConfig,
  GeorefAccuracyMetrics,
  MediaAsset,
} from '../types/resqmind';

interface AnnotatedVideosViewProps {
  missionId: string;
  assets: MediaAsset[];
  detections: DetectionRecord[];
  user: AuthUser | null;
  onUpdated: () => void;
  onRequireAuth: () => void;
}

export const AnnotatedVideosView: React.FC<AnnotatedVideosViewProps> = ({
  missionId,
  assets,
  detections,
  user,
  onUpdated,
  onRequireAuth,
}) => {
  const videoAssets = assets.filter((a) => a.fileType === 'video');
  const [selectedId, setSelectedId] = useState(videoAssets[0]?.id ?? '');
  const [processing, setProcessing] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeVideo = videoAssets.find((v) => v.id === selectedId) ?? videoAssets[0];
  const videoDetections = detections.filter((d) => activeVideo && d.assetId === activeVideo.id);
  const canProcess = Boolean(user && (user.role === 'coordinator' || user.role === 'analyst'));

  const handleRunVideoPipeline = async () => {
    if (!activeVideo) return;
    if (!canProcess) {
      onRequireAuth();
      return;
    }
    setProcessing(true);
    setError(null);
    setResultMsg(null);
    try {
      const res = await api.processVideo(missionId, activeVideo.id);
      setResultMsg(
        `Processed ${res.framesProcessed} frames (${res.durationSec}s clip) with ${res.detectionsCount} tracked detections and generated annotated MP4.`,
      );
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Video annotation failed.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold text-slate-700">UAV Video Asset:</label>
          <select
            value={activeVideo?.id ?? ''}
            onChange={(e) => setSelectedId(e.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium"
          >
            {videoAssets.length === 0 ? (
              <option value="">No MP4 videos uploaded yet</option>
            ) : (
              videoAssets.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.originalName} ({v.durationSec ?? '?'}s · {v.processingStatus})
                </option>
              ))
            )}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeVideo && (
            <button
              type="button"
              disabled={processing}
              onClick={handleRunVideoPipeline}
              className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {processing ? 'Extracting Frames & Annotating MP4...' : 'Run Video Inference Pipeline'}
            </button>
          )}
          {activeVideo?.hasAnnotatedVideo && (
            <a
              href={`/api/media/${activeVideo.id}/annotated?download=1`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download Annotated MP4
            </a>
          )}
        </div>
      </div>

      {resultMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900">
          {resultMsg}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-7">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900">
              {activeVideo?.hasAnnotatedVideo ? 'Annotated UAV Video Output (MP4)' : 'Source UAV Video Preview'}
            </span>
            <span className="text-slate-500">
              Batch frame extraction & IoU tracking (not live real-time stream)
            </span>
          </div>

          {activeVideo ? (
            <video
              key={`${activeVideo.id}-${activeVideo.hasAnnotatedVideo}`}
              controls
              className="w-full rounded-md border border-slate-200 bg-slate-950 max-h-[460px]"
              src={
                activeVideo.hasAnnotatedVideo
                  ? `/api/media/${activeVideo.id}/annotated`
                  : `/api/media/${activeVideo.id}/file`
              }
            />
          ) : (
            <div className="flex h-72 flex-col items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-xs text-slate-500">
              <Film className="mb-2 h-8 w-8 text-slate-400" />
              <span>Upload an MP4 UAV video in Data Upload to run frame-by-frame annotation.</span>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-5">
          <h3 className="text-sm font-semibold text-slate-900">
            Tracked Frame Detections ({videoDetections.length})
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Cross-frame IoU tracking IDs, timestamps, and confidence scores
          </p>

          <div className="mt-3 max-h-[420px] overflow-y-auto divide-y divide-slate-100 text-xs">
            {videoDetections.length === 0 ? (
              <div className="py-8 text-center text-slate-500">
                Click &ldquo;Run Video Inference Pipeline&rdquo; to extract frames, detect objects, and encode an annotated MP4.
              </div>
            ) : (
              videoDetections.map((d) => (
                <div key={d.id} className="py-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      [{d.trackId ?? '—'}] {d.objectClass}
                    </span>
                    <span className="font-mono text-slate-700 tabular-nums">
                      F{d.frameNumber ?? '?'} · T+{d.videoTimestampSec ?? 0}s · {Math.round(d.confidence * 100)}%
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface ReportsAndExportsViewProps {
  missionId: string;
  georefAccuracy: GeorefAccuracyMetrics;
  user: AuthUser | null;
  onRequireAuth: () => void;
}

export const ReportsAndExportsView: React.FC<ReportsAndExportsViewProps> = ({
  missionId,
  georefAccuracy,
  user,
  onRequireAuth,
}) => {
  const [geojsonPreview, setGeojsonPreview] = useState<string>('');
  const [csvPreview, setCsvPreview] = useState<string>('');
  const [edgeConfig, setEdgeConfig] = useState<EdgeInferenceConfig | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [savingEdge, setSavingEdge] = useState(false);
  const [edgeMsg, setEdgeMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [gjRes, csvRes, cfgRes] = await Promise.all([
          fetch(`/api/missions/${encodeURIComponent(missionId)}/export/geojson`).then((r) => r.text()),
          fetch(`/api/missions/${encodeURIComponent(missionId)}/export/csv`).then((r) => r.text()),
          api.getEdgeConfig(),
        ]);
        if (!active) return;
        setGeojsonPreview(gjRes.slice(0, 2600));
        setCsvPreview(csvRes.split('\n').slice(0, 14).join('\n'));
        setEdgeConfig(cfgRes.edgeConfig);
      } catch {
        // Ignore transient load error
      }
    })();
    return () => {
      active = false;
    };
  }, [missionId]);

  useEffect(() => {
    if (!user || (user.role !== 'coordinator' && user.role !== 'analyst')) {
      setAuditLogs([]);
      return;
    }
    api
      .getAuditLogs()
      .then((res) => setAuditLogs(res.logs))
      .catch(() => setAuditLogs([]));
  }, [user]);

  const handleSaveEdge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edgeConfig) return;
    if (!user || (user.role !== 'coordinator' && user.role !== 'analyst')) {
      onRequireAuth();
      return;
    }
    setSavingEdge(true);
    setEdgeMsg(null);
    try {
      const res = await api.updateEdgeConfig({
        inferenceSize: edgeConfig.inferenceSize,
        confidenceThreshold: edgeConfig.confidenceThreshold,
        batchSize: edgeConfig.batchSize,
        videoSampleFps: edgeConfig.videoSampleFps,
        maxVideoFrames: edgeConfig.maxVideoFrames,
      });
      setEdgeConfig(res.edgeConfig);
      setEdgeMsg('Edge & inference settings saved.');
    } catch (err) {
      setEdgeMsg(err instanceof Error ? err.message : 'Failed to update edge settings.');
    } finally {
      setSavingEdge(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Downloads */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">GeoJSON Export</h2>
              <p className="text-xs text-slate-500">
                Includes {georefAccuracy.georeferencedCount} georeferenced features ({georefAccuracy.insufficientMetadataCount} un-georeferenced detections excluded without fabrication)
              </p>
            </div>
            <a
              href={`/api/missions/${encodeURIComponent(missionId)}/export/geojson?download=1`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download GeoJSON
            </a>
          </div>
          <pre className="mt-3 max-h-64 overflow-auto rounded-md bg-slate-950 p-3 text-[11px] font-mono text-slate-200">
            {geojsonPreview || 'Loading GeoJSON preview...'}
          </pre>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">CSV Detection Export</h2>
              <p className="text-xs text-slate-500">
                Includes all {georefAccuracy.totalDetections} detections with bounding boxes, confidence, and georeferencing status
              </p>
            </div>
            <a
              href={`/api/missions/${encodeURIComponent(missionId)}/export/csv?download=1`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              Download CSV
            </a>
          </div>
          <pre className="mt-3 max-h-64 overflow-auto rounded-md bg-slate-950 p-3 text-[11px] font-mono text-slate-200">
            {csvPreview || 'Loading CSV preview...'}
          </pre>
        </div>
      </div>

      {/* Edge & Embedded Computing Readiness Configurator */}
      {edgeConfig && (
        <form onSubmit={handleSaveEdge} className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Edge & Inference Readiness Configuration
              </h2>
              <p className="text-xs text-slate-500">
                Active compute: <span className="font-mono font-semibold">{edgeConfig.computeDevice.toUpperCase()}</span> · Backend: <span className="font-mono">{edgeConfig.modelBackend}</span> · External Python/YOLO service: {edgeConfig.pythonServiceConfigured ? 'Configured' : 'Extension ready (CPU prototype active)'}
              </p>
            </div>
            <button
              type="submit"
              disabled={savingEdge}
              className="rounded-lg bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50"
            >
              {savingEdge ? 'Saving...' : 'Apply Inference Config'}
            </button>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-5 text-xs">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Image Size (px)</label>
              <select
                value={edgeConfig.inferenceSize}
                onChange={(e) =>
                  setEdgeConfig({ ...edgeConfig, inferenceSize: Number(e.target.value) as 640 | 960 | 1280 })
                }
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              >
                <option value={640}>640</option>
                <option value={960}>960</option>
                <option value={1280}>1280</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Confidence Threshold</label>
              <input
                type="number"
                step="0.05"
                min="0.2"
                max="0.9"
                value={edgeConfig.confidenceThreshold}
                onChange={(e) =>
                  setEdgeConfig({ ...edgeConfig, confidenceThreshold: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Batch Size</label>
              <input
                type="number"
                min="1"
                max="16"
                value={edgeConfig.batchSize}
                onChange={(e) => setEdgeConfig({ ...edgeConfig, batchSize: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Video Sample FPS</label>
              <input
                type="number"
                step="0.5"
                min="0.5"
                max="4"
                value={edgeConfig.videoSampleFps}
                onChange={(e) =>
                  setEdgeConfig({ ...edgeConfig, videoSampleFps: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Max Video Frames</label>
              <input
                type="number"
                min="1"
                max="12"
                value={edgeConfig.maxVideoFrames}
                onChange={(e) =>
                  setEdgeConfig({ ...edgeConfig, maxVideoFrames: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
          </div>
          {edgeMsg && <p className="mt-2 text-xs font-medium text-emerald-700">{edgeMsg}</p>}
        </form>
      )}

      {/* Security Audit Log */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <ShieldCheck className="h-4 w-4 text-slate-700" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">Coordinator & System Audit Trail</h2>
            <p className="text-xs text-slate-500">
              Records uploads, agent pipeline runs, coordinate corrections, priority overrides, and dispatch approvals.
            </p>
          </div>
        </div>

        {!user || (user.role !== 'coordinator' && user.role !== 'analyst') ? (
          <div className="mt-4 text-xs text-slate-600">
            Sign in as a coordinator or analyst to inspect protected audit logs.
          </div>
        ) : (
          <div className="mt-3 max-h-64 overflow-y-auto divide-y divide-slate-100 text-xs">
            {auditLogs.length === 0 ? (
              <div className="py-4 text-slate-500">No audit entries recorded yet.</div>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <span className="font-mono font-semibold text-slate-900">{log.action}</span>
                    <span className="mx-2 text-slate-300">·</span>
                    <span className="text-slate-600">
                      {log.actorRole} ({log.actorId}) on {log.targetType}:{log.targetId}
                    </span>
                  </div>
                  <span className="font-mono text-slate-500 tabular-nums">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
