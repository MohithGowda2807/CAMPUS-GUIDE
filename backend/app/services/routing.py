from __future__ import annotations

import heapq
import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from backend.app.config.database import get_mongo_db

REPO_ROOT = Path(__file__).resolve().parents[3]
FALLBACK_SEED_PATH = REPO_ROOT / "database" / "seed_data" / "rvce_campus_routing_network.json"
OSM_GEOMETRIES_PATH = REPO_ROOT / "database" / "seed_data" / "rvce_campus_osm_geometries.json"

WALK_SPEED_MPS = 1.35  # ~4.85 km/h comfortable campus walking pace
VEHICLE_SPEED_MPS = 4.45  # ~16 km/h internal campus speed limit


@dataclass(frozen=True)
class GraphEdge:
    edge_id: int
    u: str
    v: str
    u_lat: float
    u_lng: float
    v_lat: float
    v_lng: float
    highway: str
    path_class: str  # 'VEHICLE_AND_WALK' | 'WALK_ONLY'
    name: str
    oneway: str  # 'yes' | '-1' | 'no'
    is_steps: bool
    length_m: float


@dataclass(frozen=True)
class SnapPoint:
    edge: GraphEdge
    t: float
    lat: float
    lng: float
    snap_distance_m: float


@dataclass(frozen=True)
class BuildingEntrances:
    building_code: str
    building_name: str
    centroid_lat: float
    centroid_lng: float
    entrances: tuple[tuple[float, float], ...]  # All real doorway & multi-side perimeter access coords


