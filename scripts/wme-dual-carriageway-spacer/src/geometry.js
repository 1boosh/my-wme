/*
 * Local-coordinate and lateral-gap geometry.
 *
 * What it does: Projects WGS84 coordinates to metres, calculates tangents and
 * nearest polyline points, and derives the exact per-node lateral shift.
 * Why it exists: The script's spacing and crossover interpolation depend on
 * consistent local geometry rather than raw lon/lat offsets.
 * What problem it solves: Preserves road direction and curve behavior without
 * changing the existing planar approximation or offset math.
 */

import { EARTH_RADIUS_M, LINE_BLEND_M, LINE_REACH_M } from './config.js';

export function makeProjector(lon0, lat0) {
  const rad = Math.PI / 180;
  const kx = EARTH_RADIUS_M * rad * Math.cos(lat0 * rad);
  const ky = EARTH_RADIUS_M * rad;
  return {
    toXY: (c) => [(c[0] - lon0) * kx, (c[1] - lat0) * ky],
    toLL: (p) => [lon0 + p[0] / kx, lat0 + p[1] / ky],
  };
}

export function tangentAt(poly, i) {
  const n = poly.length;
  for (let k = 1; k < n; k++) {
    const a = poly[Math.max(0, i - k)];
    const b = poly[Math.min(n - 1, i + k)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len > 1e-6) return [dx / len, dy / len];
  }
  return [1, 0];
}

export function closestPointOnPolyline(p, poly) {
  let best = poly[0];
  let bestD2 = Infinity;
  for (let i = 0; i < poly.length - 1; i++) {
    const a = poly[i];
    const b = poly[i + 1];
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const l2 = abx * abx + aby * aby;
    let t = l2 > 0 ? ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = a[0] + t * abx;
    const qy = a[1] + t * aby;
    const d2 = (p[0] - qx) * (p[0] - qx) + (p[1] - qy) * (p[1] - qy);
    if (d2 < bestD2) {
      bestD2 = d2;
      best = [qx, qy];
    }
  }
  return best;
}

