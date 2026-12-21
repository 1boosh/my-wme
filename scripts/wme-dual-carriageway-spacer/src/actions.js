/*
 * Gap planning and WME mutation execution.
 *
 * What it does: Computes the existing plan, validates editing permissions and
 * loaded entities, prepares final geometry, and dispatches an atomic edit.
 * Why it exists: Separation between planning and execution preserves WME action-history integrity.
 * What problem it solves: Rejects invalid states before add/mutation calls and keeps dependent
 * node/segment updates in one configured transaction.
 */

import {
  DEFAULTS,
  LINE_BLEND_M,
  MAX_PLAUSIBLE_GAP_M,
  MAX_TARGET_M,
  MIN_TARGET_M,
  SCRIPT_NAME,
  state,
} from './config.js';
import {
  alignToDrawnLine,
  closestPointOnPolyline,
  makeProjector,
  measureChain,
  shiftedXY,
  tangentAt,
} from './geometry.js';
import { buildChains } from './segments.js';
import {
  canEditNode,
  connectedSegmentIds,
  describeRoadNetwork,
  editingFlag,
  findRoundaboutNodes,
  getSegment,
  getPermanentHazards,
  hasGeometryPermission,
  unsavedCount,
} from './sdk.js';
import { recordLog } from './diagnostics.js';

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
let operationSequence = 0;
let activeOperationId = null;

