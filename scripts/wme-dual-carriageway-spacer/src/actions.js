/*
 * Gap planning and WME mutation execution.
 *
 * What it does: Computes the existing plan, validates editing permissions and
 * loaded entities, prepares final geometry, and dispatches an atomic edit.
 * Why it exists: Separation between planning and execution preserves WME action-history integrity.
 * What problem it solves: Rejects invalid states before add/mutation calls and keeps dependent
 * node/segment updates in one configured transaction.
 */

import { DEFAULTS, MAX_PLAUSIBLE_GAP_M, MAX_TARGET_M, MIN_TARGET_M, SCRIPT_NAME, state } from './config.js';
import {
  closestPointOnPolyline,
  makeProjector,
  measureChain,
  projectOntoPolyline,
  resamplePolyline,
  shiftedXY,
  tangentAt,
} from './geometry.js';
import { buildChains } from './segments.js';
import {
  canEditNode,
  connectedSegmentIds,
  editingFlag,
  findRoundaboutNodes,
  getSegment,
  getPermanentHazards,
  hasGeometryPermission,
  unsavedCount,
} from './sdk.js';

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

export function compassName(bearing) {
  return COMPASS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
}

// What it does: Builds the geometry plan and chose side labels and movement weights.
// Why it exists: The UI and mutation executor must use the exact same target and chain data.
// What problem it solves: Prevents stale or mismatched planning before an edit is attempted.
export function planShift(ids, target, widenOnly, mode = 'both', sideTarget = target, manualCenterlineLL = null) {
  const built = buildChains(ids);
  if (built.error) return built;
  const { chains, mergeNodes = new Set() } = built;
  if (!Number.isFinite(target) || target < MIN_TARGET_M || target > MAX_TARGET_M) {
    return { error: `Center gap must be between ${MIN_TARGET_M} and ${MAX_TARGET_M} metres.` };
  }
  if (chains.length === 4) {
    if (!Number.isFinite(sideTarget) || sideTarget < MIN_TARGET_M || sideTarget > MAX_TARGET_M) {
      return { error: `Side gap must be between ${MIN_TARGET_M} and ${MAX_TARGET_M} metres.` };
    }
  }

  let sumLon = 0;
  let sumLat = 0;
  let count = 0;
  for (const c of chains) {
    for (const ll of c.ll) {
      sumLon += ll[0];
      sumLat += ll[1];
      count++;
    }
  }
  const proj = makeProjector(sumLon / count, sumLat / count);
  let xy = chains.map((c) => c.ll.map(proj.toXY));

  // What it does: Orders four selected roads across their shared lateral axis and plans
  // independent offsets for the middle and two outer gaps.
  // Why it exists: Four parallel roads have three adjacent gaps rather than one opposing pair.
  // What problem it solves: Prevents applying a single two-carriageway target to every interval.
  if (chains.length === 4) {
    let cx = 0;
    let cy = 0;
    let pointCount = 0;
    for (const line of xy) {
      for (const point of line) {
        cx += point[0];
        cy += point[1];
        pointCount++;
      }
    }
    cx /= pointCount;
    cy /= pointCount;
    let xx = 0;
    let yy = 0;
    let xyCov = 0;
    for (const line of xy) {
      for (const point of line) {
        const dx = point[0] - cx;
        const dy = point[1] - cy;
        xx += dx * dx;
        yy += dy * dy;
        xyCov += dx * dy;
      }
    }
    const axisAngle = 0.5 * Math.atan2(2 * xyCov, xx - yy);
    const lateral = [-Math.sin(axisAngle), Math.cos(axisAngle)];
    const lateralPositions = xy.map((line) => {
      const mean = line.reduce((sum, point) => sum + point[0] * lateral[0] + point[1] * lateral[1], 0) / line.length;
      return mean;
    });
    const order = [0, 1, 2, 3].sort((a, b) => lateralPositions[a] - lateralPositions[b]);
    xy = order.map((idx) => xy[idx]);
    const orderedChains = order.map((idx) => chains[idx]);

    const intervals = [];
    for (let i = 0; i < 3; i++) {
      const a = measureChain(xy[i], xy[i + 1]);
      const b = measureChain(xy[i + 1], xy[i]);
      if (!a || !b) return { error: 'Could not determine the order or spacing of the four roads; make sure they are parallel and do not overlap.' };
      // What it does: Omits shared merge vertices and near-zero-distance taper vertices from gap statistics.
      // Why it exists: A zero-gap junction must not set the target based on non-parallel merge geometry.
      // What problem it solves: Prevents the actual parallel road section from being over-widened.
      const sharedNodes = [...orderedChains[i].nodeIdx.keys()].filter((nid) =>
        orderedChains[i + 1].nodeIdx.has(nid)
      );
      const sharedA = new Set(sharedNodes.map((nid) => orderedChains[i].nodeIdx.get(nid)));
      const sharedB = new Set(sharedNodes.map((nid) => orderedChains[i + 1].nodeIdx.get(nid)));
      const filterRows = (rows, line, otherLine, sharedIndices) =>
        rows.filter((row, index) => {
          if (sharedIndices.has(index)) return false;
          const nearest = closestPointOnPolyline(line[index], otherLine);
          return Math.hypot(line[index][0] - nearest[0], line[index][1] - nearest[1]) > 1;
        });
      let measuredRows = [
        ...filterRows(a, xy[i], xy[i + 1], sharedA),
        ...filterRows(b, xy[i + 1], xy[i], sharedB),
      ];
      if (!measuredRows.length) measuredRows = a.concat(b);
      const gaps = measuredRows.map((row) => row.gap);
      const sum = gaps.reduce((total, gap) => total + gap, 0);
      const min = Math.min(...gaps);
      const max = Math.max(...gaps);
      intervals.push({ min, max, avg: sum / gaps.length });
    }

    for (const gap of intervals) {
      if (gap.avg > MAX_PLAUSIBLE_GAP_M) {
        return { error: `Adjacent selected roads are ${gap.avg.toFixed(0)} m apart on average - that does not look like a set of parallel carriageways.` };
      }
    }

    let newLL;
    if (manualCenterlineLL && manualCenterlineLL.length >= 2) {
      const reference = resamplePolyline(manualCenterlineLL.map(proj.toXY), 256);
      // What it does: Projects manual-centerline points onto the end rays as well as line segments.
      // Why it exists: A hand-drawn reference may be shorter than the selected road chains.
      // What problem it solves: Prevents road vertices beyond the drawn endpoints collapsing onto
      // the same clamped endpoint during a manual-centerline spacing operation.
      newLL = xy.map((line, chainIndex) => line.map((point) => {
        const projected = projectOntoPolyline(point, reference, true);
        let normal = projected.normal.slice();
        if (normal[0] * lateral[0] + normal[1] * lateral[1] < 0) {
          normal = [-normal[0], -normal[1]];
        }
        const isLeft = chainIndex < 2;
        const innerDistance = target / 2;
        const targetDistance = chainIndex === 0 || chainIndex === 3
          ? innerDistance + sideTarget
          : innerDistance;
        let finalDistance = targetDistance;
        if (widenOnly) {
          const currentSigned = (point[0] - projected.point[0]) * normal[0]
            + (point[1] - projected.point[1]) * normal[1];
          finalDistance = Math.max(targetDistance, Math.abs(currentSigned));
        }
        const signedDistance = (isLeft ? -1 : 1) * finalDistance;
        return proj.toLL([
          projected.point[0] + normal[0] * signedDistance,
          projected.point[1] + normal[1] * signedDistance,
        ]);
      }));
    } else {
      // What it does: Derives cumulative offsets from the three measured adjacent gaps.
      // Why it exists: Automatic spacing uses each chain's own local tangent and avoids matching
      // unequal or staggered roads by resampled array index.
      // What problem it solves: Preserves road endpoints and prevents clamped-centerline collapse.
      const changes = intervals.map((gap, i) => {
        const desired = i === 1 ? target : sideTarget;
        const delta = desired - gap.avg;
        return widenOnly && delta < 0 ? 0 : delta;
      });
      const offsets = [0];
      for (const change of changes) offsets.push(offsets[offsets.length - 1] + change);
      const meanOffset = offsets.reduce((sum, offset) => sum + offset, 0) / offsets.length;
      for (let i = 0; i < offsets.length; i++) offsets[i] -= meanOffset;

      newLL = xy.map((line, chainIndex) => line.map((point, pointIndex) => {
        const tangent = tangentAt(line, pointIndex);
        let normal = [-tangent[1], tangent[0]];
        if (normal[0] * lateral[0] + normal[1] * lateral[1] < 0) {
          normal = [-normal[0], -normal[1]];
        }
        return proj.toLL([
          point[0] + normal[0] * offsets[chainIndex],
          point[1] + normal[1] * offsets[chainIndex],
        ]);
      }));
    }
    return {
      chains: orderedChains,
      proj,
      stats: {
        min: Math.min(...intervals.map((gap) => gap.min)),
        max: Math.max(...intervals.map((gap) => gap.max)),
        avg: intervals[1].avg,
      },
      intervals,
      newLL,
      sides: null,
      weights: null,
      mode: 'both',
      chainCount: 4,
      mergeNodes,
    };
  }

  const rows = [measureChain(xy[0], xy[1]), measureChain(xy[1], xy[0])];
  if (!rows[0] || !rows[1]) {
    return { error: 'Could not tell which side each carriageway is on (do the two lines overlap?).' };
  }

  const gaps = rows[0].concat(rows[1]).map((r) => r.gap);
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const g of gaps) {
    if (g < min) min = g;
    if (g > max) max = g;
    sum += g;
  }
  const stats = { min, max, avg: sum / gaps.length };

  if (stats.avg > MAX_PLAUSIBLE_GAP_M) {
    return {
      error: `The two selected lines are ${stats.avg.toFixed(0)} m apart on average - that does not look like a dual carriageway.`,
      stats,
    };
  }

  let ux = 0;
  let uy = 0;
  for (const p of xy[0]) {
    const q = closestPointOnPolyline(p, xy[1]);
    ux += p[0] - q[0];
    uy += p[1] - q[1];
  }
  const b0 = ((Math.atan2(ux, uy) * 180) / Math.PI + 360) % 360;
  const bearings = [b0, (b0 + 180) % 360];
  const highIdx = bearings[0] < 180 ? 0 : 1;
  const sides = {
    high: { idx: highIdx, label: compassName(bearings[highIdx]) },
    low: { idx: 1 - highIdx, label: compassName(bearings[1 - highIdx]) },
  };

  const chosen = mode === 'high' || mode === 'low' ? mode : 'both';
  const weights = chosen === 'both' ? [0.5, 0.5] : [0, 0];
  if (chosen !== 'both') weights[sides[chosen].idx] = 1;

  const newLL = xy.map((p, i) => (weights[i] === 0 ? null : shiftedXY(p, rows[i], target, widenOnly, weights[i]).map(proj.toLL)));
  return { chains, proj, stats, newLL, sides, weights, mode: chosen, chainCount: 2, mergeNodes };
}

