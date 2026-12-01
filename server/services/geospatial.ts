import type { RoadEdge, RoadNode } from '../../src/types/resqmind.ts';
import { haversineDistanceMeters } from './georeferencing.ts';

// Verified baseline Chennai coordinates and critical emergency infrastructure
export const CHENNAI_NODES: RoadNode[] = [
  { id: 'velachery', name: 'Velachery', lat: 12.9815, lng: 80.2180, kind: 'locality' },
  { id: 'tambaram', name: 'Tambaram', lat: 12.9249, lng: 80.1000, kind: 'locality' },
  { id: 'adyar', name: 'Adyar', lat: 13.0012, lng: 80.2565, kind: 'locality' },
  { id: 'saidapet', name: 'Saidapet', lat: 13.0213, lng: 80.2231, kind: 'locality' },
  { id: 'kodambakkam', name: 'Kodambakkam', lat: 13.0521, lng: 80.2255, kind: 'locality' },
  { id: 'guindy', name: 'Guindy Hub', lat: 13.0067, lng: 80.2206, kind: 'junction' },
  { id: 'tnagar', name: 'T. Nagar', lat: 13.0418, lng: 80.2341, kind: 'locality' },
  { id: 'mylapore', name: 'Mylapore', lat: 13.0368, lng: 80.2676, kind: 'locality' },
  { id: 'egmore', name: 'Egmore Rescue HQ', lat: 13.0732, lng: 80.2609, kind: 'rescue_base' },
  { id: 'anna_nagar', name: 'Anna Nagar', lat: 13.0850, lng: 80.2101, kind: 'locality' },
  { id: 'porur', name: 'Porur', lat: 13.0382, lng: 80.1565, kind: 'junction' },
  { id: 'hosp_rgggh', name: 'Rajiv Gandhi Govt General Hospital', lat: 13.0815, lng: 80.2755, kind: 'hospital' },
  { id: 'hosp_royapettah', name: 'Govt Royapettah Hospital', lat: 13.0537, lng: 80.2646, kind: 'hospital' },
  { id: 'hosp_malar', name: 'Adyar Emergency Care (Malar)', lat: 13.0063, lng: 80.2577, kind: 'hospital' },
  { id: 'hosp_tambaram', name: 'Tambaram Govt Hospital', lat: 12.9229, lng: 80.1145, kind: 'hospital' },
  { id: 'base_ndrf_guindy', name: 'Guindy NDRF Staging Base', lat: 13.0102, lng: 80.2135, kind: 'rescue_base' },
];

