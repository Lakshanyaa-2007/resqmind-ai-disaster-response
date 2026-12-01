import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair, Navigation, Search } from 'lucide-react';
import { api, type MissionOverviewResponse } from '../api/client';
import type { AuthUser, DetectionRecord, RoadEdge } from '../types/resqmind';

interface GeospatialIntelViewProps {
  missionId: string;
  overview: MissionOverviewResponse;
  user: AuthUser | null;
  onUpdated: () => void;
  onRequireAuth: () => void;
}

export const GeospatialIntelligenceView: React.FC<GeospatialIntelViewProps> = ({
  missionId,
  overview,
  user,
  onUpdated,
  onRequireAuth,
}) => {
  const { detections, assets, georefAccuracy, roadEdges, connectivity } = overview;
  const assetsById = new Map(assets.map((a) => [a.id, a]));
  const canEdit = Boolean(user && (user.role === 'coordinator' || user.role === 'analyst'));

  const [editingDet, setEditingDet] = useState<DetectionRecord | null>(null);
  const [corrLat, setCorrLat] = useState('');
  const [corrLng, setCorrLng] = useState('');
  const [gtLat, setGtLat] = useState('');
  const [gtLng, setGtLng] = useState('');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const openCorrection = (d: DetectionRecord) => {
    setEditingDet(d);
    setCorrLat(d.lat !== null ? String(d.lat) : '12.9815');
    setCorrLng(d.lng !== null ? String(d.lng) : '80.2180');
    setGtLat(d.groundTruthLat !== null ? String(d.groundTruthLat) : '');
    setGtLng(d.groundTruthLng !== null ? String(d.groundTruthLng) : '');
    setStatusMsg(null);
  };

  const submitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDet) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await api.correctGeoref(editingDet.id, {
        lat: Number(corrLat),
        lng: Number(corrLng),
        groundTruthLat: gtLat.trim() !== '' ? Number(gtLat) : null,
        groundTruthLng: gtLng.trim() !== '' ? Number(gtLng) : null,
      });
      setStatusMsg(
        `Coordinates updated and audited.${res.positionalErrorM !== null ? ` Measured error vs ground truth: ${res.positionalErrorM} m.` : ''}`,
      );
      setEditingDet(null);
      onUpdated();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to update coordinates.');
    } finally {
      setSaving(false);
    }
  };

  const handleEdgeChange = async (edge: RoadEdge, newStatus: RoadEdge['status']) => {
    if (!canEdit) {
      onRequireAuth();
      return;
    }
    try {
      await api.updateRoadEdge(missionId, edge.id, {
        status: newStatus,
        evidenceSource: `Operator verified update (${user?.email ?? 'operator'})`,
      });
      onUpdated();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to update road edge.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Georeferencing Accuracy Evaluation */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Georeferenced Objects</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {georefAccuracy.georeferencedCount} / {georefAccuracy.totalDetections}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {georefAccuracy.georeferencedPercentage}% localized
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Withheld (Insufficient Meta)</div>
          <div className="mt-1 text-2xl font-bold text-amber-700 tabular-nums">
            {georefAccuracy.insufficientMetadataCount}
          </div>
          <div className="mt-1 text-xs text-slate-500">No coordinates fabricated</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Mean Positional Error</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {georefAccuracy.meanPositionalErrorM !== null
              ? `${georefAccuracy.meanPositionalErrorM} m`
              : 'Unmeasured'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {georefAccuracy.groundTruthSampleCount > 0
              ? `Measured on ${georefAccuracy.groundTruthSampleCount} ground-truth points (target <= 10 m)`
              : 'Requires ground-truth reference points'}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">10m Target Validation</div>
          <div
            className={`mt-1 text-lg font-bold ${
              georefAccuracy.meetsTarget === true
                ? 'text-emerald-700'
                : georefAccuracy.meetsTarget === false
                  ? 'text-red-600'
                  : 'text-slate-600'
            }`}
          >
            {georefAccuracy.meetsTarget === true
              ? 'PASS (<= 10m)'
              : georefAccuracy.meetsTarget === false
                ? 'EXCEEDS 10m'
                : 'No Ground Truth'}
          </div>
          <div className="mt-1 text-xs text-slate-500">Target threshold: 10.0 metres</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Road Graph Links</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {connectivity.accessibleEdges} / {connectivity.totalEdges}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {connectivity.blockedOrFloodedEdges} blocked · {connectivity.unknownEdges} unknown
          </div>
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-800">
          {statusMsg}
        </div>
      )}

      {editingDet && (
        <form
          onSubmit={submitCorrection}
          className="rounded-lg border border-orange-200 bg-orange-50/40 p-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Manual Coordinate Correction · {editingDet.objectClass} ({editingDet.id})
            </h3>
            <button
              type="button"
              onClick={() => setEditingDet(null)}
              className="text-xs text-slate-500 hover:text-slate-900"
            >
              Cancel
            </button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-5">
            <input
              type="number"
              step="any"
              required
              placeholder="Verified Latitude"
              value={corrLat}
              onChange={(e) => setCorrLat(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
            />
            <input
              type="number"
              step="any"
              required
              placeholder="Verified Longitude"
              value={corrLng}
              onChange={(e) => setCorrLng(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
            />
            <input
              type="number"
              step="any"
              placeholder="Ground Truth Lat (optional)"
              value={gtLat}
              onChange={(e) => setGtLat(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
            />
            <input
              type="number"
              step="any"
              placeholder="Ground Truth Lng (optional)"
              value={gtLng}
              onChange={(e) => setGtLng(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-mono"
            />
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save & Audit Correction'}
            </button>
          </div>
        </form>
      )}

      {/* Detection Georeferencing Table */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Agent 3 · Georeferenced Detections & Uncertainty Ledger
            </h2>
            <p className="text-xs text-slate-500">
              Pinhole/oblique camera projection from GNSS, altitude, and FOV. Detections missing metadata remain un-georeferenced until manually corrected.
            </p>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-500">
                <th className="py-2 font-medium">Object</th>
                <th className="py-2 font-medium">Source Image</th>
                <th className="py-2 font-medium">Status</th>
                <th className="py-2 font-medium">Lat, Lng</th>
                <th className="py-2 font-medium text-right">Uncertainty</th>
                <th className="py-2 font-medium text-right">Error vs GT</th>
                <th className="py-2 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {detections.slice(0, 30).map((d) => {
                const asset = assetsById.get(d.assetId);
                return (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-medium text-slate-900">
                      {d.objectClass} ({Math.round(d.confidence * 100)}%)
                    </td>
                    <td className="py-2 pr-3 text-slate-600">{asset?.originalName ?? d.assetId}</td>
                    <td className="py-2 pr-3">
                      <span
                        className={`font-semibold ${
                          d.georefStatus === 'insufficient_metadata'
                            ? 'text-amber-700'
                            : d.georefStatus === 'manual_corrected'
                              ? 'text-emerald-700'
                              : 'text-slate-800'
                        }`}
                      >
                        {d.georefStatus}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-700 tabular-nums">
                      {d.lat !== null && d.lng !== null
                        ? `${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}`
                        : 'Withheld (Insufficient Metadata)'}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono text-slate-600 tabular-nums">
                      {d.positionalUncertaintyM !== null ? `±${d.positionalUncertaintyM} m` : '—'}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono text-slate-600 tabular-nums">
                      {d.positionalErrorM !== null ? `${d.positionalErrorM} m` : '—'}
                    </td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        onClick={() => (canEdit ? openCorrection(d) : onRequireAuth())}
                        className="inline-flex items-center gap-1 font-semibold text-orange-600 hover:underline"
                      >
                        <Crosshair className="h-3 w-3" />
                        Correct
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Road Network Condition Management */}
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <h3 className="text-base font-semibold text-slate-900">
          Verified Road-Network Graph Conditions
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Unknown conditions are explicitly labelled unknown and never simulated as live traffic.
        </p>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-500">
                <th className="py-2 font-medium">Corridor</th>
                <th className="py-2 font-medium text-right">Distance</th>
                <th className="py-2 font-medium">Evidence Source</th>
                <th className="py-2 font-medium text-right">Condition</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {roadEdges.map((edge) => (
                <tr key={edge.id} className="hover:bg-slate-50">
                  <td className="py-2 pr-3 font-medium text-slate-900">{edge.roadName}</td>
                  <td className="py-2 pr-3 text-right font-mono text-slate-600 tabular-nums">
                    {edge.distanceKm} km
                  </td>
                  <td className="py-2 pr-3 text-slate-600">{edge.evidenceSource}</td>
                  <td className="py-2 text-right">
                    <select
                      value={edge.status}
                      onChange={(e) => handleEdgeChange(edge, e.target.value as RoadEdge['status'])}
                      className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                    >
                      <option value="accessible">accessible</option>
                      <option value="flooded">flooded</option>
                      <option value="blocked">blocked</option>
                      <option value="unknown">unknown</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

interface ChennaiDisasterMapViewProps {
  missionId: string;
  overview: MissionOverviewResponse;
}

export const ChennaiDisasterMapView: React.FC<ChennaiDisasterMapViewProps> = ({
  missionId,
  overview,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const [showDetections, setShowDetections] = useState(true);
  const [showPriorityZones, setShowPriorityZones] = useState(true);
  const [showSos, setShowSos] = useState(true);
  const [showFacilities, setShowFacilities] = useState(true);
  const [showRoads, setShowRoads] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'all' | 'Critical' | 'High' | 'Moderate'>('all');

  const [fromNode, setFromNode] = useState('base_ndrf_guindy');
  const [toNode, setToNode] = useState('velachery');
  const [allowUnknown, setAllowUnknown] = useState(true);
  const [routeOverlay, setRouteOverlay] = useState<[number, number][]>([]);
  const [routeSummary, setRouteSummary] = useState<string | null>(null);
  const [nearbyHospitals, setNearbyHospitals] = useState<Array<{ name: string; distanceKm: number }>>([]);

  const nodeMap = useMemo(
    () => new Map(overview.roadNodes.map((n) => [n.id, n])),
    [overview.roadNodes],
  );

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [13.005, 80.215],
      zoom: 12,
      zoomControl: true,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);
    const layerGroup = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    layerGroupRef.current = layerGroup;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  // Re-render markers and layers whenever filters or data change
  useEffect(() => {
    const group = layerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    const q = searchQuery.trim().toLowerCase();

    // 1. Road Network Edges
    if (showRoads) {
      for (const edge of overview.roadEdges) {
        const a = nodeMap.get(edge.from);
        const b = nodeMap.get(edge.to);
        if (!a || !b) continue;
        const color =
          edge.status === 'blocked'
            ? '#DC2626'
            : edge.status === 'flooded'
              ? '#EA580C'
              : edge.status === 'unknown'
                ? '#64748B'
                : '#16A34A';
        const dashArray = edge.status === 'unknown' ? '6,6' : edge.status === 'blocked' ? '4,4' : undefined;
        L.polyline(
          [
            [a.lat, a.lng],
            [b.lat, b.lng],
          ],
          { color, weight: 3.5, opacity: 0.78, dashArray },
        )
          .bindPopup(
            `<strong>${edge.roadName}</strong><br/>Status: <b>${edge.status}</b> (${edge.distanceKm} km)<br/><small>${edge.evidenceSource}</small>`,
          )
          .addTo(group);
      }
    }

    // 2. Active Shortest Route Overlay
    if (routeOverlay.length >= 2) {
      L.polyline(routeOverlay, {
        color: '#2563EB',
        weight: 6,
        opacity: 0.9,
      })
        .bindPopup(`<strong>Calculated Rescue Route</strong><br/>${routeSummary ?? ''}`)
        .addTo(group);
    }

    // 3. Priority / Affected Zones
    if (showPriorityZones) {
      for (const p of overview.priorityAssessments) {
        if (p.lat === null || p.lng === null) continue;
        if (severityFilter !== 'all' && p.priorityCategory !== severityFilter) continue;
        if (q && !p.zoneName.toLowerCase().includes(q)) continue;

        const color =
          p.priorityCategory === 'Critical'
            ? '#DC2626'
            : p.priorityCategory === 'High'
              ? '#EA580C'
              : '#D97706';

        L.circle([p.lat, p.lng], {
          radius: 750,
          color,
          fillColor: color,
          fillOpacity: 0.16,
          weight: 2,
        })
          .bindPopup(
            `<strong>${p.zoneName} · Priority ${p.manualOverrideScore ?? p.totalScore}/100 (${p.priorityCategory})</strong><br/>Confidence: ${p.confidenceLevel}<br/><small>${p.supportingEvidence}</small>`,
          )
          .addTo(group);
      }
    }

    // 4. Critical Facilities & Simulated Rescue Bases
    if (showFacilities) {
      for (const node of overview.roadNodes) {
        if (node.kind !== 'hospital' && node.kind !== 'rescue_base') continue;
        if (q && !node.name.toLowerCase().includes(q)) continue;
        const color = node.kind === 'hospital' ? '#0284C7' : '#0F172A';
        L.circleMarker([node.lat, node.lng], {
          radius: 7,
          color: '#FFFFFF',
          weight: 2,
          fillColor: color,
          fillOpacity: 1,
        })
          .bindPopup(
            `<strong>${node.name}</strong><br/>Type: ${node.kind === 'hospital' ? 'Verified Hospital' : 'Rescue Staging Base'}<br/><small>${node.lat.toFixed(4)}, ${node.lng.toFixed(4)}</small>`,
          )
          .addTo(group);
      }
    }

    // 5. Georeferenced Detections
    if (showDetections) {
      for (const det of overview.detections) {
        if (det.lat === null || det.lng === null || det.georefStatus === 'insufficient_metadata') continue;
        if (q && !det.objectClass.toLowerCase().includes(q)) continue;
        const color =
          det.objectClass === 'person'
            ? '#DC2626'
            : det.objectClass === 'rescue_boat'
              ? '#16A34A'
              : det.objectClass === 'debris' || det.objectClass === 'damaged_infrastructure'
                ? '#EA580C'
                : '#0284C7';

        L.circleMarker([det.lat, det.lng], {
          radius: 5.5,
          color: '#0F172A',
          weight: 1.5,
          fillColor: color,
          fillOpacity: 0.9,
        })
          .bindPopup(
            `<strong>Detected: ${det.objectClass}</strong> (${Math.round(det.confidence * 100)}%)<br/>Source: ${det.observationSource}<br/>Georef: ${det.georefStatus} (±${det.positionalUncertaintyM ?? '—'}m)<br/><small>${det.lat.toFixed(5)}, ${det.lng.toFixed(5)}</small>`,
          )
          .addTo(group);
      }
    }

    // 6. Citizen SOS Locations
    if (showSos) {
      for (const sos of overview.sosReports) {
        if (sos.lat === null || sos.lng === null) continue;
        if (
          q &&
          !sos.incidentId.toLowerCase().includes(q) &&
          !(sos.manualLandmark ?? '').toLowerCase().includes(q) &&
          !sos.category.toLowerCase().includes(q)
        ) {
          continue;
        }
        L.circleMarker([sos.lat, sos.lng], {
          radius: 8,
          color: '#FFFFFF',
          weight: 2,
          fillColor: '#EA580C',
          fillOpacity: 1,
        })
          .bindPopup(
            `<strong>Citizen SOS ${sos.incidentId}</strong><br/>Category: ${sos.category}<br/>Status: ${sos.status} · Source: ${sos.locationSource}<br/><small>${sos.manualLandmark ?? ''}</small>`,
          )
          .addTo(group);
      }
    }
  }, [
    overview,
    nodeMap,
    showDetections,
    showPriorityZones,
    showSos,
    showFacilities,
    showRoads,
    searchQuery,
    severityFilter,
    routeOverlay,
    routeSummary,
  ]);

  const handleSolveRoute = async () => {
    try {
      const res = await api.computeRoute(missionId, fromNode, toNode, allowUnknown);
      setRouteOverlay(res.route.pathCoords);
      setRouteSummary(
        res.route.reachable
          ? `${res.route.pathNodeNames.join(' -> ')} · ${res.route.totalDistanceKm} km (${res.route.roadStatus}) — ${res.route.notes}`
          : `No passable route: ${res.route.notes}`,
      );
      setNearbyHospitals(
        res.nearbyHospitals.map((h) => ({ name: h.node.name, distanceKm: h.distanceKm })),
      );
      if (res.route.pathCoords.length > 0 && mapInstanceRef.current) {
        mapInstanceRef.current.fitBounds(L.latLngBounds(res.route.pathCoords), { padding: [40, 40] });
      }
    } catch (err) {
      setRouteSummary(err instanceof Error ? err.message : 'Route computation failed.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Controls & Layer Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              placeholder="Search zone, object, SOS..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="rounded-lg border border-slate-200 pl-8 pr-3 py-1.5 text-xs focus:border-slate-900 focus:outline-none"
            />
          </div>
          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as typeof severityFilter)}
            className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium"
          >
            <option value="all">All Severities</option>
            <option value="Critical">Critical Only</option>
            <option value="High">High Only</option>
            <option value="Moderate">Moderate Only</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={showPriorityZones} onChange={(e) => setShowPriorityZones(e.target.checked)} />
            <span>Affected Zones</span>
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={showDetections} onChange={(e) => setShowDetections(e.target.checked)} />
            <span>Detections ({overview.georefAccuracy.georeferencedCount})</span>
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={showSos} onChange={(e) => setShowSos(e.target.checked)} />
            <span>Citizen SOS ({overview.sosReports.length})</span>
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={showFacilities} onChange={(e) => setShowFacilities(e.target.checked)} />
            <span>Hospitals & Bases</span>
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={showRoads} onChange={(e) => setShowRoads(e.target.checked)} />
            <span>Road Network</span>
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-2 lg:col-span-9">
          <div ref={mapContainerRef} className="h-[540px] w-full rounded-md" />
        </div>

        <div className="space-y-4 lg:col-span-3">
          {/* Shortest Path Solver */}
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Navigation className="h-4 w-4 text-orange-600" />
              <span>Road Accessibility & Routing</span>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Computes shortest passable route avoiding blocked/flooded edges.
            </p>
            <div className="mt-3 space-y-2.5 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700">Origin</label>
                <select
                  value={fromNode}
                  onChange={(e) => setFromNode(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                >
                  {overview.roadNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Destination</label>
                <select
                  value={toNode}
                  onChange={(e) => setToNode(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                >
                  {overview.roadNodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={allowUnknown}
                  onChange={(e) => setAllowUnknown(e.target.checked)}
                />
                <span>Allow unverified (unknown) roads</span>
              </label>
              <button
                type="button"
                onClick={handleSolveRoute}
                className="w-full rounded-lg bg-slate-900 px-3 py-2 font-semibold text-white hover:bg-slate-800"
              >
                Calculate Accessible Route
              </button>
            </div>

            {routeSummary && (
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700">
                {routeSummary}
              </div>
            )}

            {nearbyHospitals.length > 0 && (
              <div className="mt-3 border-t border-slate-100 pt-2.5 text-xs">
                <div className="font-semibold text-slate-800">Nearest Hospitals</div>
                <ul className="mt-1 space-y-1 text-slate-600">
                  {nearbyHospitals.map((h) => (
                    <li key={h.name} className="flex justify-between">
                      <span className="truncate pr-2">{h.name}</span>
                      <span className="font-mono shrink-0 tabular-nums">{h.distanceKm} km</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Severity & Layer Legend */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs">
            <div className="font-semibold text-slate-900">Map Legend</div>
            <div className="mt-2 space-y-1.5 text-slate-600">
              <div><span className="font-bold text-red-600">Red Circle / Line:</span> Critical Zone / Blocked Road</div>
              <div><span className="font-bold text-orange-600">Orange Pin / Line:</span> Citizen SOS / Flooded Road</div>
              <div><span className="font-bold text-emerald-700">Green Line / Marker:</span> Accessible Road / Rescue Boat</div>
              <div><span className="font-bold text-sky-600">Blue Marker / Line:</span> Hospital / Computed Route</div>
              <div><span className="font-bold text-slate-500">Dashed Gray Line:</span> Unknown Road Condition</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
