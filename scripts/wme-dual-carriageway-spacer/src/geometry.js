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

import { EARTH_RADIUS_M } from './config.js';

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

// What it does: Resamples a polyline by cumulative distance for stable point matching.
// Why it exists: Four carriageways commonly have different vertex counts and segment lengths.
// What problem it solves: Prevents midpoint centerlines and curved-road offsets from depending
// on unequal WME vertex spacing.
export function resamplePolyline(poly, count = 256) {
  if (!Array.isArray(poly) || poly.length === 0) return [];
  if (poly.length === 1) return poly.map((point) => point.slice());
  const lengths = [0];
  for (let i = 1; i < poly.length; i++) {
    lengths[i] = lengths[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]);
  }
  const total = lengths[lengths.length - 1];
  if (!(total > 0)) return poly.map((point) => point.slice());
  const result = [];
  const samples = Math.max(2, count);
  for (let i = 0; i < samples; i++) {
    const target = (total * i) / (samples - 1);
    let segment = 1;
    while (segment < lengths.length && target > lengths[segment]) segment++;
    segment = Math.min(segment, poly.length - 1);
    const segmentLength = lengths[segment] - lengths[segment - 1];
    const t = segmentLength > 0 ? (target - lengths[segment - 1]) / segmentLength : 0;
    result.push([
      poly[segment - 1][0] + (poly[segment][0] - poly[segment - 1][0]) * t,
      poly[segment - 1][1] + (poly[segment][1] - poly[segment - 1][1]) * t,
    ]);
  }
  return result;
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
