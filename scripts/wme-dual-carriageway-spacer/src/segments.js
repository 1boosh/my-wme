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

export function orderChain(comp, segs, chainLinks) {
  const componentIds = new Set(comp);
  const componentLinks = new Map();
  for (const id of comp) {
    const segment = segs.get(id);
    for (const nid of [segment.fromNodeId, segment.toNodeId]) {
      const partner = chainLinks.get(nid)?.get(id);
      if (!componentIds.has(partner)) continue;
      if (!componentLinks.has(nid)) componentLinks.set(nid, new Map());
      componentLinks.get(nid).set(id, partner);
    }
  }
  const endpoints = [];
  for (const id of comp) {
    const segment = segs.get(id);
    for (const nid of [segment.fromNodeId, segment.toNodeId]) {
      if (!componentLinks.get(nid)?.has(id)) endpoints.push({ id, nid });
    }
  }
  if (endpoints.length !== 2) {
    return { error: 'A carriageway forms a loop or has a gap in the selection - select one continuous line per direction.' };
  }

  const order = [];
  let currentId = endpoints[0].id;
  let currentNode = endpoints[0].nid;
  const orderedIds = new Set();
  while (currentId != null && !orderedIds.has(currentId)) {
    if (!componentIds.has(currentId)) {
      return { error: 'The selected roads do not form a continuous line.' };
    }
    orderedIds.add(currentId);
    const segment = segs.get(currentId);
    const reversed = segment.fromNodeId !== currentNode;
    const toNode = reversed ? segment.fromNodeId : segment.toNodeId;
    order.push({ id: currentId, reversed, fromNode: currentNode, toNode });
    currentId = componentLinks.get(toNode)?.get(currentId) ?? null;
    currentNode = toNode;
  }
  if (orderedIds.size !== comp.length) {
    return { error: 'The selected roads form more than one line or an unsupported loop.' };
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

  // What it does: Links only the most nearly opposite pair of segment directions at each node.
  // Why it exists: Geometric overlap at Y merges and hairpins must not turn parallel roads into U-turn chains.
  // What problem it solves: Keeps each carriageway's tangent direction and shared endpoints independent.
  const chainLinks = new Map();
  const linkedSegments = new Map([...segs.keys()].map((id) => [id, new Set()]));
  const mergeNodes = new Set();
  for (const [nid, attached] of nodeSegs) {
    // What it does: Marks real merge/branch nodes as fixed rather than movable chain joints.
    // Why it exists: Nodes with 3 or more selected segments represent a junction, not an ordinary
    // two-road carriageway endpoint that should follow an offset normal.
    // What problem it solves: Prevents side-road ends from being pulled onto an intersecting road.
    if (attached.length > 2) mergeNodes.add(nid);
    if (attached.length < 2) continue;
    const origin = segs.get(attached[0]).geometry.coordinates[
      segs.get(attached[0]).fromNodeId === nid ? 0 : segs.get(attached[0]).geometry.coordinates.length - 1
    ];
    const latScale = Math.cos((origin[1] * Math.PI) / 180);
    const directions = new Map();
    for (const id of attached) {
      const segment = segs.get(id);
      const coordinates = segment.geometry.coordinates;
      const fromNode = segment.fromNodeId === nid;
      const start = fromNode ? 0 : coordinates.length - 1;
      const step = fromNode ? 1 : -1;
      const point = coordinates[start];
      for (let i = start + step; i >= 0 && i < coordinates.length; i += step) {
        const dx = (coordinates[i][0] - point[0]) * latScale;
        const dy = coordinates[i][1] - point[1];
        const length = Math.hypot(dx, dy);
        if (length > 1e-12) {
          directions.set(id, [dx / length, dy / length]);
          break;
        }
      }
    }
    let bestPair = null;
    let bestDot = -0.25;
    for (let i = 0; i < attached.length; i++) {
      const a = directions.get(attached[i]);
      if (!a) continue;
      for (let j = i + 1; j < attached.length; j++) {
        const b = directions.get(attached[j]);
        if (!b) continue;
        const dot = a[0] * b[0] + a[1] * b[1];
        if (dot <= bestDot) {
          bestDot = dot;
          bestPair = [attached[i], attached[j]];
        }
      }
    }
    if (bestPair) {
      const [a, b] = bestPair;
      if (!chainLinks.has(nid)) chainLinks.set(nid, new Map());
      chainLinks.get(nid).set(a, b);
      chainLinks.get(nid).set(b, a);
      linkedSegments.get(a).add(b);
      linkedSegments.get(b).add(a);
    } else if (attached.length === 2) {
      mergeNodes.add(nid);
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
      for (const other of linkedSegments.get(cur)) {
        if (!seen.has(other)) {
          seen.add(other);
          stack.push(other);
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
    const chain = orderChain(comp, segs, chainLinks);
    if (chain.error) return chain;
    chains.push(chain);
  }
  return { chains, mergeNodes };
}