function fail(message) {
  return { ok: false, message };
}

// What it does: projects the old and final geometry of an affected segment and translates
// permanent hazards by the corresponding road displacement.
// Why it exists: permanent hazards are separate WME entities tied to nearby segment geometry.
// What problem it solves: prevents code 859 by keeping every camera and school zone on its
// newly moved segment before the atomic edit is dispatched.
function closestPointOnSegment(point, coords) {
  let best = null;
  let bestD2 = Infinity;
  let bestDistance = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = coords[i][0];
    const ay = coords[i][1];
    const bx = coords[i + 1][0];
    const by = coords[i + 1][1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((point[0] - ax) * dx + (point[1] - ay) * dy) / len2)) : 0;
    const x = ax + t * dx;
    const y = ay + t * dy;
    const d2 = (point[0] - x) * (point[0] - x) + (point[1] - y) * (point[1] - y);
    if (d2 < bestD2) {
      bestD2 = d2;
      best = [x, y];
      bestDistance = i + t;
    }
  }
  return { point: best, distance: bestDistance, d2: bestD2 };
}

// What it does: finds a polyline position by cumulative longitudinal fraction and preserves the
// hazard's perpendicular/lateral offset from the road centerline.
// Why it exists: using only a nearest-point delta can return zero movement or snap the hazard
// to the wrong endpoint on curved and displaced carriageways.
// What problem it solves: makes the moved hazard follow the exact relative position on the new segment.
function fractionPointOnPolyline(point, coords) {
  let best = null;
  let bestD2 = Infinity;
  let bestPoint = null;
  let bestT = 0;
  let bestCumBefore = 0;
  let bestCum = 0;
  const lengths = [0];
  for (let i = 1; i < coords.length; i++) {
    lengths[i] = lengths[i - 1] + Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
  }
  for (let i = 0; i < coords.length - 1; i++) {
    const ax = coords[i][0];
    const ay = coords[i][1];
    const bx = coords[i + 1][0];
    const by = coords[i + 1][1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((point[0] - ax) * dx + (point[1] - ay) * dy) / len2)) : 0;
    const x = ax + t * dx;
    const y = ay + t * dy;
    const d2 = (point[0] - x) * (point[0] - x) + (point[1] - y) * (point[1] - y);
    if (d2 < bestD2) {
      bestD2 = d2;
      bestPoint = [x, y];
      bestT = t;
      bestCumBefore = lengths[i];
      bestCum = lengths[i] + t * Math.hypot(dx, dy);
      best = i;
    }
  }
  const total = lengths[lengths.length - 1];
  return {
    point: bestPoint,
    d2: bestD2,
    fraction: total > 0 ? bestCum / total : 0,
    segmentIndex: best,
    segmentT: bestT,
  };
}

