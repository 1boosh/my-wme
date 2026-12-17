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
import { recordLog } from './diagnostics.js';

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
  // What it does: Merges the node's SDK connection list with every loaded segment endpoint.
  // Why it exists: SDK node connections can be incomplete while adjacent segments are loaded.
  // What problem it solves: Prevents moving a node while leaving a connected road endpoint behind.
  const connected = new Set(
    node && Array.isArray(node.connectedSegmentIds) ? node.connectedSegmentIds : []
  );
  try {
    const getAll = state.sdk.DataModel.Segments.getAll;
    if (typeof getAll === 'function') {
      for (const segment of getAll.call(state.sdk.DataModel.Segments)) {
        if (segment.fromNodeId === nodeId || segment.toNodeId === nodeId) {
          connected.add(segment.id);
        }
      }
    }
  } catch (err) {
    log('getAll fallback failed', err);
  }
  return [...connected];
}

// What it does: Captures selected segments and every directly connected segment with geometry.
// Why it exists: Support logs need enough map context to reproduce junction and endpoint behavior.
// What problem it solves: Prevents reports from omitting unselected roads that the edit may adjust.
export function describeRoadNetwork(selectedIds) {
  const selected = new Set(selectedIds);
  const connectedByNode = [];
  const involved = new Set(selected);
  for (const id of selected) {
    const segment = getSegment(id);
    if (!segment) continue;
    for (const nodeId of [segment.fromNodeId, segment.toNodeId]) {
      if (nodeId == null) continue;
      const segmentIds = connectedSegmentIds(nodeId);
      connectedByNode.push({ nodeId, segmentIds });
      for (const connectedId of segmentIds) involved.add(connectedId);
    }
  }
  const segments = [...involved].map((id) => {
    const segment = getSegment(id);
    if (!segment) return { id, selected: selected.has(id), loaded: false };
    return {
      id: segment.id,
      selected: selected.has(id),
      loaded: true,
      fromNodeId: segment.fromNodeId,
      toNodeId: segment.toNodeId,
      roadType: segment.roadType,
      roadTypeId: segment.roadTypeId,
      streetId: segment.streetId,
      name: segment.name,
      streetName: segment.streetName,
      lockRank: segment.lockRank,
      isToll: segment.isToll,
      isPrivate: segment.isPrivate,
      junctionId: segment.junctionId,
      geometry: segment.geometry?.coordinates?.map((coordinate) => coordinate.slice()) ?? null,
    };
  });
  return { selectedSegmentIds: [...selected], connectedByNode, segments };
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

// What it does: Reads every loaded permanent hazard and normalizes both SDK and legacy model objects.
// Why it exists: Moving a road without moving an attached camera or school zone leaves WME validation
// code 859 unable to associate the hazard with its segment.
// What problem it solves: makes hazard data available for the same atomic edit transaction.
export function getPermanentHazards() {
  const hazards = [];
  const api = state.sdk?.DataModel?.PermanentHazards;
  try {
    if (typeof api?.getAll === 'function') {
      const all = api.getAll();
      if (Array.isArray(all)) hazards.push(...all);
    } else if (typeof api?.getAllCameras === 'function') {
      const cameras = api.getAllCameras();
      if (Array.isArray(cameras)) hazards.push(...cameras.map((h) => ({ ...h, hazardType: h.hazardType || 'camera' })));
    }
  } catch (err) {
    log('could not read permanent hazards', err);
  }
  try {
    if (typeof api?.getAllCameras === 'function') {
      const cameras = api.getAllCameras();
      if (Array.isArray(cameras)) {
        for (const camera of cameras) {
          if (!hazards.some((h) => (h.id ?? h.cameraId) === (camera.id ?? camera.cameraId))) {
            hazards.push({ ...camera, hazardType: 'camera' });
          }
        }
      }
    }
  } catch (err) {
    log('could not read permanent hazard cameras', err);
  }
  try {
    const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const legacy = page?.W?.model?.permanentHazards?.getObjectArray;
    if (typeof legacy === 'function') {
      const objects = page.W.model.permanentHazards.getObjectArray();
      for (const object of objects || []) {
        const id = typeof object.getID === 'function' ? object.getID() : object.id;
        let existing = hazards.find((h) =>
          (h.id ?? h.hazardId ?? h.cameraId ?? h.schoolZoneId) === id
        );
        if (!existing) {
          let geometry = object.geometry;
          if (!geometry && typeof object.getGeometry === 'function') {
            try {
              geometry = object.getGeometry();
            } catch (err) {}
          }
          if (!geometry && typeof object.getAttribute === 'function') {
            for (const name of ['geometry', 'location', 'lonlat', 'lonLat', 'coordinates']) {
              try {
                const value = object.getAttribute(name);
                if (value) {
                  geometry = value;
                  break;
                }
              } catch (err) {}
            }
          }
          if (geometry?.toArray) {
            geometry = { type: 'Point', coordinates: geometry.toArray() };
          }
          existing = {
            id,
            hazardId: id,
            geometry,
            attributes: object.attributes,
            hazardType: object.attributes?.type || object.type,
            _legacyObject: object,
          };
          hazards.push(existing);
        } else {
          existing._legacyObject = object;
          if (!existing.geometry) existing.geometry = object.geometry;
          existing.attributes = existing.attributes || object.attributes;
          existing.hazardType = existing.hazardType || object.attributes?.type || object.type;
        }
      }
    }
  } catch (err) {
    log('could not read legacy permanent hazards', err);
  }
  return hazards;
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
