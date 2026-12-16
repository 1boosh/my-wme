/*
 * Selected-segment chain construction.
 *
 * What it does: Validates selected segments, builds connected components, and
 * orders two or four continuous parallel roads into polylines with node indexes.
 * Why it exists: Planning and mutation need a deterministic chain representation.
 * What problem it solves: Rejects loops, branches, gaps, and incorrect selection
 * shapes before any WME mutation is dispatched.
 */

import { getSegment } from './sdk.js';

export function orderChain(comp, segs, nodeSegs) {
  const nodeIds = new Set();
  for (const id of comp) {
    const s = segs.get(id);
    nodeIds.add(s.fromNodeId);
    nodeIds.add(s.toNodeId);
  }
  const endpoints = [];
  for (const nid of nodeIds) {
    const deg = nodeSegs.get(nid).length;
    if (deg > 2) {
      return { error: `Node ${nid} joins ${deg} selected segments - each carriageway must be a single line, not a branch.` };
    }
    if (deg === 1) endpoints.push(nid);
  }
  if (endpoints.length !== 2) {
    return { error: 'A carriageway forms a loop or has a gap in the selection - select one continuous line per direction.' };
  }

  const order = [];
  let cur = endpoints[0];
  let prev = null;
  for (let k = 0; k < comp.length; k++) {
    const nextId = nodeSegs.get(cur).find((id) => id !== prev);
    const s = segs.get(nextId);
    const reversed = s.fromNodeId !== cur;
    const toNode = reversed ? s.fromNodeId : s.toNodeId;
    order.push({ id: nextId, reversed, fromNode: cur, toNode });
    cur = toNode;
    prev = nextId;
  }

  const ll = [];
  const nodeIdx = new Map();
  order.forEach((entry, i) => {
    let coords = segs.get(entry.id).geometry.coordinates.map((c) => [c[0], c[1]]);
    if (entry.reversed) coords = coords.reverse();
    if (i === 0) {
      entry.start = 0;
      nodeIdx.set(entry.fromNode, 0);
      for (const c of coords) ll.push(c);
    } else {
      entry.start = ll.length - 1;
      for (let j = 1; j < coords.length; j++) ll.push(coords[j]);
    }
    entry.end = ll.length - 1;
    nodeIdx.set(entry.toNode, entry.end);
  });
  return { order, ll, nodeIdx };
}

export function buildChains(ids) {
  const segs = new Map();
  for (const id of ids) {
    const s = getSegment(id);
    if (!s) return { error: `Segment ${id} is not loaded yet - pan or zoom slightly and try again.` };
    if (s.fromNodeId == null || s.toNodeId == null || s.fromNodeId === s.toNodeId) {
      return { error: `Segment ${id} has an unusual node setup and cannot be handled.` };
    }
    segs.set(id, s);
  }

  const nodeSegs = new Map();
  for (const s of segs.values()) {
    for (const nid of [s.fromNodeId, s.toNodeId]) {
      if (!nodeSegs.has(nid)) nodeSegs.set(nid, []);
      nodeSegs.get(nid).push(s.id);
    }
  }

  const seen = new Set();
  const comps = [];
  for (const startId of segs.keys()) {
    if (seen.has(startId)) continue;
    const comp = [];
    const stack = [startId];
    seen.add(startId);
    while (stack.length) {
      const cur = stack.pop();
      comp.push(cur);
      const s = segs.get(cur);
      for (const nid of [s.fromNodeId, s.toNodeId]) {
        for (const other of nodeSegs.get(nid)) {
          if (!seen.has(other)) {
            seen.add(other);
            stack.push(other);
          }
        }
      }
    }
    comps.push(comp);
  }

  if (comps.length !== 2 && comps.length !== 4) {
    return {
      error:
        comps.length < 2
          ? 'The selection forms ONE connected line: either only one carriageway is selected, or a road joining the two directions is selected too. Select both carriageways but NOT the roads joining them.'
          : `Found ${comps.length} separate lines - select exactly two carriageways or four parallel roads, without connecting roads.`,
    };
  }

  const chains = [];
  for (const comp of comps) {
    const chain = orderChain(comp, segs, nodeSegs);
    if (chain.error) return chain;
    chains.push(chain);
  }
  return { chains };
}