function pointAtPolylineFraction(coords, fraction) {
  if (!coords.length) return null;
  if (coords.length === 1) return coords[0].slice();
  const lengths = [0];
  for (let i = 1; i < coords.length; i++) {
    lengths[i] = lengths[i - 1] + Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
  }
  const target = Math.max(0, Math.min(1, fraction)) * lengths[lengths.length - 1];
  for (let i = 1; i < coords.length; i++) {
    if (target <= lengths[i]) {
      const length = lengths[i] - lengths[i - 1];
      const t = length > 0 ? (target - lengths[i - 1]) / length : 0;
      return [
        coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t,
        coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t,
      ];
    }
  }
  return coords[coords.length - 1].slice();
}

function getHazardPoint(hazard) {
  const legacy = hazard._legacyObject;
  let geometry = hazard.geometry || hazard.attributes?.geometry;
  if (!geometry && legacy) {
    if (typeof legacy.getGeometry === 'function') {
      try {
        geometry = legacy.getGeometry();
      } catch (err) {}
    }
    if (!geometry && typeof legacy.getAttribute === 'function') {
      for (const name of ['geometry', 'location', 'lonlat', 'lonLat', 'coordinates']) {
        try {
          const value = legacy.getAttribute(name);
          if (value) {
            geometry = value;
            break;
          }
        } catch (err) {}
      }
    }
  }
  if (typeof geometry?.getCoordinates === 'function') {
    const coordinates = geometry.getCoordinates();
    if (Array.isArray(coordinates) && typeof coordinates[0] === 'number') return coordinates.slice();
    if (Array.isArray(coordinates?.[0]) && typeof coordinates[0][0] === 'number') return coordinates[0].slice();
  }
  if (typeof geometry?.getX === 'function' && typeof geometry?.getY === 'function') {
    return [geometry.getX(), geometry.getY()];
  }
  if (geometry?.type === 'Point') return geometry.coordinates?.slice();
  if (geometry?.type === 'LineString') return geometry.coordinates?.[0]?.slice();
  if (geometry?.type === 'Polygon') return geometry.coordinates?.[0]?.[0]?.slice();
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates?.[0]?.[0]?.[0]?.slice();
  if (geometry?.toArray) return geometry.toArray();
  if (Array.isArray(geometry) && typeof geometry[0] === 'number') return geometry.slice();
  if (Array.isArray(hazard.coordinates)) return hazard.coordinates.slice();
  if (Array.isArray(hazard.location)) return hazard.location.slice();
  if (hazard.lon != null && hazard.lat != null) return [hazard.lon, hazard.lat];
  if (hazard.longitude != null && hazard.latitude != null) return [hazard.longitude, hazard.latitude];
  return null;
}

