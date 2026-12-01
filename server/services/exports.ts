import type { DetectionRecord, MediaAsset } from '../../src/types/resqmind.ts';

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface CsvExportResult {
  csv: string;
  rowCount: number;
  valid: boolean;
  validationErrors: string[];
}

export function generateValidatedDetectionsCsv(
  detections: DetectionRecord[],
  assetsById: Map<string, MediaAsset>,
): CsvExportResult {
  const headers = [
    'detection_id',
    'object_class',
    'confidence',
    'uncertain',
    'bbox_x',
    'bbox_y',
    'bbox_w',
    'bbox_h',
    'timestamp',
    'frame_number',
    'video_timestamp_sec',
    'latitude',
    'longitude',
    'altitude_m',
    'source_image',
    'georeferencing_status',
    'georef_method',
    'positional_uncertainty_m',
    'observation_source',
  ];

  const rows = [headers.join(',')];
  const validationErrors: string[] = [];

  for (const det of detections) {
    const asset = assetsById.get(det.assetId);
    const sourceImage = asset ? asset.originalName : det.assetId;
    const hasCoords = det.lat !== null && det.lng !== null && det.georefStatus !== 'insufficient_metadata';

    if (hasCoords && (det.lat! < -90 || det.lat! > 90 || det.lng! < -180 || det.lng! > 180)) {
      validationErrors.push(`Invalid coordinate range on detection ${det.id}`);
    }

    const row = [
      det.id,
      det.objectClass,
      det.confidence.toFixed(3),
      det.uncertain ? 'true' : 'false',
      Math.round(det.bbox.x),
      Math.round(det.bbox.y),
      Math.round(det.bbox.w),
      Math.round(det.bbox.h),
      det.createdAt,
      det.frameNumber ?? '',
      det.videoTimestampSec ?? '',
      hasCoords ? det.lat : '',
      hasCoords ? det.lng : '',
      det.altM ?? '',
      sourceImage,
      det.georefStatus,
      det.georefMethod ?? '',
      det.positionalUncertaintyM ?? '',
      det.observationSource,
    ];
    rows.push(row.map(csvEscape).join(','));
  }

  const csv = rows.join('\n');
  return {
    csv,
    rowCount: detections.length,
    valid: validationErrors.length === 0,
    validationErrors,
  };
}

export interface GeoJsonExportResult {
  geojson: {
    type: 'FeatureCollection';
    metadata: {
      generatedAt: string;
      totalDetectionsInMission: number;
      exportedGeoreferencedFeatures: number;
      excludedUngeoreferencedCount: number;
      note: string;
    };
    features: Array<{
      type: 'Feature';
      id: string;
      geometry: {
        type: 'Point';
        coordinates: [number, number];
      };
      properties: Record<string, unknown>;
    }>;
  };
  valid: boolean;
  validationErrors: string[];
}

export function generateValidatedDetectionsGeoJson(
  detections: DetectionRecord[],
  assetsById: Map<string, MediaAsset>,
): GeoJsonExportResult {
  const validationErrors: string[] = [];
  const features: GeoJsonExportResult['geojson']['features'] = [];
  let excludedCount = 0;

  for (const det of detections) {
    // Strictly omit detections without verified/estimated coordinates so coordinates are never fabricated
    if (
      det.lat === null ||
      det.lng === null ||
      !Number.isFinite(det.lat) ||
      !Number.isFinite(det.lng) ||
      det.georefStatus === 'insufficient_metadata'
    ) {
      excludedCount++;
      continue;
    }

    if (det.lat < -90 || det.lat > 90 || det.lng < -180 || det.lng > 180) {
      validationErrors.push(`Detection ${det.id} has out-of-bounds coordinates (${det.lat}, ${det.lng}).`);
      continue;
    }

    const asset = assetsById.get(det.assetId);
    features.push({
      type: 'Feature',
      id: det.id,
      geometry: {
        type: 'Point',
        coordinates: [det.lng, det.lat],
      },
      properties: {
        detectionId: det.id,
        objectClass: det.objectClass,
        confidence: det.confidence,
        uncertain: det.uncertain,
        bbox: det.bbox,
        sourceImage: asset ? asset.originalName : det.assetId,
        georefStatus: det.georefStatus,
        georefMethod: det.georefMethod,
        positionalUncertaintyM: det.positionalUncertaintyM,
        observationSource: det.observationSource,
        timestamp: det.createdAt,
      },
    });
  }

  return {
    geojson: {
      type: 'FeatureCollection',
      metadata: {
        generatedAt: new Date().toISOString(),
        totalDetectionsInMission: detections.length,
        exportedGeoreferencedFeatures: features.length,
        excludedUngeoreferencedCount: excludedCount,
        note: 'Only detections with verified or metadata-projected coordinates are included in GeoJSON geometries. Un-georeferenced detections remain available in CSV export.',
      },
      features,
    },
    valid: validationErrors.length === 0,
    validationErrors,
  };
}
