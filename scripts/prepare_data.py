"""
Prepare the A9 app's data from the GIS shapefiles in data/GIS.

Outputs (written to a9-app/src/data/):
  route.json       the A9 centreline, south (Polmont) to north (Scrabster),
                   as [lon, lat] pairs, plus its length in metres
  collisions.json  one entry per collision on the A9: position along the route
                   (0 = south end, 1 = north end), lon/lat, year, severity, ...

Usage (needs: pip install pyshp pyproj):
  python scripts/prepare_data.py

Re-run it whenever you change the shapefiles.
"""
import heapq
import json
import math
from pathlib import Path

import shapefile
from pyproj import Transformer

ROOT = Path(__file__).resolve().parent.parent
GIS = ROOT / "data" / "GIS"
OUT = ROOT / "a9-app" / "src" / "data"

ROADS = GIS / "OS-Roads-A9Area"
COLLISIONS = GIS / "Road-Traffic-Collisions_Pt_A9"
# DfT annual average daily flow (AADF) for the A9's count points, one file per
# year, from https://roadtraffic.dft.gov.uk/api/average-annual-daily-flow
# ?filter[road_name]=A9&filter[year]=YYYY&page[size]=250
TRAFFIC = ROOT / "data" / "traffic"
# Count points further than this (m) from the route are ignored.
TRAFFIC_MAX_OFFSET = 300

# Max distance (m) between a collision and the route for it to count.
MAX_OFFSET = 20
# Route simplification tolerance (m) for the web: keeps the file small.
SIMPLIFY = 15
# The reference line the bars stand on: the route simplified to this
# tolerance (m), then smoothed. Collisions are counted along it, as on
# visquill.com/gallery/uk-a1, so the bars are evenly spaced.
REFERENCE_SIMPLIFY = 7000
REFERENCE_SMOOTHING = 4

to_wgs84 = Transformer.from_crs("EPSG:27700", "EPSG:4326", always_xy=True)