function translateGeometry(geometry, delta) {
  if (!geometry) return null;
  const translate = (coords) => {
    if (typeof coords[0] === 'number') return [coords[0] + delta[0], coords[1] + delta[1]];
    return coords.map(translate);
  };
  return { ...geometry, coordinates: translate(geometry.coordinates) };
}

// What it does: converts OpenLayers/WME geometry objects into GeoJSON used by SDK hazard updates.
// Why it exists: legacy permanent hazard models do not store geometry as a plain GeoJSON object.
// What problem it solves: every hazard subtype can be translated and dispatched without shape loss.
function toGeoJsonGeometry(geometry) {
  if (!geometry) return null;
  if (geometry.type && Array.isArray(geometry.coordinates)) return geometry;
  if (typeof geometry.getCoordinates === 'function') {
    const coordinates = geometry.getCoordinates();
    if (typeof geometry.getType === 'function') {
      const type = geometry.getType();
      const types = { Point: 'Point', LineString: 'LineString', Polygon: 'Polygon', MultiPolygon: 'MultiPolygon', MultiLineString: 'MultiLineString' };
      if (types[type]) return { type: types[type], coordinates };
    }
  }
  if (typeof geometry.getX === 'function' && typeof geometry.getY === 'function') {
    return { type: 'Point', coordinates: [geometry.getX(), geometry.getY()] };
  }
  if (geometry.toArray) return { type: 'Point', coordinates: geometry.toArray() };
  return null;
}