class CampusRoutingGraph:
    def __init__(self, edges: list[GraphEdge]) -> None:
        self.edges = edges
        self.nodes: dict[str, tuple[float, float]] = {}
        self.node_degree: dict[str, int] = {}
        self.walk_adj: dict[str, list[tuple[str, float, GraphEdge]]] = {}
        self.veh_adj: dict[str, list[tuple[str, float, GraphEdge]]] = {}
        self.building_entrances: list[BuildingEntrances] = []

        for e in edges:
            self.nodes[e.u] = (e.u_lat, e.u_lng)
            self.nodes[e.v] = (e.v_lat, e.v_lng)
            self.node_degree[e.u] = self.node_degree.get(e.u, 0) + 1
            self.node_degree[e.v] = self.node_degree.get(e.v, 0) + 1

            # Walking uses BOTH double-line roads (VEHICLE_AND_WALK) and red-dashed paths (WALK_ONLY)
            step_penalty = 1.25 if e.is_steps else 1.0
            w_cost = e.length_m * step_penalty
            self.walk_adj.setdefault(e.u, []).append((e.v, w_cost, e))
            self.walk_adj.setdefault(e.v, []).append((e.u, w_cost, e))

            # Vehicle uses ONLY double-line roads (VEHICLE_AND_WALK) and respects oneway tags
            if e.path_class == "VEHICLE_AND_WALK":
                if e.oneway == "yes":
                    self.veh_adj.setdefault(e.u, []).append((e.v, e.length_m, e))
                elif e.oneway == "-1":
                    self.veh_adj.setdefault(e.v, []).append((e.u, e.length_m, e))
                else:
                    self.veh_adj.setdefault(e.u, []).append((e.v, e.length_m, e))
                    self.veh_adj.setdefault(e.v, []).append((e.u, e.length_m, e))

        self._extract_multi_entrances()
        self._add_open_plaza_walk_edges()

    def _add_open_plaza_walk_edges(self) -> None:
        """
        Synthesizes obstacle-free walkable open-space / courtyard / quadrangle edges across
        open campus white-space between pathways (7m–48m), strictly verified against all 28
        RVCE building footprint polygons so routes never cut through walls while allowing
        natural pedestrian crossing of open plazas and quadrangles.
        """
        if not OSM_GEOMETRIES_PATH.exists():
            return
        try:
            geom_data = json.loads(OSM_GEOMETRIES_PATH.read_text(encoding="utf-8"))
        except Exception:
            return

        ref_lat = 12.92355
        ref_lng = 77.49985
        cos_lat = math.cos(math.radians(ref_lat))

        def to_xy(lat: float, lng: float) -> tuple[float, float]:
            return ((lng - ref_lng) * 111320.0 * cos_lat, (lat - ref_lat) * 110540.0)

        polys: list[tuple[list[tuple[float, float]], float, float, float, float]] = []
        for b in geom_data.get("buildings", []):
            fp = b.get("footprint")
            if not isinstance(fp, dict) or fp.get("type") != "Polygon":
                continue
            ring = fp.get("coordinates", [[]])[0]
            if len(ring) < 3:
                continue
            pts = [to_xy(c[1], c[0]) for c in ring]
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            polys.append((pts, min(xs) - 2.0, max(xs) + 2.0, min(ys) - 2.0, max(ys) + 2.0))

        def ccw(ax: float, ay: float, bx: float, by: float, cx: float, cy: float) -> bool:
            return (cy - ay) * (bx - ax) > (by - ay) * (cx - ax)

        def segs_intersect(
            ax: float, ay: float, bx: float, by: float, cx: float, cy: float, dx: float, dy: float
        ) -> bool:
            return (ccw(ax, ay, cx, cy, dx, dy) != ccw(bx, by, cx, cy, dx, dy)) and (
                ccw(ax, ay, bx, by, cx, cy) != ccw(ax, ay, bx, by, dx, dy)
            )

        def point_in_poly(px: float, py: float, pts: list[tuple[float, float]]) -> bool:
            inside = False
            n = len(pts) - 1
            j = n - 1
            for i in range(n):
                xi, yi = pts[i]
                xj, yj = pts[j]
                if ((yi > py) != (yj > py)) and (px < (xj - xi) * (py - yi) / (yj - yi + 1e-12) + xi):
                    inside = not inside
                j = i
            return inside

        def segment_clear(ax: float, ay: float, bx: float, by: float) -> bool:
            smin_x, smax_x = (ax, bx) if ax < bx else (bx, ax)
            smin_y, smax_y = (ay, by) if ay < by else (by, ay)
            mx, my = (ax + bx) * 0.5, (ay + by) * 0.5
            q1x, q1y = ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25
            q3x, q3y = ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75
            for pts, minx, maxx, miny, maxy in polys:
                if smax_x < minx or smin_x > maxx or smax_y < miny or smin_y > maxy:
                    continue
                if point_in_poly(mx, my, pts) or point_in_poly(q1x, q1y, pts) or point_in_poly(q3x, q3y, pts):
                    return False
                for i in range(len(pts) - 1):
                    if segs_intersect(ax, ay, bx, by, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]):
                        return False
            return True

        existing: set[tuple[str, str]] = set()
        for e in self.edges:
            existing.add((e.u, e.v))
            existing.add((e.v, e.u))

        nodes_xy = {nid: to_xy(lat, lng) for nid, (lat, lng) in self.nodes.items()}
        nids = list(nodes_xy.keys())
        per_node: dict[str, int] = {}
        next_edge_id = max((e.edge_id for e in self.edges), default=10000) + 1

        for i, u in enumerate(nids):
            ux, uy = nodes_xy[u]
            cands: list[tuple[float, str, float, float]] = []
            for j in range(i + 1, len(nids)):
                v = nids[j]
                if (u, v) in existing:
                    continue
                vx, vy = nodes_xy[v]
                dx, dy = vx - ux, vy - uy
                if abs(dx) > 48.0 or abs(dy) > 48.0:
                    continue
                d = math.hypot(dx, dy)
                if 7.0 <= d <= 48.0:
                    cands.append((d, v, vx, vy))
            cands.sort(key=lambda x: x[0])
            for d, v, vx, vy in cands[:5]:
                if per_node.get(u, 0) >= 4 or per_node.get(v, 0) >= 4:
                    continue
                if segment_clear(ux, uy, vx, vy):
                    u_lat, u_lng = self.nodes[u]
                    v_lat, v_lng = self.nodes[v]
                    plaza_edge = GraphEdge(
                        edge_id=next_edge_id,
                        u=u,
                        v=v,
                        u_lat=u_lat,
                        u_lng=u_lng,
                        v_lat=v_lat,
                        v_lng=v_lng,
                        highway="pedestrian",
                        path_class="WALK_ONLY",
                        name="Campus Open Courtyard",
                        oneway="no",
                        is_steps=False,
                        length_m=round(d, 2),
                    )
                    next_edge_id += 1
                    # Gentle 1.12x preference for paved footpaths; seamlessly cuts across open plazas when shorter
                    w_cost = plaza_edge.length_m * 1.12
                    self.walk_adj.setdefault(u, []).append((v, w_cost, plaza_edge))
                    self.walk_adj.setdefault(v, []).append((u, w_cost, plaza_edge))
                    existing.add((u, v))
                    existing.add((v, u))
                    per_node[u] = per_node.get(u, 0) + 1
                    per_node[v] = per_node.get(v, 0) + 1

    def _extract_multi_entrances(self) -> None:
        """
        Automatically identifies ALL physical entrances for every RVCE building footprint:
        1. Every degree-1 red-dashed footway doorway node within 16m of the building perimeter.
        2. Closest perimeter access node on each compass side (N/S/E/W) within 14m of the building
           polygon, deduplicated so every side with a real walkway/gate is routable!
        """
        if not OSM_GEOMETRIES_PATH.exists():
            return
        try:
            geom_data = json.loads(OSM_GEOMETRIES_PATH.read_text(encoding="utf-8"))
        except Exception:
            return

        for b in geom_data.get("buildings", []):
            clat = float(b["latitude"])
            clng = float(b["longitude"])
            fp = b.get("footprint")
            if not isinstance(fp, dict) or fp.get("type") != "Polygon":
                continue
            ring = fp.get("coordinates", [[]])[0]
            if len(ring) < 3:
                continue

            chosen: list[tuple[float, float]] = []

            def _add_if_distinct(lat: float, lng: float, min_sep_m: float = 9.0) -> None:
                for ex_lat, ex_lng in chosen:
                    if haversine_m(lat, lng, ex_lat, ex_lng) < min_sep_m:
                        return
                chosen.append((lat, lng))

            def _min_poly_dist(nlat: float, nlng: float) -> float:
                best_d = 1e9
                for i in range(len(ring) - 1):
                    d, _, _, _ = project_point_to_segment(
                        nlat, nlng, ring[i][1], ring[i][0], ring[i + 1][1], ring[i + 1][0]
                    )
                    if d < best_d:
                        best_d = d
                return best_d

            # Priority 1: Explicit OSM doorway endpoints (degree-1 red-dashed walkway tips)
            deg1_candidates: list[tuple[float, float, float]] = []
            quadrant_best: dict[int, tuple[float, float, float]] = {}

            for nid, (nlat, nlng) in self.nodes.items():
                # Fast bounding box pre-filter (~90m)
                if abs(nlat - clat) > 0.0010 or abs(nlng - clng) > 0.0010:
                    continue
                pd = _min_poly_dist(nlat, nlng)
                if pd <= 16.0 and self.node_degree.get(nid, 0) == 1:
                    deg1_candidates.append((pd, nlat, nlng))
                if pd <= 14.0:
                    # 4 compass quadrants relative to building centroid (N/E/S/W)
                    brg = bearing_deg(clat, clng, nlat, nlng)
                    quad = int(((brg + 45.0) % 360.0) // 90.0)
                    prev = quadrant_best.get(quad)
                    if prev is None or pd < prev[0]:
                        quadrant_best[quad] = (pd, nlat, nlng)

            for _, lat, lng in sorted(deg1_candidates, key=lambda x: x[0]):
                _add_if_distinct(lat, lng, min_sep_m=7.0)
            for _, lat, lng in sorted(quadrant_best.values(), key=lambda x: x[0]):
                _add_if_distinct(lat, lng, min_sep_m=10.0)

            if chosen:
                self.building_entrances.append(
                    BuildingEntrances(
                        building_code=str(b["building_code"]),
                        building_name=str(b["building_name"]),
                        centroid_lat=clat,
                        centroid_lng=clng,
                        entrances=tuple(chosen),
                    )
                )


_cached_graph: CampusRoutingGraph | None = None


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def project_point_to_segment(
    plat: float,
    plng: float,
    alat: float,
    alng: float,
    blat: float,
    blng: float,
) -> tuple[float, float, float, float]:
    cos_lat = math.cos(math.radians(12.92355))
    px = (plng - alng) * 111320.0 * cos_lat
    py = (plat - alat) * 110540.0
    bx = (blng - alng) * 111320.0 * cos_lat
    by = (blat - alat) * 110540.0
    l2 = bx * bx + by * by
    t = 0.0 if l2 < 1e-12 else max(0.0, min(1.0, (px * bx + py * by) / l2))
    qx = t * bx
    qy = t * by
    dist = math.hypot(px - qx, py - qy)
    qlat = alat + qy / 110540.0
    qlng = alng + qx / (111320.0 * cos_lat)
    return dist, t, round(qlat, 7), round(qlng, 7)


def bearing_deg(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lng2 - lng1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def compass_direction(brg: float) -> str:
    dirs = [
        "north",
        "northeast",
        "east",
        "southeast",
        "south",
        "southwest",
        "west",
        "northwest",
    ]
    return dirs[int((brg + 22.5) // 45.0) % 8]


def _build_graph_from_fallback_file() -> CampusRoutingGraph:
    payload = json.loads(FALLBACK_SEED_PATH.read_text(encoding="utf-8"))
    nodes = payload["nodes"]
    edges: list[GraphEdge] = []
    for item in payload["edges"]:
        u_id = str(item["u"])
        v_id = str(item["v"])
        edges.append(
            GraphEdge(
                edge_id=int(item["edge_id"]),
                u=u_id,
                v=v_id,
                u_lat=float(nodes[u_id]["lat"]),
                u_lng=float(nodes[u_id]["lng"]),
                v_lat=float(nodes[v_id]["lat"]),
                v_lng=float(nodes[v_id]["lng"]),
                highway=item["highway"],
                path_class=item["path_class"],
                name=item.get("name", ""),
                oneway=item.get("oneway", "no"),
                is_steps=bool(item.get("is_steps", False)),
                length_m=float(item["length_m"]),
            )
        )
    return CampusRoutingGraph(edges)


async def get_campus_routing_graph() -> CampusRoutingGraph:
    global _cached_graph
    if _cached_graph is not None:
        return _cached_graph

    try:
        mdb = get_mongo_db()
        docs = await mdb.campus_pathways.find({}, {"_id": 0, "updated_at": 0}).to_list(length=2000)
        if docs:
            edges = [
                GraphEdge(
                    edge_id=int(d["edge_id"]),
                    u=str(d["u"]),
                    v=str(d["v"]),
                    u_lat=float(d["u_lat"]),
                    u_lng=float(d["u_lng"]),
                    v_lat=float(d["v_lat"]),
                    v_lng=float(d["v_lng"]),
                    highway=d["highway"],
                    path_class=d["path_class"],
                    name=d.get("name", ""),
                    oneway=d.get("oneway", "no"),
                    is_steps=bool(d.get("is_steps", False)),
                    length_m=float(d["length_m"]),
                )
                for d in docs
            ]
            _cached_graph = CampusRoutingGraph(edges)
            return _cached_graph
    except Exception:
        pass

    _cached_graph = _build_graph_from_fallback_file()
    return _cached_graph


def _snap_point(graph: CampusRoutingGraph, lat: float, lng: float, mode: str) -> SnapPoint:
    best: SnapPoint | None = None
    for e in graph.edges:
        if mode == "VEHICLE" and e.path_class != "VEHICLE_AND_WALK":
            continue
        dist, t, qlat, qlng = project_point_to_segment(
            lat, lng, e.u_lat, e.u_lng, e.v_lat, e.v_lng
        )
        if best is None or dist < best.snap_distance_m:
            best = SnapPoint(edge=e, t=t, lat=qlat, lng=qlng, snap_distance_m=dist)
    if best is None:
        raise ValueError("Routing graph has no eligible campus edges.")
    return best


def _solve_network_leg(
    graph: CampusRoutingGraph,
    start_snap: SnapPoint,
    end_snap: SnapPoint,
    mode: str,
) -> tuple[list[list[float]], list[GraphEdge], float]:
    """
    Finds exact shortest path between two snapped points on the campus network.
    Returns (polyline_lat_lng, traversed_edges, total_distance_m).
    """
    START_ID = "__START__"
    END_ID = "__END__"

    base_adj = graph.veh_adj if mode == "VEHICLE" else graph.walk_adj

    # Check direct same-edge travel
    se = start_snap.edge
    ee = end_snap.edge
    same_edge_dist: float | None = None
    if se.edge_id == ee.edge_id:
        allowed = True
        if mode == "VEHICLE":
            if se.oneway == "yes" and start_snap.t > end_snap.t + 1e-6:
                allowed = False
            elif se.oneway == "-1" and start_snap.t < end_snap.t - 1e-6:
                allowed = False
        if allowed:
            same_edge_dist = abs(end_snap.t - start_snap.t) * se.length_m

    # Virtual outgoing edges from START_ID
    start_out: list[tuple[str, float, GraphEdge]] = []
    dist_to_u = start_snap.t * se.length_m
    dist_to_v = (1.0 - start_snap.t) * se.length_m
    pen_s = 1.25 if (mode == "WALKING" and se.is_steps) else 1.0

    if mode == "WALKING":
        start_out.append((se.u, dist_to_u * pen_s, se))
        start_out.append((se.v, dist_to_v * pen_s, se))
    else:
        if se.oneway == "yes":
            start_out.append((se.v, dist_to_v, se))
        elif se.oneway == "-1":
            start_out.append((se.u, dist_to_u, se))
        else:
            start_out.append((se.u, dist_to_u, se))
            start_out.append((se.v, dist_to_v, se))

    # Virtual incoming costs to END_ID from ee.u and ee.v
    end_in: dict[str, tuple[float, GraphEdge]] = {}
    dist_from_u = end_snap.t * ee.length_m
    dist_from_v = (1.0 - end_snap.t) * ee.length_m
    pen_e = 1.25 if (mode == "WALKING" and ee.is_steps) else 1.0

    if mode == "WALKING":
        end_in[ee.u] = (dist_from_u * pen_e, ee)
        end_in[ee.v] = (dist_from_v * pen_e, ee)
    else:
        if ee.oneway == "yes":
            end_in[ee.u] = (dist_from_u, ee)
        elif ee.oneway == "-1":
            end_in[ee.v] = (dist_from_v, ee)
        else:
            end_in[ee.u] = (dist_from_u, ee)
            end_in[ee.v] = (dist_from_v, ee)

    # Dijkstra search
    dist_map: dict[str, float] = {START_ID: 0.0}
    prev_map: dict[str, tuple[str, GraphEdge]] = {}
    pq: list[tuple[float, str]] = [(0.0, START_ID)]

    if same_edge_dist is not None:
        same_cost = same_edge_dist * pen_s
        dist_map[END_ID] = same_cost
        prev_map[END_ID] = (START_ID, se)
        heapq.heappush(pq, (same_cost, END_ID))

    while pq:
        d_cur, u = heapq.heappop(pq)
        if d_cur > dist_map.get(u, float("inf")) + 1e-9:
            continue
        if u == END_ID:
            break

        neighbors = start_out if u == START_ID else base_adj.get(u, [])
        for nxt, w_cost, edge_obj in neighbors:
            nd = d_cur + w_cost
            if nd < dist_map.get(nxt, float("inf")):
                dist_map[nxt] = nd
                prev_map[nxt] = (u, edge_obj)
                heapq.heappush(pq, (nd, nxt))

        if u in end_in:
            add_cost, edge_end = end_in[u]
            nd_end = d_cur + add_cost
            if nd_end < dist_map.get(END_ID, float("inf")):
                dist_map[END_ID] = nd_end
                prev_map[END_ID] = (u, edge_end)
                heapq.heappush(pq, (nd_end, END_ID))

    if END_ID not in prev_map:
        raise ValueError("No valid campus route found between selected points.")

    # Reconstruct node & edge sequence
    node_chain: list[str] = []
    edge_chain: list[GraphEdge] = []
    cur = END_ID
    while cur != START_ID:
        p_node, p_edge = prev_map[cur]
        node_chain.append(cur)
        edge_chain.append(p_edge)
        cur = p_node
    node_chain.append(START_ID)
    node_chain.reverse()
    edge_chain.reverse()

    # Build deduplicated coordinate list + exact geometric length
    coords: list[list[float]] = [[start_snap.lat, start_snap.lng]]
    for nid in node_chain[1:-1]:
        nlat, nlng = graph.nodes[nid]
        if haversine_m(coords[-1][0], coords[-1][1], nlat, nlng) > 0.35:
            coords.append([nlat, nlng])
    if haversine_m(coords[-1][0], coords[-1][1], end_snap.lat, end_snap.lng) > 0.35:
        coords.append([end_snap.lat, end_snap.lng])
    elif len(coords) == 1:
        coords.append([end_snap.lat, end_snap.lng])

    total_m = sum(
        haversine_m(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1])
        for i in range(len(coords) - 1)
    )
    return coords, edge_chain, round(total_m, 1)


def _describe_edge(edge: GraphEdge, mode: str) -> str:
    raw_name = (edge.name or "").strip()
    if raw_name and raw_name not in ("Campus Walkway Connector",):
        return raw_name
    if edge.is_steps:
        return "Campus Pedestrian Steps"
    if edge.path_class == "WALK_ONLY":
        return "Campus Pedestrian Walkway"
    return "Campus Internal Road" if mode == "VEHICLE" else "Campus Roadway"


def _build_turn_steps(
    coords: list[list[float]],
    edges: list[GraphEdge],
    mode: str,
    prefix_verb: str,
) -> list[dict[str, Any]]:
    if len(coords) < 2:
        return []

    # Group consecutive edges with identical descriptive label unless sharp turn occurs
    segments: list[dict[str, Any]] = []
    n_seg = len(coords) - 1
    for i in range(n_seg):
        p1, p2 = coords[i], coords[i + 1]
        seg_len = haversine_m(p1[0], p1[1], p2[0], p2[1])
        if seg_len < 0.8:
            continue
        edge_ref = edges[min(i, len(edges) - 1)] if edges else None
        way_label = _describe_edge(edge_ref, mode) if edge_ref else "Campus Path"
        brg = bearing_deg(p1[0], p1[1], p2[0], p2[1])
        is_walk_only = bool(edge_ref and edge_ref.path_class == "WALK_ONLY")
        is_steps = bool(edge_ref and edge_ref.is_steps)
        segments.append(
            {
                "label": way_label,
                "len": seg_len,
                "start_brg": brg,
                "end_brg": brg,
                "coord": p1,
                "is_walk_only": is_walk_only,
                "is_steps": is_steps,
            }
        )

    if not segments:
        return []

    merged: list[dict[str, Any]] = [segments[0].copy()]
    for seg in segments[1:]:
        prev = merged[-1]
        delta = (seg["start_brg"] - prev["end_brg"] + 540.0) % 360.0 - 180.0
        same_label = seg["label"] == prev["label"]
        # Merge if same road/path name and no sharp turn, OR very short jog (< 12m) with gentle turn
        if (same_label and abs(delta) < 52.0) or (seg["len"] < 10.0 and abs(delta) < 35.0):
            prev["len"] += seg["len"]
            prev["end_brg"] = seg["end_brg"]
            prev["is_steps"] = prev["is_steps"] or seg["is_steps"]
        else:
            merged.append(seg.copy())

    steps: list[dict[str, Any]] = []
    for idx, m in enumerate(merged):
        dist_round = max(1, int(round(m["len"])))
        if idx == 0:
            cdir = compass_direction(m["start_brg"])
            instr = f"{prefix_verb} {cdir} on {m['label']}"
            maneuver = "DEPART"
        else:
            prev_brg = merged[idx - 1]["end_brg"]
            delta = (m["start_brg"] - prev_brg + 540.0) % 360.0 - 180.0
            if delta > 42.0:
                instr = f"Turn right onto {m['label']}"
                maneuver = "TURN_RIGHT"
            elif delta > 18.0:
                instr = f"Keep slight right onto {m['label']}"
                maneuver = "SLIGHT_RIGHT"
            elif delta < -42.0:
                instr = f"Turn left onto {m['label']}"
                maneuver = "TURN_LEFT"
            elif delta < -18.0:
                instr = f"Keep slight left onto {m['label']}"
                maneuver = "SLIGHT_LEFT"
            else:
                instr = f"Continue straight onto {m['label']}"
                maneuver = "CONTINUE"

        steps.append(
            {
                "instruction": instr,
                "distance_m": dist_round,
                "maneuver": maneuver,
                "path_type": "STEPS"
                if m["is_steps"]
                else ("WALKWAY" if m["is_walk_only"] else "ROAD"),
                "lat": m["coord"][0],
                "lng": m["coord"][1],
            }
        )
    return steps


def _resolve_candidate_snaps(
    graph: CampusRoutingGraph,
    lat: float,
    lng: float,
    mode: str,
) -> tuple[list[SnapPoint], bool]:
    """
    If (lat, lng) matches a known RVCE building centroid (<= 14m), returns snapped network
    access points for ALL real entrances of that building (is_building_entrance=True).
    Otherwise returns the single nearest network snap for that outdoor GPS/custom coordinate.
    """
    best_bldg: BuildingEntrances | None = None
    best_dist = 14.0
    for be in graph.building_entrances:
        d = haversine_m(lat, lng, be.centroid_lat, be.centroid_lng)
        if d < best_dist:
            best_dist = d
            best_bldg = be

    if best_bldg is not None and best_bldg.entrances:
        snaps: list[SnapPoint] = []
        for elat, elng in best_bldg.entrances:
            snaps.append(_snap_point(graph, elat, elng, mode))
        return snaps, True

    return [_snap_point(graph, lat, lng, mode)], False


def _solve_best_entrance_leg(
    graph: CampusRoutingGraph,
    start_snaps: list[SnapPoint],
    end_snaps: list[SnapPoint],
    mode: str,
) -> tuple[SnapPoint, SnapPoint, list[list[float]], list[GraphEdge], float]:
    """
    Evaluates all (origin entrance, destination entrance) pairs and returns the
    true globally shortest walkable/drivable route across all building entrances.
    """
    best_result: tuple[SnapPoint, SnapPoint, list[list[float]], list[GraphEdge], float] | None = None
    best_cost = float("inf")
    for s_snap in start_snaps:
        for e_snap in end_snaps:
            try:
                coords, edges, net_m = _solve_network_leg(graph, s_snap, e_snap, mode)
            except ValueError:
                continue
            # Include minor off-road snap distance for Vehicle drop-off accuracy
            eval_cost = net_m + (s_snap.snap_distance_m + e_snap.snap_distance_m if mode == "VEHICLE" else 0.0)
            if eval_cost < best_cost:
                best_cost = eval_cost
                best_result = (s_snap, e_snap, coords, edges, net_m)
    if best_result is None:
        raise ValueError("No valid campus route found between selected points.")
    return best_result


async def compute_campus_route(
    from_lat: float,
    from_lng: float,
    to_lat: float,
    to_lng: float,
    mode: str = "WALKING",
    from_label: str = "Starting Point",
    to_label: str = "Destination",
) -> dict[str, Any]:
    mode_norm = "VEHICLE" if mode.upper() == "VEHICLE" else "WALKING"
    graph = await get_campus_routing_graph()

    legs: list[dict[str, Any]] = []
    all_steps: list[dict[str, Any]] = []
    uses_steps = False
    walkway_m = 0.0
    road_m = 0.0

    if mode_norm == "WALKING":
        start_candidates, start_is_bldg = _resolve_candidate_snaps(graph, from_lat, from_lng, "WALKING")
        end_candidates, end_is_bldg = _resolve_candidate_snaps(graph, to_lat, to_lng, "WALKING")
        s_snap, e_snap, coords, edges, net_m = _solve_best_entrance_leg(
            graph, start_candidates, end_candidates, "WALKING"
        )

        # Only add off-path access connector for non-building GPS/custom points genuinely off a walkway (> 3m).
        # For building-to-building routes, the walk starts and ends accurately right at the physical entrance doorway!
        if not start_is_bldg and s_snap.snap_distance_m > 3.0:
            legs.append(
                {
                    "leg_type": "ACCESS_CONNECTOR",
                    "distance_m": round(s_snap.snap_distance_m, 1),
                    "duration_seconds": max(1, int(round(s_snap.snap_distance_m / WALK_SPEED_MPS))),
                    "summary": "Access path to campus walkway",
                    "coordinates": [[from_lat, from_lng], [s_snap.lat, s_snap.lng]],
                }
            )

        dur_s = max(5, int(round(net_m / WALK_SPEED_MPS)))
        legs.append(
            {
                "leg_type": "WALK",
                "distance_m": net_m,
                "duration_seconds": dur_s,
                "summary": f"Walk to {to_label}",
                "coordinates": coords,
            }
        )

        if not end_is_bldg and e_snap.snap_distance_m > 3.0:
            legs.append(
                {
                    "leg_type": "ACCESS_CONNECTOR",
                    "distance_m": round(e_snap.snap_distance_m, 1),
                    "duration_seconds": max(1, int(round(e_snap.snap_distance_m / WALK_SPEED_MPS))),
                    "summary": f"Entrance approach to {to_label}",
                    "coordinates": [[e_snap.lat, e_snap.lng], [to_lat, to_lng]],
                }
            )

        for e in edges:
            if e.is_steps:
                uses_steps = True
            if e.path_class == "WALK_ONLY":
                walkway_m += e.length_m
            else:
                road_m += e.length_m

        all_steps.extend(_build_turn_steps(coords, edges, "WALKING", "Walk"))
        arrive_lat = e_snap.lat if end_is_bldg else to_lat
        arrive_lng = e_snap.lng if end_is_bldg else to_lng
        all_steps.append(
            {
                "instruction": f"Arrive at {to_label} entrance" if end_is_bldg else f"Arrive at {to_label}",
                "distance_m": 0,
                "maneuver": "ARRIVE",
                "path_type": "DESTINATION",
                "lat": arrive_lat,
                "lng": arrive_lng,
            }
        )
    else:
        # VEHICLE MODE: Multi-entrance road drop-off routing strictly on double-line campus roads
        v_starts, start_is_bldg = _resolve_candidate_snaps(graph, from_lat, from_lng, "VEHICLE")
        v_ends, end_is_bldg = _resolve_candidate_snaps(graph, to_lat, to_lng, "VEHICLE")
        v_start, v_end, d_coords, d_edges, d_m = _solve_best_entrance_leg(
            graph, v_starts, v_ends, "VEHICLE"
        )

        # Optional initial walk to nearest road if starting inside pedestrian zone
        used_start_walk = False
        if not start_is_bldg and v_start.snap_distance_m > 32.0:
            ws_start = _snap_point(graph, from_lat, from_lng, "WALKING")
            ws_end = _snap_point(graph, v_start.lat, v_start.lng, "WALKING")
            w_coords, w_edges, w_m = _solve_network_leg(graph, ws_start, ws_end, "WALKING")
            if 4.0 < w_m <= v_start.snap_distance_m * 2.4:
                used_start_walk = True
                legs.append(
                    {
                        "leg_type": "WALK",
                        "distance_m": w_m,
                        "duration_seconds": max(5, int(round(w_m / WALK_SPEED_MPS))),
                        "summary": "Walk to nearest campus vehicle road",
                        "coordinates": [[from_lat, from_lng], *w_coords],
                    }
                )
                walkway_m += w_m
                all_steps.extend(_build_turn_steps(w_coords, w_edges, "WALKING", "Walk"))
        if not used_start_walk and not start_is_bldg and v_start.snap_distance_m > 3.0:
            legs.append(
                {
                    "leg_type": "ACCESS_CONNECTOR",
                    "distance_m": round(v_start.snap_distance_m, 1),
                    "duration_seconds": max(3, int(round(v_start.snap_distance_m / WALK_SPEED_MPS))),
                    "summary": "Join campus road",
                    "coordinates": [[from_lat, from_lng], [v_start.lat, v_start.lng]],
                }
            )

        # Primary vehicle drive leg strictly on double-line roads
        d_dur = max(5, int(round(d_m / VEHICLE_SPEED_MPS)))
        legs.append(
            {
                "leg_type": "DRIVE",
                "distance_m": d_m,
                "duration_seconds": d_dur,
                "summary": f"Drive along campus roads toward {to_label}",
                "coordinates": d_coords,
            }
        )
        road_m += d_m
        all_steps.extend(_build_turn_steps(d_coords, d_edges, "VEHICLE", "Drive"))

        # Final pedestrian walk from road drop-off point if destination is inside pedestrian zone
        used_end_walk = False
        if v_end.snap_distance_m > 28.0:
            we_start = _snap_point(graph, v_end.lat, v_end.lng, "WALKING")
            we_ends, _ = _resolve_candidate_snaps(graph, to_lat, to_lng, "WALKING")
            _, best_we, wt_coords, wt_edges, wt_m = _solve_best_entrance_leg(
                graph, [we_start], we_ends, "WALKING"
            )
            if wt_m <= v_end.snap_distance_m * 2.4:
                used_end_walk = True
                full_tail = [[v_end.lat, v_end.lng], *wt_coords]
                tail_total_m = round(wt_m, 1)
                legs.append(
                    {
                        "leg_type": "WALK",
                        "distance_m": tail_total_m,
                        "duration_seconds": max(5, int(round(tail_total_m / WALK_SPEED_MPS))),
                        "summary": f"Walk from vehicle drop-off to {to_label}",
                        "coordinates": full_tail,
                    }
                )
                walkway_m += tail_total_m
                for e in wt_edges:
                    if e.is_steps:
                        uses_steps = True
                all_steps.append(
                    {
                        "instruction": f"Vehicle drop-off — continue on foot toward {to_label}",
                        "distance_m": int(round(tail_total_m)),
                        "maneuver": "DROPOFF_WALK",
                        "path_type": "WALKWAY",
                        "lat": v_end.lat,
                        "lng": v_end.lng,
                    }
                )
                to_lat, to_lng = best_we.lat, best_we.lng
        if not used_end_walk and not end_is_bldg and v_end.snap_distance_m > 3.0:
            legs.append(
                {
                    "leg_type": "ACCESS_CONNECTOR",
                    "distance_m": round(v_end.snap_distance_m, 1),
                    "duration_seconds": max(2, int(round(v_end.snap_distance_m / WALK_SPEED_MPS))),
                    "summary": f"Entrance approach to {to_label}",
                    "coordinates": [[v_end.lat, v_end.lng], [to_lat, to_lng]],
                }
            )

        all_steps.append(
            {
                "instruction": f"Arrive at {to_label}",
                "distance_m": 0,
                "maneuver": "ARRIVE",
                "path_type": "DESTINATION",
                "lat": to_lat,
                "lng": to_lng,
            }
        )

    total_distance_m = round(sum(leg["distance_m"] for leg in legs), 1)
    total_duration_s = sum(int(leg["duration_seconds"]) for leg in legs)

    return {
        "mode": mode_norm,
        "from": {"label": from_label, "lat": from_lat, "lng": from_lng},
        "to": {"label": to_label, "lat": to_lat, "lng": to_lng},
        "total_distance_m": total_distance_m,
        "total_duration_seconds": total_duration_s,
        "uses_steps": uses_steps,
        "breakdown": {
            "road_distance_m": round(road_m, 1),
            "walkway_distance_m": round(walkway_m, 1),
        },
        "legs": legs,
        "steps": all_steps,
    }
