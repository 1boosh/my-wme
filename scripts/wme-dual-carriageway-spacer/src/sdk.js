/*
 * WME SDK and state helpers.
 *
 * What it does: Centralizes SDK-safe reads, editing checks, segment/node lookup,
 * permissions, and roundabout detection.
 * Why it exists: Geometry and mutations must operate only on loaded, editable WME entities.
 * What problem it solves: Prevents invalid action-stack entries and reduces repetitive
 * SDK error handling across planning and execution.
 */

import { log, state } from './config.js';

export function stateFlag(prop) {
  try {
    const value = state.sdk?.State?.[prop];
    return typeof value === 'function' ? !!value.call(state.sdk.State) : !!value;
  } catch (err) {
    return false;
  }
}

export function editingFlag(name) {
  try {
    const fn = state.sdk?.Editing?.[name];
    if (typeof fn !== 'function') return null;
    return !!fn.call(state.sdk.Editing);
  } catch (err) {
    return null;
  }
}

export function unsavedCount() {
  try {
    const fn = state.sdk?.Editing?.getUnsavedChangesCount;
    return typeof fn === 'function' ? fn.call(state.sdk.Editing) : null;
  } catch (err) {
    return null;
  }
}

export function getSegment(segmentId) {
  try {
    return state.sdk.DataModel.Segments.getById({ segmentId }) ?? null;
  } catch (err) {
    return null;
  }
}

export function getNode(nodeId) {
  try {
    return state.sdk.DataModel.Nodes.getById({ nodeId }) ?? null;
  } catch (err) {
    return null;
  }
}

export function connectedSegmentIds(nodeId) {
  const node = getNode(nodeId);
  if (node && Array.isArray(node.connectedSegmentIds)) return node.connectedSegmentIds.slice();
  try {
    const getAll = state.sdk.DataModel.Segments.getAll;
    if (typeof getAll === 'function') {
      return getAll
        .call(state.sdk.DataModel.Segments)
        .filter((s) => s.fromNodeId === nodeId || s.toNodeId === nodeId)
        .map((s) => s.id);
    }
  } catch (err) {
    log('getAll fallback failed', err);
  }
  return [];
}

export function hasGeometryPermission(segmentId) {
  try {
    const check = state.sdk.DataModel.Segments.hasPermissions;
    if (typeof check !== 'function') return true;
    try {
      return check.call(state.sdk.DataModel.Segments, { segmentId, permission: 'EDIT_GEOMETRY' }) !== false;
    } catch (err) {
      return check.call(state.sdk.DataModel.Segments, { segmentId }) !== false;
    }
  } catch (err) {
    return true;
  }
}

export function canEditNode(nodeId) {
  try {
    const check = state.sdk.DataModel.Nodes.canEdit;
    if (typeof check !== 'function') return true;
    return check.call(state.sdk.DataModel.Nodes, { nodeId }) !== false;
  } catch (err) {
    return true;
  }
}

// What it does: Identifies segments belonging to a roundabout junction.
// Why it exists: WME roundabout nodes must remain fixed while their adjacent roads shift.
// What problem it solves: Avoids pulling road ends away from roundabout geometry.
export function isRoundaboutSegment(seg) {
  return !!seg && seg.junctionId !== null && seg.junctionId !== undefined;
}

// What it does: Finds chain nodes connected outside the selection to roundabout segments.
// Why it exists: Those nodes are protected when the keep-roundabout option is enabled.
// What problem it solves: Reports missing loaded data instead of dispatching uncertain geometry.
export function findRoundaboutNodes(chains, selected) {
  const fixed = new Set();
  for (const chain of chains) {
    for (const nid of chain.nodeIdx.keys()) {
      for (const sid of connectedSegmentIds(nid)) {
        if (selected.has(sid)) continue;
        const seg = getSegment(sid);
        if (!seg) return { fixed, missing: sid };
        if (isRoundaboutSegment(seg)) {
          fixed.add(nid);
          break;
        }
      }
    }
  }
  return { fixed, missing: null };
}