// What it does: moves a permanent hazard through every supported SDK or legacy WME interface.
// Why it exists: WME SDK builds expose different permanent-hazard mutation methods by subtype.
// What problem it solves: supports all permanent hazard types without blocking on one missing method.
function movePermanentHazard(move, hazardApi) {
  if (typeof hazardApi?.updatePermanentHazard === 'function') {
    return hazardApi.updatePermanentHazard({ hazardId: move.id, geometry: move.geometry });
  }
  if (typeof hazardApi?.updateHazard === 'function') {
    return hazardApi.updateHazard({ hazardId: move.id, geometry: move.geometry });
  }
  if (move.isSchoolZone && typeof hazardApi?.updateSchoolZone === 'function') {
    return hazardApi.updateSchoolZone({ schoolZoneId: move.id, geometry: move.geometry });
  }
  if (!move.isSchoolZone && typeof hazardApi?.updateCamera === 'function') {
    return hazardApi.updateCamera({ cameraId: move.id, geometry: move.geometry });
  }

  const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const Waze = page?.Waze || (typeof window !== 'undefined' ? window.Waze : undefined);
  const legacy = move.hazard._legacyObject;
  if (legacy) {
    const requireWaze = typeof page.require === 'function'
      ? page.require
      : typeof page.W?.require === 'function'
        ? page.W.require
        : null;
    if (requireWaze) {
      try {
        const UpdateObject = requireWaze.call(page, 'Waze/Action/UpdateObject');
        if (typeof UpdateObject === 'function') {
          const action = new UpdateObject(legacy, {
            geoJSONGeometry: move.geometry,
          });
          page.W.model.actionManager.add(action);
          return;
        }
      } catch (err) {
        log('generic permanent hazard UpdateObject failed', err);
      }
    }
    const actionNamespaces = [Waze?.Action, page?.W?.Action, page?.Waze?.Action].filter(Boolean);
    for (const namespace of actionNamespaces) {
      const names = Object.keys(namespace).filter((name) =>
        /(?:Update|Set).*(?:Feature|Object|Hazard|Geometry)/i.test(name)
      );
      names.unshift('UpdateFeatureGeometry', 'UpdateObjectGeometry', 'UpdateObject', 'UpdatePermanentHazard');
      for (const name of [...new Set(names)]) {
        const C = namespace[name];
        if (typeof C !== 'function') continue;
        const signatures = [
          () => new C(legacy, move.geometry),
          () => new C(legacy, { geometry: move.geometry }),
          () => new C(move.id, move.geometry),
        ];
        for (const createAction of signatures) {
          try {
            const action = createAction();
            page.W.model.actionManager.add(action);
            return;
          } catch (err) {
            log(`legacy permanent hazard action ${name} failed`, err);
          }
        }
      }
    }
  }

  if (legacy) {
    if (typeof legacy.setAttribute === 'function') {
      legacy.setAttribute('geometry', move.geometry);
      return;
    }
    legacy.geometry = move.geometry;
    return;
  }
  throw new Error(`Permanent hazard ${move.id} has no SDK or legacy mutation interface.`);
}