export const BASE_CHENNAI_EDGES: RoadEdge[] = [
  { id: 'e_vel_gui', from: 'velachery', to: 'guindy', roadName: 'Velachery Main Rd', distanceKm: 3.6, status: 'unknown', evidenceSource: 'OpenStreetMap baseline network (condition unverified)' },
  { id: 'e_vel_ady', from: 'velachery', to: 'adyar', roadName: 'Sardar Patel / Taramani Link', distanceKm: 5.1, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_vel_tam', from: 'velachery', to: 'tambaram', roadName: 'Velachery–Tambaram Main Rd', distanceKm: 13.8, status: 'unknown', evidenceSource: 'OSM baseline network' },
  { id: 'e_gui_sai', from: 'guindy', to: 'saidapet', roadName: 'Anna Salai (Guindy–Saidapet)', distanceKm: 2.1, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_gui_ady', from: 'guindy', to: 'adyar', roadName: 'Sardar Patel Rd', distanceKm: 4.3, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_gui_ndrf', from: 'guindy', to: 'base_ndrf_guindy', roadName: 'SIDCO Industrial Estate Rd', distanceKm: 1.1, status: 'accessible', evidenceSource: 'OSM baseline network' },
  { id: 'e_gui_por', from: 'guindy', to: 'porur', roadName: 'Mount–Poonamallee Rd', distanceKm: 7.9, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_por_tam', from: 'porur', to: 'tambaram', roadName: 'Chennai Outer / Bypass Corridor', distanceKm: 14.5, status: 'accessible', evidenceSource: 'Elevated bypass corridor' },
  { id: 'e_tam_hosp', from: 'tambaram', to: 'hosp_tambaram', roadName: 'GST Rd (Tambaram)', distanceKm: 1.7, status: 'accessible', evidenceSource: 'OSM baseline network' },
  { id: 'e_ady_hosp', from: 'adyar', to: 'hosp_malar', roadName: 'Gandhi Nagar 1st Main Rd', distanceKm: 0.7, status: 'accessible', evidenceSource: 'OSM baseline network' },
  { id: 'e_ady_myl', from: 'adyar', to: 'mylapore', roadName: 'Adyar Bridge / Santhome High Rd', distanceKm: 4.6, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_sai_tna', from: 'saidapet', to: 'tnagar', roadName: 'Anna Salai / Panagal Park Link', distanceKm: 2.8, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_tna_kod', from: 'tnagar', to: 'kodambakkam', roadName: 'Arcot Rd / Kodambakkam High Rd', distanceKm: 2.0, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_kod_ann', from: 'kodambakkam', to: 'anna_nagar', roadName: '100 Feet Inner Ring Rd', distanceKm: 4.8, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_kod_por', from: 'kodambakkam', to: 'porur', roadName: 'Arcot Rd West', distanceKm: 7.7, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_tna_roy', from: 'tnagar', to: 'hosp_royapettah', roadName: 'Peters Rd / Whites Rd', distanceKm: 3.9, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_myl_roy', from: 'mylapore', to: 'hosp_royapettah', roadName: 'Luz Church / Royapettah High Rd', distanceKm: 2.3, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_roy_egm', from: 'hosp_royapettah', to: 'egmore', roadName: 'Binny Rd / Pantheon Rd', distanceKm: 2.6, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_egm_rgg', from: 'egmore', to: 'hosp_rgggh', roadName: 'EVR Periyar Salai', distanceKm: 2.1, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
  { id: 'e_egm_ann', from: 'egmore', to: 'anna_nagar', roadName: 'Poonamallee High Rd', distanceKm: 5.9, status: 'accessible', evidenceSource: 'OSM arterial baseline' },
];

export interface RouteResult {
  reachable: boolean;
  pathNodeIds: string[];
  pathNodeNames: string[];
  pathCoords: [number, number][];
  roadNames: string[];
  totalDistanceKm: number | null;
  roadStatus: 'accessible' | 'partial_detour' | 'blocked_isolated' | 'unknown';
  usesUnknownSegments: boolean;
  notes: string;
}

export function findNearestNode(lat: number, lng: number, kinds?: RoadNode['kind'][]): { node: RoadNode; distanceKm: number } {
  const candidates = kinds ? CHENNAI_NODES.filter((n) => kinds.includes(n.kind)) : CHENNAI_NODES;
  let bestNode = candidates[0];
  let bestDist = Infinity;
  for (const node of candidates) {
    const d = haversineDistanceMeters(lat, lng, node.lat, node.lng) / 1000;
    if (d < bestDist) {
      bestDist = d;
      bestNode = node;
    }
  }
  return { node: bestNode, distanceKm: Number(bestDist.toFixed(2)) };
}

export function buildMissionEdges(
  overrides: Array<{ edgeId: string; status: RoadEdge['status']; evidenceSource: string }>,
): RoadEdge[] {
  const overrideMap = new Map(overrides.map((o) => [o.edgeId, o]));
  return BASE_CHENNAI_EDGES.map((edge) => {
    const ov = overrideMap.get(edge.id);
    return ov ? { ...edge, status: ov.status, evidenceSource: ov.evidenceSource } : { ...edge };
  });
}

export function computeShortestAccessibleRoute(
  startNodeId: string,
  endNodeId: string,
  edges: RoadEdge[],
  allowUnknown = true,
): RouteResult {
  const nodeMap = new Map(CHENNAI_NODES.map((n) => [n.id, n]));
  if (!nodeMap.has(startNodeId) || !nodeMap.has(endNodeId)) {
    return {
      reachable: false,
      pathNodeIds: [],
      pathNodeNames: [],
      pathCoords: [],
      roadNames: [],
      totalDistanceKm: null,
      roadStatus: 'unknown',
      usesUnknownSegments: false,
      notes: 'Origin or destination node is outside the verified Chennai road network graph.',
    };
  }

  if (startNodeId === endNodeId) {
    const node = nodeMap.get(startNodeId)!;
    return {
      reachable: true,
      pathNodeIds: [node.id],
      pathNodeNames: [node.name],
      pathCoords: [[node.lat, node.lng]],
      roadNames: [],
      totalDistanceKm: 0,
      roadStatus: 'accessible',
      usesUnknownSegments: false,
      notes: 'Origin and destination are in the same local zone.',
    };
  }

  // Adjacency list excluding blocked/flooded edges
  const adj = new Map<string, Array<{ to: string; edge: RoadEdge; weight: number }>>();
  for (const node of CHENNAI_NODES) {
    adj.set(node.id, []);
  }
  for (const edge of edges) {
    if (edge.status === 'blocked' || edge.status === 'flooded') continue;
    if (!allowUnknown && edge.status === 'unknown') continue;
    const penalty = edge.status === 'unknown' ? 1.35 : 1.0;
    const weight = edge.distanceKm * penalty;
    adj.get(edge.from)?.push({ to: edge.to, edge, weight });
    adj.get(edge.to)?.push({ to: edge.from, edge, weight });
  }

  // Dijkstra
  const dist = new Map<string, number>();
  const prev = new Map<string, { nodeId: string; edge: RoadEdge } | null>();
  const unvisited = new Set<string>(CHENNAI_NODES.map((n) => n.id));

  for (const node of CHENNAI_NODES) {
    dist.set(node.id, Infinity);
    prev.set(node.id, null);
  }
  dist.set(startNodeId, 0);

  while (unvisited.size > 0) {
    let u: string | null = null;
    let minD = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Infinity;
      if (d < minD) {
        minD = d;
        u = id;
      }
    }
    if (u === null || minD === Infinity || u === endNodeId) break;
    unvisited.delete(u);

    for (const neighbor of adj.get(u) ?? []) {
      if (!unvisited.has(neighbor.to)) continue;
      const alt = minD + neighbor.weight;
      if (alt < (dist.get(neighbor.to) ?? Infinity)) {
        dist.set(neighbor.to, alt);
        prev.set(neighbor.to, { nodeId: u, edge: neighbor.edge });
      }
    }
  }

  if ((dist.get(endNodeId) ?? Infinity) === Infinity) {
    return {
      reachable: false,
      pathNodeIds: [],
      pathNodeNames: [],
      pathCoords: [],
      roadNames: [],
      totalDistanceKm: null,
      roadStatus: 'blocked_isolated',
      usesUnknownSegments: false,
      notes: 'No passable road path found in verified network graph due to flooded/blocked segments. Boat or air access required.',
    };
  }

  const pathNodeIds: string[] = [];
  const usedEdges: RoadEdge[] = [];
  let curr: string | null = endNodeId;
  while (curr) {
    pathNodeIds.unshift(curr);
    const step = prev.get(curr);
    if (step) {
      usedEdges.unshift(step.edge);
      curr = step.nodeId;
    } else {
      curr = null;
    }
  }

  const totalDistanceKm = Number(
    usedEdges.reduce((sum, e) => sum + e.distanceKm, 0).toFixed(2),
  );
  const usesUnknownSegments = usedEdges.some((e) => e.status === 'unknown');
  const blockedCount = edges.filter((e) => e.status === 'blocked' || e.status === 'flooded').length;

  let roadStatus: RouteResult['roadStatus'] = 'accessible';
  if (usesUnknownSegments) {
    roadStatus = 'unknown';
  } else if (blockedCount > 0 && usedEdges.length > 2) {
    roadStatus = 'partial_detour';
  }

  return {
    reachable: true,
    pathNodeIds,
    pathNodeNames: pathNodeIds.map((id) => nodeMap.get(id)!.name),
    pathCoords: pathNodeIds.map((id) => [nodeMap.get(id)!.lat, nodeMap.get(id)!.lng]),
    roadNames: usedEdges.map((e) => e.roadName),
    totalDistanceKm,
    roadStatus,
    usesUnknownSegments,
    notes: usesUnknownSegments
      ? 'Route traverses road segments with unknown flood status; field scout verification recommended.'
      : blockedCount > 0
        ? 'Route calculated using verified passable corridors bypassing reported blocked/flooded links.'
        : 'All segments along the shortest path are currently marked accessible in the graph.',
  };
}

export function findNearestHospitals(lat: number, lng: number, limit = 3): Array<{ node: RoadNode; distanceKm: number }> {
  return CHENNAI_NODES.filter((n) => n.kind === 'hospital')
    .map((node) => ({
      node,
      distanceKm: Number((haversineDistanceMeters(lat, lng, node.lat, node.lng) / 1000).toFixed(2)),
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, limit);
}

export function analyseGraphConnectivity(edges: RoadEdge[]): {
  totalEdges: number;
  accessibleEdges: number;
  blockedOrFloodedEdges: number;
  unknownEdges: number;
  isolatedNodes: string[];
} {
  const activeAdj = new Map<string, Set<string>>();
  for (const n of CHENNAI_NODES) activeAdj.set(n.id, new Set());

  for (const e of edges) {
    if (e.status !== 'blocked' && e.status !== 'flooded') {
      activeAdj.get(e.from)?.add(e.to);
      activeAdj.get(e.to)?.add(e.from);
    }
  }

  const isolatedNodes = CHENNAI_NODES.filter((n) => (activeAdj.get(n.id)?.size ?? 0) === 0).map(
    (n) => n.name,
  );

  return {
    totalEdges: edges.length,
    accessibleEdges: edges.filter((e) => e.status === 'accessible').length,
    blockedOrFloodedEdges: edges.filter((e) => e.status === 'blocked' || e.status === 'flooded').length,
    unknownEdges: edges.filter((e) => e.status === 'unknown').length,
    isolatedNodes,
  };
}