function traceOperation(event, details = {}, level = 'info') {
  recordLog(event, { operationId: activeOperationId, ...details }, level);
}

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

    const changes = intervals.map((gap, i) => {
      const desired = i === 1 ? target : sideTarget;
      const delta = desired - gap.avg;
      return widenOnly && delta < 0 ? 0 : delta;
    });
    const offsets = [0];
    for (const change of changes) offsets.push(offsets[offsets.length - 1] + change);
    const meanOffset = offsets.reduce((sum, offset) => sum + offset, 0) / offsets.length;
    for (let i = 0; i < offsets.length; i++) offsets[i] -= meanOffset;
    const automatic = (lines) => lines.map((line, chainIndex) => line.map((point, pointIndex) => {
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
    const plan4 = {
      chains: orderedChains,
      proj,
      automatic,
      stats: {
        min: Math.min(...intervals.map((gap) => gap.min)),
        max: Math.max(...intervals.map((gap) => gap.max)),
        avg: intervals[1].avg,
      },
      intervals,
      sides: null,
      weights: null,
      mode: 'both',
      chainCount: 4,
      mergeNodes,
    };
    const aligned = manualCenterlineLL?.length >= 2
      ? alignToDrawnLine(plan4, manualCenterlineLL, target, sideTarget, widenOnly)
      : null;
    return aligned || { ...plan4, newLL: automatic(xy) };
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

  if (manualCenterlineLL?.length >= 2) {
    const automatic = (lines) => {
      const measured = [measureChain(lines[0], lines[1]), measureChain(lines[1], lines[0])];
      return lines.map((line, i) => measured[i]
        ? shiftedXY(line, measured[i], target, widenOnly, 0.5).map(proj.toLL)
        : line.map(proj.toLL));
    };
    const plan2 = { chains, proj, stats, automatic, sides, weights: [0.5, 0.5], mode: 'both', chainCount: 2, mergeNodes };
    const aligned = alignToDrawnLine(plan2, manualCenterlineLL, target, target, widenOnly);
    if (aligned) return aligned;
  }

  const chosen = mode === 'high' || mode === 'low' ? mode : 'both';
  const weights = chosen === 'both' ? [0.5, 0.5] : [0, 0];
  if (chosen !== 'both') weights[sides[chosen].idx] = 1;
  const newLL = xy.map((p, i) => (weights[i] === 0 ? null : shiftedXY(p, rows[i], target, widenOnly, weights[i]).map(proj.toLL)));
  return { chains, proj, stats, newLL, sides, weights, mode: chosen, chainCount: 2, mergeNodes };
}

function fail(message) {
  traceOperation('operation.failed', { message }, 'error');
  activeOperationId = null;
  return { ok: false, message };
}

// What it does: Provides shared vector operations for the local-metre junction calculations.
// Why it exists: Intersection and direction checks must use one consistent coordinate basis.
// What problem it solves: Avoids longitude/latitude approximations in endpoint safety decisions.
function cross2(a, b) {
  return a[0] * b[1] - a[1] * b[0];
}

function unitVector(vector) {
  const length = Math.hypot(vector[0], vector[1]);
  return length > 1e-6 ? [vector[0] / length, vector[1] / length] : null;
}

// What it does: Finds the intersection of an unselected leg line and the selected road's end line.
// Why it exists: A shifted selected-road endpoint may no longer meet its original connected leg.
// What problem it solves: Allows the node to slide only along a connected leg and lets the selected
// road be extended or trimmed at a mathematically exact shared endpoint.
function intersectLegAndSelectedEnd(nodeXY, legDirection, selectedEndXY, selectedDirection) {
  const denominator = cross2(legDirection, selectedDirection);
  if (Math.abs(denominator) < 1e-6) return null;
  const delta = [selectedEndXY[0] - nodeXY[0], selectedEndXY[1] - nodeXY[1]];
  return {
    legDistance: cross2(delta, selectedDirection) / denominator,
    roadDistance: cross2(delta, legDirection) / denominator,
    point: [
      nodeXY[0] + legDirection[0] * (cross2(delta, selectedDirection) / denominator),
      nodeXY[1] + legDirection[1] * (cross2(delta, selectedDirection) / denominator),
    ],
  };
}

// What it does: Resolves the first geometry leg leaving a connected node.
// Why it exists: Node movement must follow the actual unselected-road leg, not a global average.
// What problem it solves: Preserves every unselected road shape point while constraining its node
// to the segment from the node to its first adjacent geometry point.
function connectedLeg(segment, nodeId, proj) {
  const coords = segment?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const atStart = segment.fromNodeId === nodeId;
  const start = atStart ? 0 : coords.length - 1;
  const step = atStart ? 1 : -1;
  const nodeXY = proj.toXY(coords[start]);
  for (let i = start + step; i >= 0 && i < coords.length; i += step) {
    const adjacentXY = proj.toXY(coords[i]);
    const vector = [adjacentXY[0] - nodeXY[0], adjacentXY[1] - nodeXY[1]];
    const direction = unitVector(vector);
    if (direction) return { direction, length: Math.hypot(vector[0], vector[1]) };
  }
  return null;
}

// What it does: Computes the smooth transition weight used by node easing.
// Why it exists: A linear ramp creates a visible kink where the offset begins.
// What problem it solves: Blends the selected road back to fixed junction nodes smoothly.
function smoothStep01(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

// What it does: Eases selected-chain geometry from a fixed node to its shifted line over 30 metres.
// Why it exists: Some junctions cannot safely move without distorting other connected roads.
// What problem it solves: Prevents a kink at a pinned node while preserving its identity and
// creating enough intermediate points for a smooth return to the requested offset.
function easeChainAtNodes(chain, shiftedLL, nodeIds, proj) {
  if (!nodeIds.size || chain.ll.length < 2 || chain.ll.length !== shiftedLL.length) {
    return { chain, shiftedLL };
  }
  const baseXY = chain.ll.map(proj.toXY);
  const shiftedXY = shiftedLL.map(proj.toXY);
  const cumulative = [0];
  for (let i = 1; i < baseXY.length; i++) {
    cumulative[i] = cumulative[i - 1] + Math.hypot(
      baseXY[i][0] - baseXY[i - 1][0],
      baseXY[i][1] - baseXY[i - 1][1]
    );
  }
  const fixedStations = [...nodeIds]
    .map((nodeId) => chain.nodeIdx.get(nodeId))
    .filter((index) => Number.isInteger(index))
    .map((index) => cumulative[index]);
  if (!fixedStations.length) return { chain, shiftedLL };

  const stations = cumulative.map((distance, oldIndex) => ({ distance, oldIndices: [oldIndex] }));
  for (const fixedStation of fixedStations) {
    for (const distance of [10, 20, LINE_BLEND_M]) {
      for (const station of [fixedStation - distance, fixedStation + distance]) {
        if (station > 0 && station < cumulative[cumulative.length - 1]) {
          stations.push({ distance: station, oldIndices: [] });
        }
      }
    }
  }
  stations.sort((a, b) => a.distance - b.distance);
  const uniqueStations = [];
  for (const entry of stations) {
    const previous = uniqueStations[uniqueStations.length - 1];
    if (previous && Math.abs(previous.distance - entry.distance) < 1e-6) {
      previous.oldIndices.push(...entry.oldIndices);
    } else {
      uniqueStations.push({ distance: entry.distance, oldIndices: entry.oldIndices.slice() });
    }
  }

  // What it does: Drops generated easing stations that would be within 5 m of an existing
  // geometry vertex or another retained station, while preserving all original vertices.
  // Why it exists: Nearby fixed junctions and uneven WME geometry can create duplicate-like
  // samples when multiple 10/20/30 m easing offsets overlap.
  // What problem it solves: Prevents unnecessary close geometry points and visible kinks without
  // changing existing road vertices or the shared node coordinates.
  const minimumEasingPointSpacing = 5;
  const originalStations = cumulative;
  const spacedStations = [];
  for (const entry of uniqueStations) {
    if (entry.oldIndices.length) {
      spacedStations.push(entry);
      continue;
    }
    const nearOriginal = originalStations.some(
      (distance) => Math.abs(distance - entry.distance) < minimumEasingPointSpacing
    );
    const previous = spacedStations[spacedStations.length - 1];
    if (
      nearOriginal ||
      (previous && entry.distance - previous.distance < minimumEasingPointSpacing)
    ) {
      continue;
    }
    spacedStations.push(entry);
  }

  const sample = (points, station) => {
    let index = 1;
    while (index < cumulative.length - 1 && station > cumulative[index]) index++;
    const span = cumulative[index] - cumulative[index - 1];
    const ratio = span > 0 ? (station - cumulative[index - 1]) / span : 0;
    return [
      points[index - 1][0] + (points[index][0] - points[index - 1][0]) * ratio,
      points[index - 1][1] + (points[index][1] - points[index - 1][1]) * ratio,
    ];
  };
  const oldToNew = new Map();
  const newLL = spacedStations.map((entry, newIndex) => {
    for (const oldIndex of entry.oldIndices) oldToNew.set(oldIndex, newIndex);
    const original = sample(baseXY, entry.distance);
    const shifted = sample(shiftedXY, entry.distance);
    const weight = Math.min(...fixedStations.map((station) =>
      smoothStep01(Math.abs(entry.distance - station) / LINE_BLEND_M)
    ));
    return proj.toLL([
      original[0] + (shifted[0] - original[0]) * weight,
      original[1] + (shifted[1] - original[1]) * weight,
    ]);
  });
  const remap = (index) => oldToNew.get(index);
  return {
    chain: {
      ...chain,
      ll: spacedStations.map((entry) => proj.toLL(sample(baseXY, entry.distance))),
      order: chain.order.map((entry) => ({ ...entry, start: remap(entry.start), end: remap(entry.end) })),
      nodeIdx: new Map([...chain.nodeIdx].map(([nodeId, index]) => [nodeId, remap(index)])),
    },
    shiftedLL: newLL,
  };
}

// What it does: Trims or extends a selected terminal segment to an accepted junction intersection.
// Why it exists: The moved WME node and selected road geometry must share exactly one endpoint.
// What problem it solves: Removes overshooting geometry and prevents the selected road doubling back.
function setTerminalIntersection(coords, pointLL, proj) {
  if (coords.length < 2) return null;
  const xy = coords.map(proj.toXY);
  const pointXY = proj.toXY(pointLL);
  const direction = unitVector([xy[1][0] - xy[0][0], xy[1][1] - xy[0][1]]);
  if (!direction) return null;
  const along = (pointXY[0] - xy[0][0]) * direction[0] + (pointXY[1] - xy[0][1]) * direction[1];
  const lateral = Math.abs(cross2(direction, [pointXY[0] - xy[0][0], pointXY[1] - xy[0][1]]));
  if (lateral > 0.5) return null;
  if (Math.abs(along) <= 0.01) return [pointLL.slice(), ...coords.slice(1)];
  if (along < 0) return [pointLL.slice(), ...coords];

  const lengths = [0];
  for (let i = 1; i < xy.length; i++) {
    lengths[i] = lengths[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
  }
  if (along >= lengths[lengths.length - 1] - 0.5) return null;
  const trimmed = [pointLL.slice()];
  for (let i = 1; i < xy.length; i++) {
    if (lengths[i] > along + 0.01) trimmed.push(coords[i].slice());
  }
  return trimmed.length >= 2 ? trimmed : null;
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
  activeOperationId = `dcs-${Date.now()}-${++operationSequence}`;
  traceOperation('operation.started', {
    selectedSegmentIds: [...ids],
    targetGapM: target,
    sideGapM: sideTarget,
    mode,
    widenOnly,
    keepRoundabout,
    manualCenterline: manualCenterlineLL,
    roadNetwork: describeRoadNetwork(ids),
  });
  if (!Number.isFinite(target) || target < MIN_TARGET_M || target > MAX_TARGET_M) {
    return fail(`Target gap must be between ${MIN_TARGET_M} and ${MAX_TARGET_M} metres.`);
  }
  if (editingFlag('isEditingAllowed') === false) return fail('Editing is not allowed right now (login, area or save mode).');
  if (editingFlag('isPracticeModeOn') === true) return fail('Not available in practice mode.');
  if (editingFlag('isSnapshotModeOn') === true) return fail('Not available in snapshot mode.');

  const plan = planShift(ids, target, widenOnly, mode, sideTarget, manualCenterlineLL);
  if (plan.error) return fail(plan.error);
  traceOperation('operation.plan-created', {
    chainCount: plan.chainCount,
    chains: plan.chains.map((chain) => chain.order.map((segment) => segment.id)),
    stats: plan.stats,
    intervals: plan.intervals?.map((gap) => ({ min: gap.min, avg: gap.avg, max: gap.max })) ?? null,
    sides: plan.sides,
    mode: plan.mode,
    usedLine: !!plan.usedLine,
  });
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
  traceOperation('operation.junctions-resolved', {
    fixedRoundaboutNodeIds: [...fixedNodes],
  });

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
  const joinPlans = new Map();
  const easeNodesByChain = new Map();
  const markForEasing = (nid, refs) => {
    if (fixedNodes.has(nid)) return;
    for (const { ci } of refs) {
      if (!plan.newLL[ci]) continue;
      if (!easeNodesByChain.has(ci)) easeNodesByChain.set(ci, new Set());
      easeNodesByChain.get(ci).add(nid);
    }
  };
  for (const [nid, refs] of nodeRefs) {
    const original = plan.chains[refs[0].ci].ll[refs[0].idx].slice();
    let coordinates = original;
    const activeRefs = refs.filter(({ ci }) => plan.newLL[ci]);
    const uniqueChains = [...new Set(activeRefs.map(({ ci }) => ci))];
    let mustEase = false;

    if (fixedNodes.has(nid)) {
      coordinates = original;
    } else if (uniqueChains.length > 1 || refs.some(({ ci }) => !plan.newLL[ci])) {
      // What it does: Pins nodes shared by multiple selected carriageways.
      // Why it exists: Two selected roads cannot both terminate cleanly at a moved shared node.
      // What problem it solves: Avoids pulling one selected road sideways at the expense of another.
      coordinates = original;
      mustEase = true;
    } else if (activeRefs.length === 1) {
      const { ci, idx } = activeRefs[0];
      const chain = plan.chains[ci];
      const atStart = idx === 0;
      const atEnd = idx === chain.ll.length - 1;
      const unselectedIds = connectedSegmentIds(nid).filter((sid) => !selected.has(sid));

      if (atStart !== atEnd && unselectedIds.length) {
        const legs = [];
        for (const sid of unselectedIds) {
          const segment = getSegment(sid);
          if (!segment) {
            return fail(`Connected segment ${sid} is not loaded yet - pan or zoom slightly and try again.`);
          }
          const leg = connectedLeg(segment, nid, plan.proj);
          if (!leg) return fail(`Connected segment ${sid} has no usable geometry at the shared node.`);
          legs.push({ sid, ...leg });
        }

        let travelDirection = legs[0].direction;
        let minTravel = 0;
        let maxTravel = legs[0].length;
        if (legs.length > 1) {
          let straightPair = null;
          for (let i = 0; i < legs.length && !straightPair; i++) {
            for (let j = i + 1; j < legs.length; j++) {
              const dot = legs[i].direction[0] * legs[j].direction[0]
                + legs[i].direction[1] * legs[j].direction[1];
              if (dot <= -Math.cos((20 * Math.PI) / 180)) {
                straightPair = [legs[i], legs[j]];
                break;
              }
            }
          }
          if (!straightPair) {
            mustEase = true;
          } else {
            travelDirection = straightPair[0].direction;
            minTravel = -straightPair[1].length;
            maxTravel = straightPair[0].length;
          }
        }

        if (!mustEase) {
          const shiftedLine = plan.newLL[ci].map(plan.proj.toXY);
          const endpoint = shiftedLine[idx];
          const inwardPoint = atStart ? shiftedLine[idx + 1] : shiftedLine[idx - 1];
          const selectedDirection = unitVector([
            inwardPoint[0] - endpoint[0],
            inwardPoint[1] - endpoint[1],
          ]);
          if (!selectedDirection) {
            mustEase = true;
          } else {
            const alignment = Math.abs(
              travelDirection[0] * selectedDirection[0] +
              travelDirection[1] * selectedDirection[1]
            );
            const continuation = Math.acos(Math.max(-1, Math.min(1, alignment))) < (20 * Math.PI) / 180;
            const nodeXY = plan.proj.toXY(original);
            const intersection = continuation
              ? null
              : intersectLegAndSelectedEnd(nodeXY, travelDirection, endpoint, selectedDirection);
            const terminalEntry = atStart ? chain.order[0] : chain.order[chain.order.length - 1];
            const terminalInsideIndex = atStart ? terminalEntry.end : terminalEntry.start;
            let terminalLength = 0;
            for (
              let pointIndex = Math.min(idx, terminalInsideIndex) + 1;
              pointIndex <= Math.max(idx, terminalInsideIndex);
              pointIndex++
            ) {
              const a = plan.proj.toXY(chain.ll[pointIndex - 1]);
              const b = plan.proj.toXY(chain.ll[pointIndex]);
              terminalLength += Math.hypot(b[0] - a[0], b[1] - a[1]);
            }

            if (
              !intersection ||
              intersection.legDistance < minTravel ||
              intersection.legDistance > maxTravel ||
              Math.hypot(intersection.point[0] - nodeXY[0], intersection.point[1] - nodeXY[1]) > 30 ||
              (intersection.roadDistance > 0 && intersection.roadDistance >= terminalLength - 0.5)
            ) {
              mustEase = true;
            } else {
              coordinates = plan.proj.toLL(intersection.point);
              nodeNew.set(nid, coordinates);
              joinPlans.set(nid, { ci, atStart, segmentId: terminalEntry.id, coordinates });
            }
          }
        }
      } else if (unselectedIds.length || atStart === atEnd) {
        mustEase = unselectedIds.length > 0;
      }

      if (!nodeNew.has(nid) && !mustEase) {
        coordinates = plan.newLL[ci][idx].slice();
        nodeNew.set(nid, coordinates);
      }
    } else if (!activeRefs.length) {
      coordinates = original;
    } else {
      mustEase = true;
    }
    if (mustEase) markForEasing(nid, activeRefs);
    resolvedNodes.set(nid, coordinates);
  }

  for (const [ci, nodeIds] of easeNodesByChain) {
    const eased = easeChainAtNodes(plan.chains[ci], plan.newLL[ci], nodeIds, plan.proj);
    plan.chains[ci] = eased.chain;
    plan.newLL[ci] = eased.shiftedLL;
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
  traceOperation('operation.connected-roads-resolved', {
    movedNodeIds: [...nodeNew.keys()],
    connectedSegmentIds: [...affected.keys()],
    roadNetwork: describeRoadNetwork([...selected]),
  });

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
  for (const [ci, chain] of plan.chains.entries()) {
    if (!plan.newLL[ci]) continue;
    for (const entry of chain.order) {
      let coords = plan.newLL[ci].slice(entry.start, entry.end + 1).map((c) => [c[0], c[1]]);
      const startJoin = joinPlans.get(entry.fromNode);
      const endJoin = joinPlans.get(entry.toNode);
      if (resolvedNodes.has(entry.fromNode) && !startJoin) coords[0] = resolvedNodes.get(entry.fromNode).slice();
      if (resolvedNodes.has(entry.toNode) && !endJoin) coords[coords.length - 1] = resolvedNodes.get(entry.toNode).slice();

      if (startJoin?.ci === ci && startJoin.segmentId === entry.id && startJoin.atStart) {
        coords = setTerminalIntersection(coords, startJoin.coordinates, plan.proj);
        if (!coords) return fail('Could not safely trim or extend the selected road to the connected node.');
      }
      if (endJoin?.ci === ci && endJoin.segmentId === entry.id && !endJoin.atStart) {
        const oriented = setTerminalIntersection(coords.slice().reverse(), endJoin.coordinates, plan.proj);
        if (!oriented) return fail('Could not safely trim or extend the selected road to the connected node.');
        coords = oriented.reverse();
      }
      geoms.set(entry.id, coords);
    }
  }

  for (const [sid, seg] of affected) {
    const orig = seg.geometry.coordinates.map((c) => [c[0], c[1]]);
    const coords = orig.map((c) => c.slice());
    const last = coords.length - 1;
    const fromNew = nodeNew.get(seg.fromNodeId);
    const toNew = nodeNew.get(seg.toNodeId);

    // What it does: Updates only endpoints of connected unselected roads.
    // Why it exists: Their original geometry must remain unchanged when a shared node slides
    // along the permitted leg or straight continuation.
    // What problem it solves: Preserves every non-node point and the exact existing road shape.
    if (fromNew) coords[0] = fromNew.slice();
    if (toNew) coords[last] = toNew.slice();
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
  traceOperation('operation.mutations-prepared', {
    nodeGeometryChanges: [...nodeNew].map(([nodeId, coordinates]) => ({ nodeId, coordinates })),
    segmentGeometryChanges: [...geoms].map(([segmentId, coordinates]) => ({ segmentId, coordinates })),
    connectedSegmentIds: [...affected.keys()],
    permanentHazards: hazardMoves.map((move) => ({
      id: move.id,
      isSchoolZone: move.isSchoolZone,
      geometry: move.geometry,
    })),
  });

  const description = plan.chainCount === 4
    ? `Set four-road gaps to ${target} m center and ${sideTarget} m sides`
    : `Set carriageway gap to ${target} m`;
  const run =
    typeof state.sdk.Editing.doActions === 'function'
      ? (fn) => state.sdk.Editing.doActions(fn, description)
      : (fn) => fn();

  const before = unsavedCount();
  traceOperation('operation.transaction-started', {
    description,
    unsavedChangesBefore: before,
  });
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
    traceOperation('operation.transaction-failed', { error: err }, 'error');
    return fail(`The edit failed part-way (${err?.message ?? err}). Please check Undo before continuing.`);
  }

  const after = unsavedCount();
  traceOperation('operation.transaction-finished', { unsavedChangesAfter: after });
  if (before !== null && after !== null && after === before) {
    return fail('WME did not register any change, so nothing was moved. Try again once the map settles.');
  }

  const s = plan.stats;
  const completionMessage = plan.chainCount === 4
    ? `Done: center gap ${plan.intervals[1].avg.toFixed(1)} m → ${widenOnly ? 'at least ' : ''}${target} m; side gaps ${plan.intervals[0].avg.toFixed(1)} / ${plan.intervals[2].avg.toFixed(1)} m → ${widenOnly ? 'at least ' : ''}${sideTarget} m. `
    : `Done: gap was ${s.min.toFixed(1)}–${s.max.toFixed(1)} m (avg ${s.avg.toFixed(1)}) → ${widenOnly ? 'at least ' : ''}${target} m. `;
  const result = {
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
  traceOperation('operation.completed', {
    result: result.message,
    movedNodeIds: [...nodeNew.keys()],
    reshapedSegmentIds: [...geoms.keys()],
    connectedSegmentIds: [...affected.keys()],
    permanentHazardIds: hazardMoves.map((move) => move.id),
    unsavedChangesBefore: before,
    unsavedChangesAfter: after,
  });
  activeOperationId = null;
  return result;
}