// What it does: Performs all precondition checks, prepares node/segment/crossover geometry,
// and dispatches one doActions transaction (or direct SDK mutations when unavailable).
// Why it exists: WME action-history replay requires every dependent mutation to be valid
// and can best be preserved by a final all-or-nothing preparation step.
// What problem it solves: Prevents create/fix/delete patterns, split partial edits, and
// invalid or loaded-out-of-sync segment mutations.
export function runShift(ids, target, widenOnly, keepRoundabout = true, mode = 'both', sideTarget = target, manualCenterlineLL = null) {
  if (!Number.isFinite(target) || target < MIN_TARGET_M || target > MAX_TARGET_M) {
    return fail(`Target gap must be between ${MIN_TARGET_M} and ${MAX_TARGET_M} metres.`);
  }
  if (editingFlag('isEditingAllowed') === false) return fail('Editing is not allowed right now (login, area or save mode).');
  if (editingFlag('isPracticeModeOn') === true) return fail('Not available in practice mode.');
  if (editingFlag('isSnapshotModeOn') === true) return fail('Not available in snapshot mode.');

  const plan = planShift(ids, target, widenOnly, mode, sideTarget, manualCenterlineLL);
  if (plan.error) return fail(plan.error);
  if (plan.chainCount === 4 && (!Number.isFinite(sideTarget) || sideTarget < MIN_TARGET_M || sideTarget > MAX_TARGET_M)) {
    return fail(`Side gap must be between ${MIN_TARGET_M} and ${MAX_TARGET_M} metres.`);
  }

  const selected = new Set(ids);
  const fixedNodes = new Set();
  if (keepRoundabout) {
    const rb = findRoundaboutNodes(plan.chains.filter((c, ci) => plan.newLL[ci]), selected);
    if (rb.missing !== null) {
      return fail(`Connected segment ${rb.missing} is not loaded yet - pan or zoom slightly and try again.`);
    }
    for (const nid of rb.fixed) fixedNodes.add(nid);
  }

  // What it does: Resolves one coordinate per node shared by multiple planned chains.
  // Why it exists: Independently offset chains can otherwise propose conflicting coordinates for one WME node.
  // What problem it solves: Keeps shared junctions and segment endpoints coincident and prevents lane kinks.
  const nodeRefs = new Map();
  plan.chains.forEach((chain, ci) => {
    chain.nodeIdx.forEach((idx, nid) => {
      if (!nodeRefs.has(nid)) nodeRefs.set(nid, []);
      nodeRefs.get(nid).push({ ci, idx });
    });
  });
  const nodeNew = new Map();
  const resolvedNodes = new Map();
  for (const [nid, refs] of nodeRefs) {
    const original = plan.chains[refs[0].ci].ll[refs[0].idx].slice();
    const untouched = refs.some(({ ci }) => !plan.newLL[ci]);
    let coordinates = original;
    if (!fixedNodes.has(nid) && !untouched) {
      let preferredInner = null;
      if (plan.chainCount === 4) {
        const sharedIndexes = new Set(refs.map(({ ci }) => ci));
        if (sharedIndexes.has(0) && sharedIndexes.has(1)) preferredInner = 1;
        else if (sharedIndexes.has(3) && sharedIndexes.has(2)) preferredInner = 2;
      }
      const candidates = preferredInner === null
        ? refs.map(({ ci, idx }) => plan.newLL[ci][idx])
        : refs.filter(({ ci }) => ci === preferredInner).map(({ ci, idx }) => plan.newLL[ci][idx]);
      coordinates = candidates.reduce(
        (sum, point) => [sum[0] + point[0] / candidates.length, sum[1] + point[1] / candidates.length],
        [0, 0]
      );
      nodeNew.set(nid, coordinates);
    }
    resolvedNodes.set(nid, coordinates);
  }

  const affected = new Map();
  for (const nid of nodeNew.keys()) {
    for (const sid of connectedSegmentIds(nid)) {
      if (selected.has(sid) || affected.has(sid)) continue;
      const seg = getSegment(sid);
      if (!seg) return fail(`Connected segment ${sid} is not loaded yet - pan or zoom slightly and try again.`);
      affected.set(sid, seg);
    }
  }

  const denied = [];
  for (const sid of [...selected, ...affected.keys()]) {
    if (!hasGeometryPermission(sid)) denied.push(sid);
  }
  if (denied.length) {
    return fail(
      `You cannot edit ${denied.length} of the involved segments (locked or outside your area), so nothing was changed. IDs: ${denied
        .slice(0, 8)
        .join(', ')}`
    );
  }
  for (const nid of nodeNew.keys()) {
    if (!canEditNode(nid)) return fail(`Node ${nid} cannot be edited, so nothing was changed.`);
  }

  const geoms = new Map();
  plan.chains.forEach((chain, ci) => {
    if (!plan.newLL[ci]) return;
    for (const entry of chain.order) {
      const coords = plan.newLL[ci].slice(entry.start, entry.end + 1).map((c) => [c[0], c[1]]);
      if (resolvedNodes.has(entry.fromNode)) coords[0] = resolvedNodes.get(entry.fromNode).slice();
      if (resolvedNodes.has(entry.toNode)) coords[coords.length - 1] = resolvedNodes.get(entry.toNode).slice();
      if (entry.reversed) coords.reverse();
      geoms.set(entry.id, coords);
    }
  });

  for (const [sid, seg] of affected) {
    const orig = seg.geometry.coordinates.map((c) => [c[0], c[1]]);
    const coords = orig.map((c) => c.slice());
    const last = coords.length - 1;
    const fromNew = nodeNew.get(seg.fromNodeId);
    const toNew = nodeNew.get(seg.toNodeId);

    // What it does: Tapers every connected-segment displacement from a moved node toward a fixed endpoint.
    // Why it exists: A merged or crossing road may share only one chain node, so moving only that
    // endpoint creates a sharp bend and leaves the rest of the road following no valid local direction.
    // What problem it solves: Prevents an unselected road from rotating or skewing at the southeast
    // merge endpoint while keeping its fixed node and longitudinal route stable.
    if (fromNew || toNew) {
      const xy = orig.map(plan.proj.toXY);
      // What it does: Removes longitudinal node drift before tapering unselected segment shape points.
      // Why it exists: merge-node movement may contain a tangent component that is not desired along
      // the entire connected road.
      // What problem it solves: Only lateral displacement is blended into the original polyline,
      // while endpoints still receive the exact resolved WME node coordinate.
      const tangentF = tangentAt(xy, 0);
      const normalF = [-tangentF[1], tangentF[0]];
      const tangentT = tangentAt(xy, last);
      const normalT = [-tangentT[1], tangentT[0]];
      const dFxy = fromNew
        ? [plan.proj.toXY(fromNew)[0] - xy[0][0], plan.proj.toXY(fromNew)[1] - xy[0][1]]
        : [0, 0];
      const dTxy = toNew
        ? [plan.proj.toXY(toNew)[0] - xy[last][0], plan.proj.toXY(toNew)[1] - xy[last][1]]
        : [0, 0];
      const fromLateral = (dFxy[0] * normalF[0] + dFxy[1] * normalF[1]);
      const toLateral = (dTxy[0] * normalT[0] + dTxy[1] * normalT[1]);
      const lateralDFxy = [normalF[0] * fromLateral, normalF[1] * fromLateral];
      const lateralDTxy = [normalT[0] * toLateral, normalT[1] * toLateral];
      const cum = [0];
      for (let i = 1; i <= last; i++) {
        cum[i] = cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
      }
      const total = cum[last] > 0 ? cum[last] : 1;
      for (let i = 1; i < last; i++) {
        const f = cum[i] / total;
        const movedXY = [
          xy[i][0] + lateralDFxy[0] * (1 - f) + lateralDTxy[0] * f,
          xy[i][1] + lateralDFxy[1] * (1 - f) + lateralDTxy[1] * f,
        ];
        coords[i] = plan.proj.toLL(movedXY);
      }
      if (fromNew) coords[0] = fromNew.slice();
      if (toNew) coords[last] = toNew.slice();
    } else if (fromNew) {
      coords[0] = fromNew.slice();
    } else if (toNew) {
      coords[last] = toNew.slice();
    }
    geoms.set(sid, coords);
  }

  // What it does: translates permanent hazards that were attached to segments changed by this edit.
  // Why it exists: WME save validation rejects a permanent hazard whose location is no longer
  // close enough to the segment it belongs to (error 859).
  // What problem it solves: moves cameras and school zones in the same doActions transaction,
  // avoiding the need for a second manual hazard edit and keeping the undo atomic.
  const hazardMoves = [];
  const hazardApi = state.sdk?.DataModel?.PermanentHazards;
  for (const hazard of getPermanentHazards()) {
    const oldPoint = getHazardPoint(hazard);
    if (!oldPoint) continue;
    const oldXY = plan.proj.toXY(oldPoint);
    let nearest = null;
    for (const [sid, finalCoords] of geoms) {
      const originalSegment = getSegment(sid);
      if (!originalSegment?.geometry?.coordinates) continue;
      const oldCoords = originalSegment.geometry.coordinates.map((c) => [c[0], c[1]]);
      const oldXYCoords = oldCoords.map(plan.proj.toXY);
      const oldProjection = fractionPointOnPolyline(oldXY, oldXYCoords);
      if (!nearest || oldProjection.d2 < nearest.oldProjection.d2) {
        nearest = { sid, oldCoords, finalCoords, oldProjection };
      }
    }
    if (!nearest) continue;
    const distanceM = Math.sqrt(nearest.oldProjection.d2);
    if (distanceM > 75) continue;

    const finalXY = nearest.finalCoords.map(plan.proj.toXY);
    const finalOnRoad = pointAtPolylineFraction(finalXY, nearest.oldProjection.fraction);
    const lateralOffset = [
      oldXY[0] - nearest.oldProjection.point[0],
      oldXY[1] - nearest.oldProjection.point[1],
    ];
    const movedXY = [
      finalOnRoad[0] + lateralOffset[0],
      finalOnRoad[1] + lateralOffset[1],
    ];
    const delta = [
      movedXY[0] - oldXY[0],
      movedXY[1] - oldXY[1],
    ];
    if (Math.hypot(delta[0], delta[1]) < 0.01) continue;

    let legacyGeometry = hazard.geometry || hazard.attributes?.geometry || hazard._legacyObject?.geometry;
    if (!legacyGeometry && typeof hazard._legacyObject?.getGeometry === 'function') {
      try {
        legacyGeometry = hazard._legacyObject.getGeometry();
      } catch (err) {}
    }
    const oldGeometry = toGeoJsonGeometry(legacyGeometry);
    const oldAnchor = plan.proj.toLL(oldXY);
    const movedAnchor = plan.proj.toLL([oldXY[0] + delta[0], oldXY[1] + delta[1]]);
    const deltaLL = [movedAnchor[0] - oldAnchor[0], movedAnchor[1] - oldAnchor[1]];
    const translated = oldGeometry
      ? translateGeometry(oldGeometry, deltaLL)
      : { type: 'Point', coordinates: movedAnchor };

    const rawType = String(hazard.hazardType || hazard.type || hazard.attributes?.type || '').toLowerCase();
    const isSchoolZone = rawType.includes('school') || oldGeometry?.type === 'Polygon' || oldGeometry?.type === 'MultiPolygon';
    const id = hazard.id ?? hazard.hazardId ?? hazard.cameraId ?? hazard.schoolZoneId;
    if (id == null) continue;
    hazardMoves.push({ hazard, id, geometry: translated, isSchoolZone });
  }

  const description = plan.chainCount === 4
    ? `Set four-road gaps to ${target} m center and ${sideTarget} m sides`
    : `Set carriageway gap to ${target} m`;
  const run =
    typeof state.sdk.Editing.doActions === 'function'
      ? (fn) => state.sdk.Editing.doActions(fn, description)
      : (fn) => fn();

  const before = unsavedCount();
  try {
    run(() => {
      for (const [nodeId, coordinates] of nodeNew) {
        state.sdk.DataModel.Nodes.moveNode({ id: nodeId, geometry: { type: 'Point', coordinates } });
      }
      for (const [segmentId, coordinates] of geoms) {
        state.sdk.DataModel.Segments.updateSegment({
          segmentId,
          geometry: { type: 'LineString', coordinates },
        });
      }
      // What it does: moves attached permanent hazards after all road geometry has changed.
      // Why it exists: hazard locations are validated against segment geometry during save.
      // What problem it solves: prevents HTTP 406 code 859 without manual hazard repositioning.
      for (const move of hazardMoves) {
        movePermanentHazard(move, hazardApi);
      }
    });
  } catch (err) {
    console.error(`${SCRIPT_NAME}: edit failed`, err);
    return fail(`The edit failed part-way (${err?.message ?? err}). Please check Undo before continuing.`);
  }

  const after = unsavedCount();
  if (before !== null && after !== null && after === before) {
    return fail('WME did not register any change, so nothing was moved. Try again once the map settles.');
  }

  const s = plan.stats;
  const completionMessage = plan.chainCount === 4
    ? `Done: center gap ${plan.intervals[1].avg.toFixed(1)} m → ${widenOnly ? 'at least ' : ''}${target} m; side gaps ${plan.intervals[0].avg.toFixed(1)} / ${plan.intervals[2].avg.toFixed(1)} m → ${widenOnly ? 'at least ' : ''}${sideTarget} m. `
    : `Done: gap was ${s.min.toFixed(1)}–${s.max.toFixed(1)} m (avg ${s.avg.toFixed(1)}) → ${widenOnly ? 'at least ' : ''}${target} m. `;
  return {
    ok: true,
    message:
      completionMessage +
      `${nodeNew.size} nodes moved, ${ids.length} segments reshaped, ${affected.size} connected road(s) adjusted.` +
      (fixedNodes.size
        ? ` ${fixedNodes.size} roundabout connection node(s) left in place - adjust them by hand.`
        : '') +
      (plan.mode !== 'both'
        ? ` Only the road on the ${plan.sides[plan.mode].label} side was moved; the other road was left untouched.`
        : ''),
  };
}
