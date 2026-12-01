import React, { useMemo, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import type { DamageAssessment, DetectionRecord, MediaAsset } from '../types/resqmind';

interface DetectionViewProps {
  assets: MediaAsset[];
  detections: DetectionRecord[];
}

export const ObjectDetectionView: React.FC<DetectionViewProps> = ({ assets, detections }) => {
  const imageAssets = assets.filter((a) => a.fileType === 'image' && a.temporalPhase !== 'before');
  const [selectedAssetId, setSelectedAssetId] = useState<string>(imageAssets[0]?.id ?? '');
  const [viewMode, setViewMode] = useState<'annotated' | 'raw'>('annotated');
  const [minConfidence, setMinConfidence] = useState(0.4);
  const [showUncertainOnly, setShowUncertainOnly] = useState(false);
  const [imgError, setImgError] = useState(false);

  const activeAsset = imageAssets.find((a) => a.id === selectedAssetId) ?? imageAssets[0];

  const filteredDetections = useMemo(() => {
    return detections.filter((d) => {
      if (activeAsset && d.assetId !== activeAsset.id) return false;
      if (d.confidence < minConfidence) return false;
      if (showUncertainOnly && !d.uncertain) return false;
      return true;
    });
  }, [detections, activeAsset, minConfidence, showUncertainOnly]);

  const imgSrc = activeAsset
    ? viewMode === 'annotated' && activeAsset.hasAnnotatedImage
      ? `/api/media/${activeAsset.id}/annotated`
      : `/api/media/${activeAsset.id}/file`
    : '';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold text-slate-700">Inspect Image:</label>
          <select
            value={activeAsset?.id ?? ''}
            onChange={(e) => {
              setSelectedAssetId(e.target.value);
              setImgError(false);
            }}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-900"
          >
            {imageAssets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.originalName} ({a.sourceType})
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setViewMode('annotated')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                viewMode === 'annotated' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Annotated Boxes
            </button>
            <button
              type="button"
              onClick={() => setViewMode('raw')}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                viewMode === 'raw' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Original Frame
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2 text-slate-700">
            <span>Min Confidence: <span className="font-mono font-semibold tabular-nums">{Math.round(minConfidence * 100)}%</span></span>
            <input
              type="range"
              min="0.2"
              max="0.95"
              step="0.05"
              value={minConfidence}
              onChange={(e) => setMinConfidence(Number(e.target.value))}
            />
          </label>
          <label className="flex items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={showUncertainOnly}
              onChange={(e) => setShowUncertainOnly(e.target.checked)}
            />
            <span>Uncertain Only</span>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-7">
          {activeAsset && !imgError ? (
            <img
              src={imgSrc}
              alt={`Disaster imagery analysis for ${activeAsset.originalName}`}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="w-full rounded-md border border-slate-200 object-contain bg-slate-950 max-h-[520px]"
            />
          ) : (
            <div className="flex h-80 flex-col items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-xs text-slate-500">
              <ImageIcon className="mb-2 h-8 w-8 text-slate-400" />
              <span>{activeAsset ? 'Annotated image unavailable — run Agent 1 pipeline.' : 'No images uploaded in this mission.'}</span>
            </div>
          )}
          {activeAsset && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between text-xs text-slate-500">
              <span>
                {activeAsset.fileId} · {activeAsset.width ?? '—'}×{activeAsset.height ?? '—'} px · {activeAsset.metadata.sourceLabel ?? activeAsset.sourceType}
              </span>
              <span>{activeAsset.metadata.isSyntheticDemo ? 'Synthetic Demo Imagery' : 'Uploaded Sensor Imagery'}</span>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-5">
          <h3 className="text-sm font-semibold text-slate-900">
            Detection Records ({filteredDetections.length})
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Dashed boxes and &ldquo;Uncertain&rdquo; markers highlight occluded or low-confidence findings.
          </p>

          <div className="mt-3 max-h-[470px] overflow-y-auto divide-y divide-slate-100">
            {filteredDetections.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No detections match the current filter for this image.
              </div>
            ) : (
              filteredDetections.map((d) => (
                <div key={d.id} className="py-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {d.objectClass}
                      {d.uncertain ? ' (Uncertain)' : ''}
                    </span>
                    <span className="font-mono font-semibold text-slate-800 tabular-nums">
                      {Math.round(d.confidence * 100)}%
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-slate-500 tabular-nums">
                    Box [{Math.round(d.bbox.x)}, {Math.round(d.bbox.y)}, {Math.round(d.bbox.w)}×{Math.round(d.bbox.h)}] · {d.georefStatus}
                  </div>
                  {d.lat !== null && d.lng !== null && (
                    <div className="mt-0.5 font-mono text-slate-600 tabular-nums">
                      Est. Coords: {d.lat.toFixed(5)}, {d.lng.toFixed(5)} (±{d.positionalUncertaintyM ?? '—'}m)
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface DamageAssessmentViewProps {
  assets: MediaAsset[];
  assessments: DamageAssessment[];
}

export const DamageAssessmentView: React.FC<DamageAssessmentViewProps> = ({
  assets,
  assessments,
}) => {
  const assetsById = new Map(assets.map((a) => [a.id, a]));

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">
          Agent 2 · Disaster Damage & Multi-Temporal Assessments
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Evaluates floodwater extent, structural/road impacts, and before-vs-after imagery changes without fabricating unverified measurements.
        </p>

        {assessments.length === 0 ? (
          <div className="mt-4 py-8 text-center text-xs text-slate-500">
            No damage assessments generated yet. Run the 5-Agent Pipeline to evaluate uploaded imagery.
          </div>
        ) : (
          <div className="mt-4 space-y-6">
            {assessments.map((dmg) => {
              const afterAsset = assetsById.get(dmg.assetId);
              const beforeAsset = dmg.beforeAssetId ? assetsById.get(dmg.beforeAssetId) : undefined;
              return (
                <div key={dmg.id} className="rounded-lg border border-slate-200 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        {dmg.zoneName} · {dmg.disasterCategory}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        Source: {afterAsset?.originalName ?? dmg.assetId} · Confidence: {Math.round(dmg.confidence * 100)}%
                        {beforeAsset ? ` · Paired with baseline: ${beforeAsset.originalName}` : ''}
                      </div>
                    </div>
                    <div
                      className={`text-xs font-bold ${
                        dmg.severity === 'Critical'
                          ? 'text-red-600'
                          : dmg.severity === 'High'
                            ? 'text-orange-600'
                            : dmg.severity === 'Moderate'
                              ? 'text-amber-700'
                              : 'text-slate-600'
                      }`}
                    >
                      Severity: {dmg.severity}
                    </div>
                  </div>

                  {beforeAsset && afterAsset && (
                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <div className="mb-1 text-xs font-medium text-slate-500">
                          Before Disaster ({beforeAsset.originalName})
                        </div>
                        <img
                          src={`/api/media/${beforeAsset.id}/file`}
                          alt={`Before disaster baseline for ${dmg.zoneName}`}
                          referrerPolicy="no-referrer"
                          className="h-52 w-full rounded border border-slate-200 object-cover"
                        />
                      </div>
                      <div>
                        <div className="mb-1 text-xs font-medium text-slate-500">
                          After Disaster ({afterAsset.originalName})
                        </div>
                        <img
                          src={`/api/media/${afterAsset.id}/file`}
                          alt={`After disaster view for ${dmg.zoneName}`}
                          referrerPolicy="no-referrer"
                          className="h-52 w-full rounded border border-slate-200 object-cover"
                        />
                      </div>
                    </div>
                  )}

                  <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 text-xs">
                    <div>
                      <div className="font-semibold text-slate-800">Supporting Evidence</div>
                      <p className="mt-1 text-slate-600 leading-relaxed">{dmg.supportingEvidence}</p>
                      {dmg.multiTemporalNotes && (
                        <p className="mt-1.5 text-slate-700">
                          <span className="font-semibold">Change Analysis:</span> {dmg.multiTemporalNotes}
                        </p>
                      )}
                    </div>
                    <div className="space-y-2">
                      <div>
                        <span className="font-semibold text-slate-800">Affected Infrastructure: </span>
                        <span className="text-slate-600">
                          {dmg.affectedInfrastructure.length > 0
                            ? dmg.affectedInfrastructure.join(', ')
                            : 'None confirmed'}
                        </span>
                      </div>
                      <div>
                        <span className="font-semibold text-amber-800">Uncertain Findings: </span>
                        <span className="text-slate-600">
                          {dmg.uncertainFindings.length > 0
                            ? dmg.uncertainFindings.join('; ')
                            : 'None flagged'}
                        </span>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-800">Recommended Verification: </span>
                        <span className="text-slate-600">{dmg.recommendedVerification}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
