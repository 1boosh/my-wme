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
import { closestPointOnPolyline, makeProjector, measureChain, shiftedXY } from './geometry.js';
import { buildChains } from './segments.js';
import {
  canEditNode,
  connectedSegmentIds,
  editingFlag,
  findRoundaboutNodes,
  getSegment,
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
export function planShift(ids, target, widenOnly, mode = 'both') {
  const built = buildChains(ids);
  if (built.error) return built;
  const { chains } = built;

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
  const xy = chains.map((c) => c.ll.map(proj.toXY));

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
  return { chains, proj, stats, newLL, sides, weights, mode: chosen };
}

function fail(message) {
  return { ok: false, message };
}

// What it does: Performs all precondition checks, prepares node/segment/crossover geometry,
// and dispatches one doActions transaction (or direct SDK mutations when unavailable).
// Why it exists: WME action-history replay requires every dependent mutation to be valid
// and can best be preserved by a final all-or-nothing preparation step.
// What problem it solves: Prevents create/fix/delete patterns, split partial edits, and
// invalid or loaded-out-of-sync segment mutations.
export function runShift(ids, target, widenOnly, keepRoundabout = true, mode = 'both') {
  if (!Number.isFinite(target) || target < MIN_TARGET_M || target > MAX_TARGET_M) {
    return fail(`Target gap must be between ${MIN_TARGET_M} and ${MAX_TARGET_M} metres.`);
  }
  if (editingFlag('isEditingAllowed') === false) return fail('Editing is not allowed right now (login, area or save mode).');
  if (editingFlag('isPracticeModeOn') === true) return fail('Not available in practice mode.');
  if (editingFlag('isSnapshotModeOn') === true) return fail('Not available in snapshot mode.');

  const plan = planShift(ids, target, widenOnly, mode);
  if (plan.error) return fail(plan.error);

  const selected = new Set(ids);
  const fixedNodes = new Set();
  if (keepRoundabout) {
    const rb = findRoundaboutNodes(plan.chains.filter((c, ci) => plan.newLL[ci]), selected);
    if (rb.missing !== null) {
      return fail(`Connected segment ${rb.missing} is not loaded yet - pan or zoom slightly and try again.`);
    }
    for (const nid of rb.fixed) fixedNodes.add(nid);
  }

  const nodeNew = new Map();
  plan.chains.forEach((chain, ci) => {
    chain.nodeIdx.forEach((idx, nid) => {
      if (plan.newLL[ci] && !fixedNodes.has(nid)) nodeNew.set(nid, plan.newLL[ci][idx]);
    });
  });

  const chainNodeIds = new Set();
  for (const chain of plan.chains) for (const nid of chain.nodeIdx.keys()) chainNodeIds.add(nid);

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
      if (fixedNodes.has(entry.fromNode)) coords[0] = chain.ll[entry.start].slice();
      if (fixedNodes.has(entry.toNode)) coords[coords.length - 1] = chain.ll[entry.end].slice();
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

    if ((fromNew || toNew) && chainNodeIds.has(seg.fromNodeId) && chainNodeIds.has(seg.toNodeId)) {
      const dF = fromNew ? [fromNew[0] - orig[0][0], fromNew[1] - orig[0][1]] : [0, 0];
      const dT = toNew ? [toNew[0] - orig[last][0], toNew[1] - orig[last][1]] : [0, 0];
      const xy = orig.map(plan.proj.toXY);
      const cum = [0];
      for (let i = 1; i <= last; i++) {
        cum[i] = cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]);
      }
      const total = cum[last] > 0 ? cum[last] : 1;
      for (let i = 1; i < last; i++) {
        const f = cum[i] / total;
        coords[i] = [orig[i][0] + dF[0] * (1 - f) + dT[0] * f, orig[i][1] + dF[1] * (1 - f) + dT[1] * f];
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

  const description = `Set carriageway gap to ${target} m`;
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
  return {
    ok: true,
    message:
      `Done: gap was ${s.min.toFixed(1)}–${s.max.toFixed(1)} m (avg ${s.avg.toFixed(1)}) → ${widenOnly ? 'at least ' : ''}${target} m. ` +
      `${nodeNew.size} nodes moved, ${ids.length} segments reshaped, ${affected.size} connected road(s) adjusted.` +
      (fixedNodes.size
        ? ` ${fixedNodes.size} roundabout connection node(s) left in place - adjust them by hand.`
        : '') +
      (plan.mode !== 'both'
        ? ` Only the road on the ${plan.sides[plan.mode].label} side was moved; the other road was left untouched.`
        : ''),
  };
}
