import type {
  BoundingBox,
  CameraMetadata,
  DetectionRecord,
  GeorefAccuracyMetrics,
  GeorefStatus,
} from '../../src/types/resqmind.ts';

const EARTH_RADIUS_M = 6371000;

export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function hasSufficientGeorefMetadata(meta: CameraMetadata): boolean {
  if (
    typeof meta.lat !== 'number' ||
    typeof meta.lng !== 'number' ||
    !Number.isFinite(meta.lat) ||
    !Number.isFinite(meta.lng) ||
    meta.lat < -90 ||
    meta.lat > 90 ||
    meta.lng < -180 ||
    meta.lng > 180
  ) {
    return false;
  }

  if (typeof meta.altM !== 'number' || !Number.isFinite(meta.altM) || meta.altM <= 0) {
    return false;
  }

  const hasFov = typeof meta.fovDeg === 'number' && Number.isFinite(meta.fovDeg) && meta.fovDeg > 0 && meta.fovDeg < 175;
  const hasIntrinsics =
    typeof meta.focalLengthMm === 'number' &&
    meta.focalLengthMm > 0 &&
    typeof meta.sensorWidthMm === 'number' &&
    meta.sensorWidthMm > 0;

  return hasFov || hasIntrinsics;
}

export interface GeorefEstimateResult {
  lat: number | null;
  lng: number | null;
  altM: number | null;
  georefStatus: GeorefStatus;
  georefMethod: string | null;
  positionalUncertaintyM: number | null;
}

/**
 * Deterministic pinhole-camera ground projection from normalized/pixel bounding box
 * using UAV GNSS position, altitude above ground level, horizontal FOV (or focal length + sensor width),
 * camera yaw (clockwise from true north), and nadir/oblique pitch tilt.
 */
export function estimateDetectionGroundLocation(
  bbox: BoundingBox,
  imageWidth: number,
  imageHeight: number,
  meta: CameraMetadata,
): GeorefEstimateResult {
  if (!hasSufficientGeorefMetadata(meta) || imageWidth <= 0 || imageHeight <= 0) {
    return {
      lat: null,
      lng: null,
      altM: typeof meta.altM === 'number' ? meta.altM : null,
      georefStatus: 'insufficient_metadata',
      georefMethod: null,
      positionalUncertaintyM: null,
    };
  }

  const lat0 = meta.lat as number;
  const lng0 = meta.lng as number;
  const altM = meta.altM as number;

  // Determine horizontal FOV in radians
  let hFovRad: number;
  let method: string;
  if (typeof meta.focalLengthMm === 'number' && meta.focalLengthMm > 0 && typeof meta.sensorWidthMm === 'number' && meta.sensorWidthMm > 0) {
    hFovRad = 2 * Math.atan(meta.sensorWidthMm / (2 * meta.focalLengthMm));
    method = 'pinhole_intrinsics_projection';
  } else {
    hFovRad = ((meta.fovDeg as number) * Math.PI) / 180;
    method = 'fov_nadir_oblique_projection';
  }

  const aspect = imageHeight / imageWidth;
  const vFovRad = 2 * Math.atan(Math.tan(hFovRad / 2) * aspect);

  // Normalized offset from image center in [-0.5, 0.5]
  const cxPx = bbox.x + bbox.w / 2;
  const cyPx = bbox.y + bbox.h / 2;
  const normX = cxPx / imageWidth - 0.5;
  const normY = 0.5 - cyPx / imageHeight; // positive = top of image (forward)

  const pitchDeg = typeof meta.pitchDeg === 'number' && Number.isFinite(meta.pitchDeg) ? meta.pitchDeg : 0;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const yawDeg = typeof meta.yawDeg === 'number' && Number.isFinite(meta.yawDeg) ? meta.yawDeg : 0;
  const yawRad = (yawDeg * Math.PI) / 180;

  // Ground coordinates in camera frame (right = +X_cam, forward = +Y_cam)
  const localForwardAngle = pitchRad + normY * vFovRad;
  // Clamp oblique look angle away from horizon to avoid singularity
  const clampedForwardAngle = Math.max(-1.25, Math.min(1.25, localForwardAngle));
  const slantRangeM = altM / Math.cos(clampedForwardAngle);
  const forwardM = altM * Math.tan(clampedForwardAngle);
  const rightM = slantRangeM * Math.tan(normX * hFovRad);

  // Rotate camera frame by yaw (degrees clockwise from North)
  const northM = forwardM * Math.cos(yawRad) - rightM * Math.sin(yawRad);
  const eastM = forwardM * Math.sin(yawRad) + rightM * Math.cos(yawRad);

  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.cos((lat0 * Math.PI) / 180);

  const estLat = Number((lat0 + northM / metersPerDegLat).toFixed(6));
  const estLng = Number((lng0 + eastM / metersPerDegLng).toFixed(6));

  const baseGpsAcc = typeof meta.gpsAccuracyM === 'number' && meta.gpsAccuracyM > 0 ? meta.gpsAccuracyM : 4.5;
  const obliqueFactor = 1 + Math.abs(pitchDeg) / 45;
  const gsdM = (2 * altM * Math.tan(hFovRad / 2)) / imageWidth;
  const positionalUncertaintyM = Number((baseGpsAcc * obliqueFactor + gsdM * 8).toFixed(2));

  const isApproximate =
    Math.abs(pitchDeg) > 30 ||
    altM > 500 ||
    meta.yawDeg == null ||
    meta.gpsAccuracyM == null;

  return {
    lat: estLat,
    lng: estLng,
    altM,
    georefStatus: isApproximate ? 'approximate' : 'georeferenced',
    georefMethod: method,
    positionalUncertaintyM,
  };
}

export function evaluateGeorefAccuracy(detections: DetectionRecord[]): GeorefAccuracyMetrics {
  const totalDetections = detections.length;
  const georeferenced = detections.filter(
    (d) => d.lat !== null && d.lng !== null && d.georefStatus !== 'insufficient_metadata',
  );
  const insufficientMetadataCount = detections.filter(
    (d) => d.georefStatus === 'insufficient_metadata' || d.lat === null || d.lng === null,
  ).length;

  const withGroundTruth = georeferenced.filter(
    (d) => d.groundTruthLat !== null && d.groundTruthLng !== null,
  );

  let meanPositionalErrorM: number | null = null;
  if (withGroundTruth.length > 0) {
    const totalErr = withGroundTruth.reduce((sum, d) => {
      const err =
        d.positionalErrorM ??
        haversineDistanceMeters(
          d.lat as number,
          d.lng as number,
          d.groundTruthLat as number,
          d.groundTruthLng as number,
        );
      return sum + err;
    }, 0);
    meanPositionalErrorM = Number((totalErr / withGroundTruth.length).toFixed(2));
  }

  return {
    totalDetections,
    georeferencedCount: georeferenced.length,
    insufficientMetadataCount,
    georeferencedPercentage:
      totalDetections > 0 ? Number(((georeferenced.length / totalDetections) * 100).toFixed(1)) : 0,
    groundTruthSampleCount: withGroundTruth.length,
    meanPositionalErrorM,
    targetErrorM: 10,
    meetsTarget: meanPositionalErrorM !== null ? meanPositionalErrorM <= 10 : null,
  };
}
