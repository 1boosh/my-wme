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