# ─── Route: chain the OS road links into one centreline ──────────────────
def build_route():
    r = shapefile.Reader(str(ROADS))
    edges = {}  # node -> list of (neighbour, length, coords from node to neighbour)
    node_xy = {}
    for shape, rec in zip(r.shapes(), r.records()):
        rec = rec.as_dict()
        if rec["formOfWay"] == "Slip Road":
            continue
        pts = [(p[0], p[1]) for p in shape.points]
        a, b = rec["startNode"], rec["endNode"]
        length = sum(math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
        form = rec["formOfWay"]
        edges.setdefault(a, []).append((b, length, pts, form))
        edges.setdefault(b, []).append((a, length, pts[::-1], form))
        node_xy[a], node_xy[b] = pts[0], pts[-1]

    # Bridge small gaps in the network: join each dead end to the nearest
    # node of the network within 60 m (OS links sometimes don't share nodes).
    dead_ends = [n for n, e in edges.items() if len(e) == 1]
    for n in dead_ends:
        best, best_d = None, 60.0
        for m, xy in node_xy.items():
            if m == n or any(e[0] == m for e in edges[n]):
                continue
            d = math.dist(node_xy[n], xy)
            if d < best_d:
                best, best_d = m, d
        if best:
            seg = [node_xy[n], node_xy[best]]
            edges[n].append((best, best_d, seg, "Gap"))
            edges[best].append((n, best_d, seg[::-1], "Gap"))

    south = min(node_xy, key=lambda n: node_xy[n][1])
    north = max(node_xy, key=lambda n: node_xy[n][1])

    # Shortest path south -> north: on dual carriageways it takes one side.
    dist, prev = {south: 0.0}, {}
    queue = [(0.0, south)]
    while queue:
        d, n = heapq.heappop(queue)
        if n == north:
            break
        if d > dist.get(n, math.inf):
            continue
        for m, length, pts, form in edges[n]:
            nd = d + length
            if nd < dist.get(m, math.inf):
                dist[m], prev[m] = nd, (n, pts, form)
                heapq.heappush(queue, (nd, m))
    if north not in prev:
        raise SystemExit("The road network has a gap: no path from south to north end.")

    # The path, and for each point the form of way of the link it ends.
    path, forms, n = [], [], north
    while n != south:
        p, pts, form = prev[n]
        path = pts[1:] + path if path else pts
        forms = [form] * (len(pts) - 1) + forms if forms else [form] * len(pts)
        n = p
    if path[0] != node_xy[south]:
        path, forms = [node_xy[south]] + path, [forms[0]] + forms
    return path, forms


def simplify(pts, tol):
    """Douglas–Peucker."""
    return [pts[i] for i in simplify_indices(pts, tol)]


def simplify_indices(pts, tol):
    """Douglas–Peucker: the indices of the points kept."""
    if len(pts) < 3:
        return list(range(len(pts)))
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        (x1, y1), (x2, y2) = pts[i], pts[j]
        L = math.dist(pts[i], pts[j]) or 1e-9
        best, best_d = None, tol
        for k in range(i + 1, j):
            x, y = pts[k]
            d = abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / L
            if d > best_d:
                best, best_d = k, d
        if best is not None:
            keep[best] = True
            stack += [(i, best), (best, j)]
    return [i for i, k in enumerate(keep) if k]


def chaikin(pts, iterations):
    """Corner-cutting smoothing; keeps the end points."""
    for _ in range(iterations):
        out = [pts[0]]
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            out.append((0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by))
            out.append((0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by))
        out.append(pts[-1])
        pts = out
    return pts


def cumulative(pts):
    cum = [0.0]
    for i in range(len(pts) - 1):
        cum.append(cum[-1] + math.dist(pts[i], pts[i + 1]))
    return cum


def project(route, cum, p):
    """Distance along the route of the point nearest p, and the offset."""
    best = (math.inf, 0.0)
    for i in range(len(route) - 1):
        (ax, ay), (bx, by) = route[i], route[i + 1]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy or 1e-9
        t = max(0.0, min(1.0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L2))
        q = (ax + t * dx, ay + t * dy)
        d = math.dist(p, q)
        if d < best[0]:
            best = (d, cum[i] + t * math.sqrt(L2))
    return best


def main():
    full, forms = build_route()
    kept = simplify_indices(full, SIMPLIFY)
    route = [full[i] for i in kept]
    speeds = [0] * len(route)
    cum = cumulative(route)
    total = cum[-1]

    reference = chaikin(simplify(full, REFERENCE_SIMPLIFY), REFERENCE_SMOOTHING)
    ref_cum = cumulative(reference)
    ref_total = ref_cum[-1]

    # For each route vertex, its position along the reference line (kept in
    # order), so the app can turn a stretch of the reference into road km.
    route_ref, last = [], 0.0
    for p in route:
        r = project(reference, ref_cum, p)[1] / ref_total
        last = max(last, r)
        route_ref.append(round(last, 6))

    r = shapefile.Reader(str(COLLISIONS))
    out, skipped = [], {"not A9": 0, "too far": 0}
    for shape, rec in zip(r.shapes(), r.records()):
        rec = rec.as_dict()
        # On the A9: first road or second road is A9 (class 3 = A, number 9).
        on_a9 = (rec["first_road"], rec["first_ro_1"]) == ("3", "9") or \
                (rec["second_roa"], rec["second_r_1"]) == ("3", "9")
        if not on_a9:
            skipped["not A9"] += 1
            continue
        offset, along = project(route, cum, shape.points[0])
        if offset > MAX_OFFSET:
            skipped["too far"] += 1
            continue
        out.append({
            "id": rec["collision_"],
            "pos": round(along / total, 6),
            "ref": round(project(reference, ref_cum, shape.points[0])[1] / ref_total, 6),
            "lon": float(rec["longitude"]),
            "lat": float(rec["latitude"]),
            "year": int(rec["collisio_1"]),
            "date": rec["date"][:10],
            "severity": int(rec["collisio_3"]),  # 1 fatal, 2 serious, 3 slight
            "vehicles": int(rec["number_of_"]),
            "casualties": int(rec["number_o_1"]),
            "speedLimit": int(rec["speed_limi"]),
            # STATS19 codes, decoded in the app (-1 = not recorded)
            "time": rec["time"],
            "day": int(rec["day_of_wee"]),
            "roadType": int(rec["road_type"]),
            "junction": int(rec["junction_d"]),        # junction_detail_historic
            "light": int(rec["light_cond"]),
            "weather": int(rec["weather_co"]),
            "surface": int(rec["road_surfa"]),
            "special": int(rec["special_co"]),
            "hazards": int(rec["carriagewa"]),          # carriageway_hazards_historic
            "urban": int(rec["urban_or_r"]),
            "police": int(rec["did_police"]),
        })
    out.sort(key=lambda c: c["pos"])

    # Speed limit per route point: the limit recorded in the DfT data at the
    # nearest collision along the road.
    known = [(c["pos"] * total, c["speedLimit"]) for c in out if c["speedLimit"] > 0]
    for i, d in enumerate(cum):
        speeds[i] = min(known, key=lambda k: abs(k[0] - d))[1]
    # Runs of equal limit, each with its points (shared at the joins).
    runs = []
    for i in range(len(route) - 1):
        if runs and runs[-1]["limit"] == speeds[i]:
            runs[-1]["pts"].append(route[i + 1])
        else:
            runs.append({"limit": speeds[i], "pts": [route[i], route[i + 1]]})

    # Traffic: mean AADF (all motor vehicles) per count point over the years
    # downloaded; each route point takes the nearest count point along the road.
    flows = {}
    for f in sorted(TRAFFIC.glob("aadf-A9-*.json")):
        for d in json.loads(f.read_text())["data"]:
            cp = flows.setdefault(d["count_point_id"], {"e": d["easting"], "n": d["northing"], "v": {}})
            cp["v"][d["year"]] = d["all_motor_vehicles"]
    points = []
    for cp in flows.values():
        offset, along = project(route, cum, (cp["e"], cp["n"]))
        if offset <= TRAFFIC_MAX_OFFSET:
            points.append((along, round(sum(cp["v"].values()) / len(cp["v"]))))
    points.sort()
    aadf = [min(points, key=lambda q: abs(q[0] - d))[1] for d in cum]
    traffic_years = sorted({y for cp in flows.values() for y in cp["v"]})

    # Years covered by the collision data, as fractions of a year (the last,
    # provisional year runs only to its latest collision).
    years = sorted({c["year"] for c in out})
    import datetime
    parse = lambda d: datetime.datetime.strptime(d, "%d/%m/%Y")
    last = max((c["date"] for c in out if c["year"] == years[-1]), key=parse)
    last_day = parse(last).timetuple().tm_yday
    coverage = {y: 1.0 for y in years}
    coverage[years[-1]] = round(last_day / 365, 3)

    lonlat = lambda pts: [[round(x, 5) for x in to_wgs84.transform(*p)] for p in pts]
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "route.json").write_text(json.dumps({
        "lengthMetres": round(total),
        "coords": lonlat(route),
        "routeRef": route_ref,
        "referenceLengthMetres": round(ref_total),
        "reference": lonlat(reference),
        "aadf": aadf,
        "countPoints": [{"pos": round(a / total, 6), "aadf": v} for a, v in points],
        "trafficYears": traffic_years,
        "yearCoverage": coverage,
        "speedRuns": [{"limit": r["limit"], "coords": lonlat(r["pts"])} for r in runs],
    }))
    (OUT / "collisions.json").write_text(json.dumps(out))
    print(f"reference line: {len(reference)} points, {ref_total / 1000:.1f} km")
    print(f"route: {len(route)} points, {total / 1000:.1f} km")
    print(f"speed limit runs: {len(runs)}, mph: {sorted(set(r['limit'] for r in runs))}")
    print(f"traffic: {len(points)} count points on the route (of {len(flows)}), years {traffic_years}, "
          f"AADF {min(aadf)}–{max(aadf)}; {years[-1]} covered to {last} ({coverage[years[-1]]:.0%})")
    print(f"collisions: {len(out)} kept, skipped {skipped}")


if __name__ == "__main__":
    main()