// What it does: Finds the nearest point and perpendicular normal on a reference polyline.
// Why it exists: Manual centerlines need stable projections, including optional endpoint-ray extension.
// What problem it solves: Prevents road vertices beyond a hand-drawn reference from collapsing to
// its clamped endpoint while keeping ordinary projections clamped by default.
export function projectOntoPolyline(point, poly, extrapolateEnds = false) {
  if (!Array.isArray(poly) || poly.length === 0) return null;
  if (poly.length === 1) return { point: poly[0].slice(), normal: [1, 0], segmentIndex: 0, segmentT: 0, d2: (point[0] - poly[0][0]) ** 2 + (point[1] - poly[0][1]) ** 2 };
  let bestD2 = Infinity;
  let bestPoint = null;
  let bestNormal = null;
  let bestSegmentIndex = 0;
  let bestSegmentT = 0;
  for (let i = 0; i < poly.length - 1; i++) {
    const ax = poly[i][0];
    const ay = poly[i][1];
    const bx = poly[i + 1][0];
    const by = poly[i + 1][1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((point[0] - ax) * dx + (point[1] - ay) * dy) / len2 : 0;
    if (extrapolateEnds) {
      const firstSegment = i === 0;
      const lastSegment = i === poly.length - 2;
      if (!((firstSegment && t < 0) || (lastSegment && t > 1))) {
        t = Math.max(0, Math.min(1, t));
      }
    } else {
      t = Math.max(0, Math.min(1, t));
    }
    const qx = ax + dx * t;
    const qy = ay + dy * t;
    const d2 = (point[0] - qx) ** 2 + (point[1] - qy) ** 2;
    if (d2 < bestD2) {
      const length = Math.sqrt(len2);
      bestD2 = d2;
      bestPoint = [qx, qy];
      bestNormal = length > 0 ? [-dy / length, dx / length] : [1, 0];
      bestSegmentIndex = i;
      bestSegmentT = t;
    }
  }
  return {
    point: bestPoint,
    normal: bestNormal,
    segmentIndex: bestSegmentIndex,
    segmentT: bestSegmentT,
    d2: bestD2,
  };
}

function makeLineReference(line) {
  const points = line.filter((p, i) => i === 0 || Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) > 0.1);
  if (points.length < 2) return null;
  const stations = [0];
  for (let i = 1; i < points.length; i++) {
    stations[i] = stations[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return { points, stations, length: stations[stations.length - 1] };
}

// Where a point sits relative to the drawn line: distance along it (s, may fall
// before 0 or past the end) and signed distance to its side.
function locateOnLine(point, ref) {
  const hit = projectOntoPolyline(point, ref.points, true);
  const i = hit.segmentIndex;
  const s = ref.stations[i] + hit.segmentT * (ref.stations[i + 1] - ref.stations[i]);
  const signed = (point[0] - hit.point[0]) * hit.normal[0] + (point[1] - hit.point[1]) * hit.normal[1];
  return { s, signed, foot: hit.point, normal: hit.normal };
}

// 1 inside the drawn stretch, fading to 0 LINE_BLEND_M past either end.
function lineWeight(hit, ref, reach) {
  if (Math.abs(hit.signed) > reach) return 0;
  const overshoot = Math.max(0, -hit.s, hit.s - ref.length);
  if (overshoot >= LINE_BLEND_M) return 0;
  const t = 1 - overshoot / LINE_BLEND_M;
  return t * t * (3 - 2 * t);
}

// Adds geometry points where the roads need them to follow the drawn line:
// at its vertices and along the fade zones at both ends.
function densifyChain(chain, ref, proj, reach) {
  const stations = [...ref.stations];
  for (const f of [1 / 3, 2 / 3, 1]) stations.push(-LINE_BLEND_M * f, ref.length + LINE_BLEND_M * f);
  const xy = chain.ll.map(proj.toXY);
  const hits = xy.map((p) => locateOnLine(p, ref));
  const ll = [chain.ll[0]];
  const added = [false];
  const newIndex = [0];
  for (let i = 1; i < xy.length; i++) {
    const a = xy[i - 1];
    const b = xy[i];
    const sa = hits[i - 1].s;
    const sb = hits[i].s;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const near = Math.min(Math.abs(hits[i - 1].signed), Math.abs(hits[i].signed)) <= reach;
    if (near && length > 3 && Math.abs(sb - sa) > 1e-6) {
      const cuts = stations.map((s) => (s - sa) / (sb - sa))
        .filter((t) => t * length > 1.5 && (1 - t) * length > 1.5)
        .sort((x, y) => x - y);
      let previous = 0;
      for (const t of cuts) {
        if ((t - previous) * length <= 1.5) continue;
        previous = t;
        ll.push(proj.toLL([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
        added.push(true);
      }
    }
    newIndex[i] = ll.length;
    ll.push(chain.ll[i]);
    added.push(false);
  }
  return {
    order: chain.order.map((entry) => ({ ...entry, start: newIndex[entry.start], end: newIndex[entry.end] })),
    ll,
    nodeIdx: new Map([...chain.nodeIdx].map(([nid, index]) => [nid, newIndex[index]])),
    added,
  };
}

// Removes the added points that ended up on a straight run anyway.
function pruneAddedPoints(chain, newLL, proj) {
  const xy = newLL.map(proj.toXY);
  const keep = [0];
  for (let i = 1; i < xy.length - 1; i++) {
    if (chain.added[i]) {
      const a = xy[keep[keep.length - 1]];
      const b = xy[i + 1];
      const q = closestPointOnPolyline(xy[i], [a, b]);
      if (Math.hypot(xy[i][0] - q[0], xy[i][1] - q[1]) < 0.3) continue;
    }
    keep.push(i);
  }
  keep.push(xy.length - 1);
  const newIndex = new Map(keep.map((old, index) => [old, index]));
  return {
    chain: {
      order: chain.order.map((entry) => ({ ...entry, start: newIndex.get(entry.start), end: newIndex.get(entry.end) })),
      ll: keep.map((i) => chain.ll[i]),
      nodeIdx: new Map([...chain.nodeIdx].map(([nid, index]) => [nid, newIndex.get(index)])),
    },
    newLL: keep.map((i) => newLL[i]),
  };
}

// Pulls the roads in a plan onto the drawn centerline. The parts of the roads
// the line does not reach keep the automatic (midpoint) result.
export function alignToDrawnLine(plan, lineLL, target, sideTarget, widenOnly) {
  const { proj } = plan;
  const ref = makeLineReference(lineLL.map(proj.toXY));
  if (!ref) return null;
  const offsets = plan.chainCount === 4
    ? [target / 2 + sideTarget, target / 2, target / 2, target / 2 + sideTarget]
    : [target / 2, target / 2];
  const reach = Math.max(...offsets) + LINE_REACH_M;
  const dense = plan.chains.map((chain) => densifyChain(chain, ref, proj, reach));
  const hits = dense.map((chain) => chain.ll.map((ll) => locateOnLine(proj.toXY(ll), ref)));
  const covered = hits.map((list) => list.filter((h) => h.s >= 0 && h.s <= ref.length && Math.abs(h.signed) <= reach));
  if (covered.some((list) => !list.length)) return null;
  const meanSide = covered.map((list) => list.reduce((sum, h) => sum + h.signed, 0) / list.length);
  // Chains are ordered across the road set, so the first and last tell which way the line was drawn.
  const forward = meanSide[meanSide.length - 1] >= meanSide[0] ? 1 : -1;
  const sides = plan.chainCount === 4 ? [-forward, -forward, forward, forward] : [-forward, forward];
  const auto = plan.automatic(dense.map((chain) => chain.ll.map(proj.toXY)));
  const moved = dense.map((chain, ci) => chain.ll.map((ll, i) => {
    const hit = hits[ci][i];
    const weight = lineWeight(hit, ref, reach);
    if (weight === 0) return auto[ci][i];
    const side = sides[ci];
    let distance = offsets[ci];
    if (widenOnly) distance = Math.max(distance, side * hit.signed);
    const onLine = [hit.foot[0] + hit.normal[0] * side * distance, hit.foot[1] + hit.normal[1] * side * distance];
    const base = proj.toXY(auto[ci][i]);
    return proj.toLL([base[0] + (onLine[0] - base[0]) * weight, base[1] + (onLine[1] - base[1]) * weight]);
  }));
  const pruned = dense.map((chain, ci) => pruneAddedPoints(chain, moved[ci], proj));
  return { ...plan, chains: pruned.map((p) => p.chain), newLL: pruned.map((p) => p.newLL), usedLine: true };
}

// What it does: Measures each local-road vertex's positive lateral gap to the opposite chain.
// Why it exists: Perpendicular gap is the spacing target on straight and curved road sections.
// What problem it solves: Keeps sign normalization consistent for both carriageway directions.
export function measureChain(xy, otherXY) {
  const rows = xy.map((p, i) => {
    const t = tangentAt(xy, i);
    const n = [-t[1], t[0]];
    const q = closestPointOnPolyline(p, otherXY);
    return { n, s: (p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1] };
  });
  let sum = 0;
  for (const r of rows) sum += r.s;
  if (Math.abs(sum) < 0.01) return null;
  const sign = sum > 0 ? 1 : -1;
  return rows.map((r) => ({ n: r.n, sign, gap: sign * r.s }));
}

// What it does: Applies the existing target-gap delta with a carriageway weight and widen-only guard.
// Why it exists: Both-road and one-road modes share the same offset geometry.
// What problem it solves: Prevents behavior drift in the original split/weighted shift math.
export function shiftedXY(xy, rows, target, widenOnly, weight) {
  return xy.map((p, i) => {
    let delta = (target - rows[i].gap) * weight;
    if (widenOnly && delta < 0) delta = 0;
    const k = delta * rows[i].sign;
    return [p[0] + rows[i].n[0] * k, p[1] + rows[i].n[1] * k];
  });
}
