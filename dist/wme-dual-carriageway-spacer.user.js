// ==UserScript==
// @name         WME Dual Carriageway Spacer
// @namespace    wme.dual.carriageway.spacer
// @version      1.14.01
// @description  Sidebar tool: adjusts the gap between two carriageways or independently spaces four parallel roads, moving connected roads along with them.
// @author       Boosh
// @include      /^https:\/\/(www|beta)\.waze\.com\/(?!user\/)(.{2,6}\/)?editor\/?.*$/
// @exclude      https://www.waze.com/editor/sdk/*
// @exclude      https://beta.waze.com/editor/sdk/*
// @updateURL    https://gist.githubusercontent.com/1boosh/2229e6be9ae77bc5ec2748243a487b7d/raw/wme-dual-carriageway-spacer.user.js
// @downloadURL  https://gist.githubusercontent.com/1boosh/2229e6be9ae77bc5ec2748243a487b7d/raw/wme-dual-carriageway-spacer.user.js
// @grant        unsafeWindow
// @require      https://cdn.jsdelivr.net/gh/TheEditorX/wme-sdk-plus@0b212bcaddf3e7983b28b220d120e0dd687a74d1/wme-sdk-plus.js
// @license      MIT
// ==/UserScript==

(() => {
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __esm = (fn, res, err) => function __init() {
    if (err) throw err[0];
    try {
      return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
    } catch (e) {
      throw err = [e], e;
    }
  };
  var __commonJS = (cb, mod) => function __require() {
    try {
      return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
    } catch (e) {
      throw mod = 0, e;
    }
  };

  // scripts/wme-dual-carriageway-spacer/src/config.js
  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) state.settings = { ...DEFAULTS, ...JSON.parse(raw) };
    } catch (err) {
      log2("could not read saved settings", err);
    }
  }
  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    } catch (err) {
      log2("could not save settings", err);
    }
  }
  var SCRIPT_ID, SCRIPT_NAME, STORAGE_KEY, DEFAULTS, EARTH_RADIUS_M, MAX_PLAUSIBLE_GAP_M, MIN_TARGET_M, MAX_TARGET_M, state, log2;
  var init_config = __esm({
    "scripts/wme-dual-carriageway-spacer/src/config.js"() {
      SCRIPT_ID = "wme-dual-carriageway-spacer";
      SCRIPT_NAME = "WME Dual Carriageway Spacer";
      STORAGE_KEY = "WME_DCSpacer";
      DEFAULTS = { gap: 16, sideGap: 16, widenOnly: false, keepRoundabout: true };
      EARTH_RADIUS_M = 63710088e-1;
      MAX_PLAUSIBLE_GAP_M = 150;
      MIN_TARGET_M = 2;
      MAX_TARGET_M = 100;
      state = {
        sdk: null,
        bootstrapped: false,
        bootstrapping: false,
        settings: { ...DEFAULTS },
        ui: null,
        selectionTimer: null,
        lastSelectionKey: "",
        manualCenterlineLL: null,
        manualCenterlineSelectionKey: null,
        drawingCenterline: false,
        centerlinePointerHandler: null,
        centerlineKeyHandler: null,
        centerlineDrawingId: 0,
        centerlinePendingConversions: 0,
        centerlineOverlay: null,
        centerlineOverlayUpdateId: 0,
        centerlineOverlayTimer: null,
        centerlineFinishRequested: false,
        centerlineSelectionKey: null
      };
      log2 = (...args) => console.log(`${SCRIPT_NAME}:`, ...args);
    }
  });

  // scripts/wme-dual-carriageway-spacer/src/sdk.js
  function stateFlag(prop) {
    try {
      const value = state.sdk?.State?.[prop];
      return typeof value === "function" ? !!value.call(state.sdk.State) : !!value;
    } catch (err) {
      return false;
    }
  }
  function editingFlag(name) {
    try {
      const fn = state.sdk?.Editing?.[name];
      if (typeof fn !== "function") return null;
      return !!fn.call(state.sdk.Editing);
    } catch (err) {
      return null;
    }
  }
  function unsavedCount() {
    try {
      const fn = state.sdk?.Editing?.getUnsavedChangesCount;
      return typeof fn === "function" ? fn.call(state.sdk.Editing) : null;
    } catch (err) {
      return null;
    }
  }
  function getSegment(segmentId) {
    try {
      return state.sdk.DataModel.Segments.getById({ segmentId }) ?? null;
    } catch (err) {
      return null;
    }
  }
  function getNode(nodeId) {
    try {
      return state.sdk.DataModel.Nodes.getById({ nodeId }) ?? null;
    } catch (err) {
      return null;
    }
  }
  function connectedSegmentIds(nodeId) {
    const node = getNode(nodeId);
    if (node && Array.isArray(node.connectedSegmentIds)) return node.connectedSegmentIds.slice();
    try {
      const getAll = state.sdk.DataModel.Segments.getAll;
      if (typeof getAll === "function") {
        return getAll.call(state.sdk.DataModel.Segments).filter((s) => s.fromNodeId === nodeId || s.toNodeId === nodeId).map((s) => s.id);
      }
    } catch (err) {
      log2("getAll fallback failed", err);
    }
    return [];
  }
  function hasGeometryPermission(segmentId) {
    try {
      const check = state.sdk.DataModel.Segments.hasPermissions;
      if (typeof check !== "function") return true;
      try {
        return check.call(state.sdk.DataModel.Segments, { segmentId, permission: "EDIT_GEOMETRY" }) !== false;
      } catch (err) {
        return check.call(state.sdk.DataModel.Segments, { segmentId }) !== false;
      }
    } catch (err) {
      return true;
    }
  }
  function canEditNode(nodeId) {
    try {
      const check = state.sdk.DataModel.Nodes.canEdit;
      if (typeof check !== "function") return true;
      return check.call(state.sdk.DataModel.Nodes, { nodeId }) !== false;
    } catch (err) {
      return true;
    }
  }
  function getPermanentHazards() {
    const hazards = [];
    const api = state.sdk?.DataModel?.PermanentHazards;
    try {
      if (typeof api?.getAll === "function") {
        const all = api.getAll();
        if (Array.isArray(all)) hazards.push(...all);
      } else if (typeof api?.getAllCameras === "function") {
        const cameras = api.getAllCameras();
        if (Array.isArray(cameras)) hazards.push(...cameras.map((h) => ({ ...h, hazardType: h.hazardType || "camera" })));
      }
    } catch (err) {
      log2("could not read permanent hazards", err);
    }
    try {
      if (typeof api?.getAllCameras === "function") {
        const cameras = api.getAllCameras();
        if (Array.isArray(cameras)) {
          for (const camera of cameras) {
            if (!hazards.some((h) => (h.id ?? h.cameraId) === (camera.id ?? camera.cameraId))) {
              hazards.push({ ...camera, hazardType: "camera" });
            }
          }
        }
      }
    } catch (err) {
      log2("could not read permanent hazard cameras", err);
    }
    try {
      const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
      const legacy = page?.W?.model?.permanentHazards?.getObjectArray;
      if (typeof legacy === "function") {
        const objects = page.W.model.permanentHazards.getObjectArray();
        for (const object of objects || []) {
          const id = typeof object.getID === "function" ? object.getID() : object.id;
          let existing = hazards.find(
            (h) => (h.id ?? h.hazardId ?? h.cameraId ?? h.schoolZoneId) === id
          );
          if (!existing) {
            let geometry = object.geometry;
            if (!geometry && typeof object.getGeometry === "function") {
              try {
                geometry = object.getGeometry();
              } catch (err) {
              }
            }
            if (!geometry && typeof object.getAttribute === "function") {
              for (const name of ["geometry", "location", "lonlat", "lonLat", "coordinates"]) {
                try {
                  const value = object.getAttribute(name);
                  if (value) {
                    geometry = value;
                    break;
                  }
                } catch (err) {
                }
              }
            }
            if (geometry?.toArray) {
              geometry = { type: "Point", coordinates: geometry.toArray() };
            }
            existing = {
              id,
              hazardId: id,
              geometry,
              attributes: object.attributes,
              hazardType: object.attributes?.type || object.type,
              _legacyObject: object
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
      log2("could not read legacy permanent hazards", err);
    }
    return hazards;
  }
  function isRoundaboutSegment(seg) {
    return !!seg && seg.junctionId !== null && seg.junctionId !== void 0;
  }
  function findRoundaboutNodes(chains, selected) {
    const fixed = /* @__PURE__ */ new Set();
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
  var init_sdk = __esm({
    "scripts/wme-dual-carriageway-spacer/src/sdk.js"() {
      init_config();
    }
  });

  // scripts/wme-dual-carriageway-spacer/src/geometry.js
  function makeProjector(lon0, lat0) {
    const rad = Math.PI / 180;
    const kx = EARTH_RADIUS_M * rad * Math.cos(lat0 * rad);
    const ky = EARTH_RADIUS_M * rad;
    return {
      toXY: (c) => [(c[0] - lon0) * kx, (c[1] - lat0) * ky],
      toLL: (p) => [lon0 + p[0] / kx, lat0 + p[1] / ky]
    };
  }
  function tangentAt(poly, i) {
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
  function closestPointOnPolyline(p, poly) {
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
  function resamplePolyline(poly, count = 256) {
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
      const target = total * i / (samples - 1);
      let segment = 1;
      while (segment < lengths.length && target > lengths[segment]) segment++;
      segment = Math.min(segment, poly.length - 1);
      const segmentLength = lengths[segment] - lengths[segment - 1];
      const t = segmentLength > 0 ? (target - lengths[segment - 1]) / segmentLength : 0;
      result.push([
        poly[segment - 1][0] + (poly[segment][0] - poly[segment - 1][0]) * t,
        poly[segment - 1][1] + (poly[segment][1] - poly[segment - 1][1]) * t
      ]);
    }
    return result;
  }
  function projectOntoPolyline(point, poly) {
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
      const t = len2 > 0 ? Math.max(0, Math.min(1, ((point[0] - ax) * dx + (point[1] - ay) * dy) / len2)) : 0;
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
      d2: bestD2
    };
  }
  function measureChain(xy, otherXY) {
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
  function shiftedXY(xy, rows, target, widenOnly, weight) {
    return xy.map((p, i) => {
      let delta = (target - rows[i].gap) * weight;
      if (widenOnly && delta < 0) delta = 0;
      const k = delta * rows[i].sign;
      return [p[0] + rows[i].n[0] * k, p[1] + rows[i].n[1] * k];
    });
  }
  var init_geometry = __esm({
    "scripts/wme-dual-carriageway-spacer/src/geometry.js"() {
      init_config();
    }
  });

  // scripts/wme-dual-carriageway-spacer/src/segments.js
  function orderChain(comp, segs, chainLinks) {
    const componentIds = new Set(comp);
    const componentLinks = /* @__PURE__ */ new Map();
    for (const id of comp) {
      const segment = segs.get(id);
      for (const nid of [segment.fromNodeId, segment.toNodeId]) {
        const partner = chainLinks.get(nid)?.get(id);
        if (!componentIds.has(partner)) continue;
        if (!componentLinks.has(nid)) componentLinks.set(nid, /* @__PURE__ */ new Map());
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
      return { error: "A carriageway forms a loop or has a gap in the selection - select one continuous line per direction." };
    }
    const order = [];
    let currentId = endpoints[0].id;
    let currentNode = endpoints[0].nid;
    const orderedIds = /* @__PURE__ */ new Set();
    while (currentId != null && !orderedIds.has(currentId)) {
      if (!componentIds.has(currentId)) {
        return { error: "The selected roads do not form a continuous line." };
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
      return { error: "The selected roads form more than one line or an unsupported loop." };
    }
    const ll = [];
    const nodeIdx = /* @__PURE__ */ new Map();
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
  function buildChains(ids) {
    const segs = /* @__PURE__ */ new Map();
    for (const id of ids) {
      const s = getSegment(id);
      if (!s) return { error: `Segment ${id} is not loaded yet - pan or zoom slightly and try again.` };
      if (s.fromNodeId == null || s.toNodeId == null || s.fromNodeId === s.toNodeId) {
        return { error: `Segment ${id} has an unusual node setup and cannot be handled.` };
      }
      segs.set(id, s);
    }
    const nodeSegs = /* @__PURE__ */ new Map();
    for (const s of segs.values()) {
      for (const nid of [s.fromNodeId, s.toNodeId]) {
        if (!nodeSegs.has(nid)) nodeSegs.set(nid, []);
        nodeSegs.get(nid).push(s.id);
      }
    }
    const chainLinks = /* @__PURE__ */ new Map();
    const linkedSegments = new Map([...segs.keys()].map((id) => [id, /* @__PURE__ */ new Set()]));
    const mergeNodes = /* @__PURE__ */ new Set();
    for (const [nid, attached] of nodeSegs) {
      if (attached.length > 2) mergeNodes.add(nid);
      if (attached.length < 2) continue;
      const origin = segs.get(attached[0]).geometry.coordinates[segs.get(attached[0]).fromNodeId === nid ? 0 : segs.get(attached[0]).geometry.coordinates.length - 1];
      const latScale = Math.cos(origin[1] * Math.PI / 180);
      const directions = /* @__PURE__ */ new Map();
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
        if (!chainLinks.has(nid)) chainLinks.set(nid, /* @__PURE__ */ new Map());
        chainLinks.get(nid).set(a, b);
        chainLinks.get(nid).set(b, a);
        linkedSegments.get(a).add(b);
        linkedSegments.get(b).add(a);
      } else if (attached.length === 2) {
        mergeNodes.add(nid);
      }
    }
    const seen = /* @__PURE__ */ new Set();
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
        error: comps.length < 2 ? "The selection forms ONE connected line: either only one carriageway is selected, or a road joining the two directions is selected too. Select both carriageways but NOT the roads joining them." : `Found ${comps.length} separate lines - select exactly two carriageways or four parallel roads, without connecting roads.`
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
  var init_segments = __esm({
    "scripts/wme-dual-carriageway-spacer/src/segments.js"() {
      init_sdk();
    }
  });

  // scripts/wme-dual-carriageway-spacer/src/actions.js
  function compassName(bearing) {
    return COMPASS[Math.round((bearing % 360 + 360) % 360 / 45) % 8];
  }
  function planShift(ids, target, widenOnly, mode = "both", sideTarget = target, manualCenterlineLL = null) {
    const built = buildChains(ids);
    if (built.error) return built;
    const { chains, mergeNodes = /* @__PURE__ */ new Set() } = built;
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
        const mean = line.reduce((sum2, point) => sum2 + point[0] * lateral[0] + point[1] * lateral[1], 0) / line.length;
        return mean;
      });
      const order = [0, 1, 2, 3].sort((a, b) => lateralPositions[a] - lateralPositions[b]);
      xy = order.map((idx) => xy[idx]);
      const orderedChains = order.map((idx) => chains[idx]);
      const intervals = [];
      for (let i = 0; i < 3; i++) {
        const a = measureChain(xy[i], xy[i + 1]);
        const b = measureChain(xy[i + 1], xy[i]);
        if (!a || !b) return { error: "Could not determine the order or spacing of the four roads; make sure they are parallel and do not overlap." };
        const sharedNodes = [...orderedChains[i].nodeIdx.keys()].filter(
          (nid) => orderedChains[i + 1].nodeIdx.has(nid)
        );
        const sharedA = new Set(sharedNodes.map((nid) => orderedChains[i].nodeIdx.get(nid)));
        const sharedB = new Set(sharedNodes.map((nid) => orderedChains[i + 1].nodeIdx.get(nid)));
        const filterRows = (rows2, line, otherLine, sharedIndices) => rows2.filter((row, index) => {
          if (sharedIndices.has(index)) return false;
          const nearest = closestPointOnPolyline(line[index], otherLine);
          return Math.hypot(line[index][0] - nearest[0], line[index][1] - nearest[1]) > 1;
        });
        let measuredRows = [
          ...filterRows(a, xy[i], xy[i + 1], sharedA),
          ...filterRows(b, xy[i + 1], xy[i], sharedB)
        ];
        if (!measuredRows.length) measuredRows = a.concat(b);
        const gaps2 = measuredRows.map((row) => row.gap);
        const sum2 = gaps2.reduce((total, gap) => total + gap, 0);
        const min2 = Math.min(...gaps2);
        const max2 = Math.max(...gaps2);
        intervals.push({ min: min2, max: max2, avg: sum2 / gaps2.length });
      }
      for (const gap of intervals) {
        if (gap.avg > MAX_PLAUSIBLE_GAP_M) {
          return { error: `Adjacent selected roads are ${gap.avg.toFixed(0)} m apart on average - that does not look like a set of parallel carriageways.` };
        }
      }
      let reference;
      if (manualCenterlineLL && manualCenterlineLL.length >= 2) {
        reference = resamplePolyline(manualCenterlineLL.map(proj.toXY), 256);
      } else {
        const middleLeft = resamplePolyline(xy[1], 256);
        let middleRightRaw = xy[2];
        const directDistance = Math.hypot(xy[1][0][0] - middleRightRaw[0][0], xy[1][0][1] - middleRightRaw[0][1]) + Math.hypot(
          xy[1][xy[1].length - 1][0] - middleRightRaw[middleRightRaw.length - 1][0],
          xy[1][xy[1].length - 1][1] - middleRightRaw[middleRightRaw.length - 1][1]
        );
        const reversedDistance = Math.hypot(xy[1][0][0] - middleRightRaw[middleRightRaw.length - 1][0], xy[1][0][1] - middleRightRaw[middleRightRaw.length - 1][1]) + Math.hypot(
          xy[1][xy[1].length - 1][0] - middleRightRaw[0][0],
          xy[1][xy[1].length - 1][1] - middleRightRaw[0][1]
        );
        if (reversedDistance < directDistance) middleRightRaw = middleRightRaw.slice().reverse();
        const middleRight = resamplePolyline(middleRightRaw, 256);
        reference = middleLeft.map((point, i) => [
          (point[0] + middleRight[i][0]) / 2,
          (point[1] + middleRight[i][1]) / 2
        ]);
      }
      if (reference.length < 2) {
        return { error: "The reference centerline is too short. Draw at least two points or use automatic centerline mode." };
      }
      const newLL2 = xy.map((line, chainIndex) => line.map((point) => {
        const projected = projectOntoPolyline(point, reference);
        let normal = projected.normal.slice();
        if (normal[0] * lateral[0] + normal[1] * lateral[1] < 0) {
          normal = [-normal[0], -normal[1]];
        }
        const isLeft = chainIndex < 2;
        const innerDistance = target / 2;
        const targetDistance = chainIndex === 0 || chainIndex === 3 ? innerDistance + sideTarget : innerDistance;
        const desiredSigned = (isLeft ? -1 : 1) * targetDistance;
        let finalSigned = desiredSigned;
        if (widenOnly) {
          const currentSigned = (point[0] - projected.point[0]) * normal[0] + (point[1] - projected.point[1]) * normal[1];
          const currentMagnitude = Math.abs(currentSigned);
          if (chainIndex === 1 || chainIndex === 2) {
            finalSigned = (isLeft ? -1 : 1) * Math.max(innerDistance, currentMagnitude);
          } else {
            const innerLine = chainIndex === 0 ? xy[1] : xy[2];
            const innerPoint = closestPointOnPolyline(point, innerLine);
            const innerProjected = projectOntoPolyline(innerPoint, reference);
            let innerNormal = innerProjected.normal.slice();
            if (innerNormal[0] * lateral[0] + innerNormal[1] * lateral[1] < 0) {
              innerNormal = [-innerNormal[0], -innerNormal[1]];
            }
            const innerCurrentSigned = (innerPoint[0] - innerProjected.point[0]) * innerNormal[0] + (innerPoint[1] - innerProjected.point[1]) * innerNormal[1];
            const innerFinalMagnitude = Math.max(innerDistance, Math.abs(innerCurrentSigned));
            const outerFinalMagnitude = innerFinalMagnitude + Math.max(
              sideTarget,
              Math.abs(currentMagnitude - Math.abs(innerCurrentSigned))
            );
            finalSigned = (isLeft ? -1 : 1) * outerFinalMagnitude;
          }
        }
        return proj.toLL([
          projected.point[0] + normal[0] * finalSigned,
          projected.point[1] + normal[1] * finalSigned
        ]);
      }));
      return {
        chains: orderedChains,
        proj,
        stats: {
          min: Math.min(...intervals.map((gap) => gap.min)),
          max: Math.max(...intervals.map((gap) => gap.max)),
          avg: intervals[1].avg
        },
        intervals,
        newLL: newLL2,
        sides: null,
        weights: null,
        mode: "both",
        chainCount: 4,
        mergeNodes
      };
    }
    const rows = [measureChain(xy[0], xy[1]), measureChain(xy[1], xy[0])];
    if (!rows[0] || !rows[1]) {
      return { error: "Could not tell which side each carriageway is on (do the two lines overlap?)." };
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
        stats
      };
    }
    let ux = 0;
    let uy = 0;
    for (const p of xy[0]) {
      const q = closestPointOnPolyline(p, xy[1]);
      ux += p[0] - q[0];
      uy += p[1] - q[1];
    }
    const b0 = (Math.atan2(ux, uy) * 180 / Math.PI + 360) % 360;
    const bearings = [b0, (b0 + 180) % 360];
    const highIdx = bearings[0] < 180 ? 0 : 1;
    const sides = {
      high: { idx: highIdx, label: compassName(bearings[highIdx]) },
      low: { idx: 1 - highIdx, label: compassName(bearings[1 - highIdx]) }
    };
    const chosen = mode === "high" || mode === "low" ? mode : "both";
    const weights = chosen === "both" ? [0.5, 0.5] : [0, 0];
    if (chosen !== "both") weights[sides[chosen].idx] = 1;
    const newLL = xy.map((p, i) => weights[i] === 0 ? null : shiftedXY(p, rows[i], target, widenOnly, weights[i]).map(proj.toLL));
    return { chains, proj, stats, newLL, sides, weights, mode: chosen, chainCount: 2, mergeNodes };
  }
  function fail(message) {
    return { ok: false, message };
  }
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
      segmentT: bestT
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
          coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t
        ];
      }
    }
    return coords[coords.length - 1].slice();
  }
  function getHazardPoint(hazard) {
    const legacy = hazard._legacyObject;
    let geometry = hazard.geometry || hazard.attributes?.geometry;
    if (!geometry && legacy) {
      if (typeof legacy.getGeometry === "function") {
        try {
          geometry = legacy.getGeometry();
        } catch (err) {
        }
      }
      if (!geometry && typeof legacy.getAttribute === "function") {
        for (const name of ["geometry", "location", "lonlat", "lonLat", "coordinates"]) {
          try {
            const value = legacy.getAttribute(name);
            if (value) {
              geometry = value;
              break;
            }
          } catch (err) {
          }
        }
      }
    }
    if (typeof geometry?.getCoordinates === "function") {
      const coordinates = geometry.getCoordinates();
      if (Array.isArray(coordinates) && typeof coordinates[0] === "number") return coordinates.slice();
      if (Array.isArray(coordinates?.[0]) && typeof coordinates[0][0] === "number") return coordinates[0].slice();
    }
    if (typeof geometry?.getX === "function" && typeof geometry?.getY === "function") {
      return [geometry.getX(), geometry.getY()];
    }
    if (geometry?.type === "Point") return geometry.coordinates?.slice();
    if (geometry?.type === "LineString") return geometry.coordinates?.[0]?.slice();
    if (geometry?.type === "Polygon") return geometry.coordinates?.[0]?.[0]?.slice();
    if (geometry?.type === "MultiPolygon") return geometry.coordinates?.[0]?.[0]?.[0]?.slice();
    if (geometry?.toArray) return geometry.toArray();
    if (Array.isArray(geometry) && typeof geometry[0] === "number") return geometry.slice();
    if (Array.isArray(hazard.coordinates)) return hazard.coordinates.slice();
    if (Array.isArray(hazard.location)) return hazard.location.slice();
    if (hazard.lon != null && hazard.lat != null) return [hazard.lon, hazard.lat];
    if (hazard.longitude != null && hazard.latitude != null) return [hazard.longitude, hazard.latitude];
    return null;
  }
  function translateGeometry(geometry, delta) {
    if (!geometry) return null;
    const translate = (coords) => {
      if (typeof coords[0] === "number") return [coords[0] + delta[0], coords[1] + delta[1]];
      return coords.map(translate);
    };
    return { ...geometry, coordinates: translate(geometry.coordinates) };
  }
  function toGeoJsonGeometry(geometry) {
    if (!geometry) return null;
    if (geometry.type && Array.isArray(geometry.coordinates)) return geometry;
    if (typeof geometry.getCoordinates === "function") {
      const coordinates = geometry.getCoordinates();
      if (typeof geometry.getType === "function") {
        const type = geometry.getType();
        const types = { Point: "Point", LineString: "LineString", Polygon: "Polygon", MultiPolygon: "MultiPolygon", MultiLineString: "MultiLineString" };
        if (types[type]) return { type: types[type], coordinates };
      }
    }
    if (typeof geometry.getX === "function" && typeof geometry.getY === "function") {
      return { type: "Point", coordinates: [geometry.getX(), geometry.getY()] };
    }
    if (geometry.toArray) return { type: "Point", coordinates: geometry.toArray() };
    return null;
  }
  function movePermanentHazard(move, hazardApi) {
    if (typeof hazardApi?.updatePermanentHazard === "function") {
      return hazardApi.updatePermanentHazard({ hazardId: move.id, geometry: move.geometry });
    }
    if (typeof hazardApi?.updateHazard === "function") {
      return hazardApi.updateHazard({ hazardId: move.id, geometry: move.geometry });
    }
    if (move.isSchoolZone && typeof hazardApi?.updateSchoolZone === "function") {
      return hazardApi.updateSchoolZone({ schoolZoneId: move.id, geometry: move.geometry });
    }
    if (!move.isSchoolZone && typeof hazardApi?.updateCamera === "function") {
      return hazardApi.updateCamera({ cameraId: move.id, geometry: move.geometry });
    }
    const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
    const Waze = page?.Waze || (typeof window !== "undefined" ? window.Waze : void 0);
    const legacy = move.hazard._legacyObject;
    if (legacy) {
      const requireWaze = typeof page.require === "function" ? page.require : typeof page.W?.require === "function" ? page.W.require : null;
      if (requireWaze) {
        try {
          const UpdateObject = requireWaze.call(page, "Waze/Action/UpdateObject");
          if (typeof UpdateObject === "function") {
            const action = new UpdateObject(legacy, {
              geoJSONGeometry: move.geometry
            });
            page.W.model.actionManager.add(action);
            return;
          }
        } catch (err) {
          log("generic permanent hazard UpdateObject failed", err);
        }
      }
      const actionNamespaces = [Waze?.Action, page?.W?.Action, page?.Waze?.Action].filter(Boolean);
      for (const namespace of actionNamespaces) {
        const names = Object.keys(namespace).filter(
          (name) => /(?:Update|Set).*(?:Feature|Object|Hazard|Geometry)/i.test(name)
        );
        names.unshift("UpdateFeatureGeometry", "UpdateObjectGeometry", "UpdateObject", "UpdatePermanentHazard");
        for (const name of [...new Set(names)]) {
          const C = namespace[name];
          if (typeof C !== "function") continue;
          const signatures = [
            () => new C(legacy, move.geometry),
            () => new C(legacy, { geometry: move.geometry }),
            () => new C(move.id, move.geometry)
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
      if (typeof legacy.setAttribute === "function") {
        legacy.setAttribute("geometry", move.geometry);
        return;
      }
      legacy.geometry = move.geometry;
      return;
    }
    throw new Error(`Permanent hazard ${move.id} has no SDK or legacy mutation interface.`);
  }
  function runShift(ids, target, widenOnly, keepRoundabout = true, mode = "both", sideTarget = target, manualCenterlineLL = null) {
    if (!Number.isFinite(target) || target < MIN_TARGET_M || target > MAX_TARGET_M) {
      return fail(`Target gap must be between ${MIN_TARGET_M} and ${MAX_TARGET_M} metres.`);
    }
    if (editingFlag("isEditingAllowed") === false) return fail("Editing is not allowed right now (login, area or save mode).");
    if (editingFlag("isPracticeModeOn") === true) return fail("Not available in practice mode.");
    if (editingFlag("isSnapshotModeOn") === true) return fail("Not available in snapshot mode.");
    const plan = planShift(ids, target, widenOnly, mode, sideTarget, manualCenterlineLL);
    if (plan.error) return fail(plan.error);
    if (plan.chainCount === 4 && (!Number.isFinite(sideTarget) || sideTarget < MIN_TARGET_M || sideTarget > MAX_TARGET_M)) {
      return fail(`Side gap must be between ${MIN_TARGET_M} and ${MAX_TARGET_M} metres.`);
    }
    const selected = new Set(ids);
    const fixedNodes = /* @__PURE__ */ new Set();
    for (const nid of plan.mergeNodes || []) fixedNodes.add(nid);
    if (keepRoundabout) {
      const rb = findRoundaboutNodes(plan.chains.filter((c, ci) => plan.newLL[ci]), selected);
      if (rb.missing !== null) {
        return fail(`Connected segment ${rb.missing} is not loaded yet - pan or zoom slightly and try again.`);
      }
      for (const nid of rb.fixed) fixedNodes.add(nid);
    }
    const nodeRefs = /* @__PURE__ */ new Map();
    plan.chains.forEach((chain, ci) => {
      chain.nodeIdx.forEach((idx, nid) => {
        if (!nodeRefs.has(nid)) nodeRefs.set(nid, []);
        nodeRefs.get(nid).push({ ci, idx });
      });
    });
    const nodeNew = /* @__PURE__ */ new Map();
    const resolvedNodes = /* @__PURE__ */ new Map();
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
        const candidates = preferredInner === null ? refs.map(({ ci, idx }) => plan.newLL[ci][idx]) : refs.filter(({ ci }) => ci === preferredInner).map(({ ci, idx }) => plan.newLL[ci][idx]);
        coordinates = candidates.reduce(
          (sum, point) => [sum[0] + point[0] / candidates.length, sum[1] + point[1] / candidates.length],
          [0, 0]
        );
        nodeNew.set(nid, coordinates);
      }
      resolvedNodes.set(nid, coordinates);
    }
    const chainNodeIds = /* @__PURE__ */ new Set();
    for (const chain of plan.chains) for (const nid of chain.nodeIdx.keys()) chainNodeIds.add(nid);
    const affected = /* @__PURE__ */ new Map();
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
        `You cannot edit ${denied.length} of the involved segments (locked or outside your area), so nothing was changed. IDs: ${denied.slice(0, 8).join(", ")}`
      );
    }
    for (const nid of nodeNew.keys()) {
      if (!canEditNode(nid)) return fail(`Node ${nid} cannot be edited, so nothing was changed.`);
    }
    const geoms = /* @__PURE__ */ new Map();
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
        oldXY[1] - nearest.oldProjection.point[1]
      ];
      const movedXY = [
        finalOnRoad[0] + lateralOffset[0],
        finalOnRoad[1] + lateralOffset[1]
      ];
      const delta = [
        movedXY[0] - oldXY[0],
        movedXY[1] - oldXY[1]
      ];
      if (Math.hypot(delta[0], delta[1]) < 0.01) continue;
      let legacyGeometry = hazard.geometry || hazard.attributes?.geometry || hazard._legacyObject?.geometry;
      if (!legacyGeometry && typeof hazard._legacyObject?.getGeometry === "function") {
        try {
          legacyGeometry = hazard._legacyObject.getGeometry();
        } catch (err) {
        }
      }
      const oldGeometry = toGeoJsonGeometry(legacyGeometry);
      const oldAnchor = plan.proj.toLL(oldXY);
      const movedAnchor = plan.proj.toLL([oldXY[0] + delta[0], oldXY[1] + delta[1]]);
      const deltaLL = [movedAnchor[0] - oldAnchor[0], movedAnchor[1] - oldAnchor[1]];
      const translated = oldGeometry ? translateGeometry(oldGeometry, deltaLL) : { type: "Point", coordinates: movedAnchor };
      const rawType = String(hazard.hazardType || hazard.type || hazard.attributes?.type || "").toLowerCase();
      const isSchoolZone = rawType.includes("school") || oldGeometry?.type === "Polygon" || oldGeometry?.type === "MultiPolygon";
      const id = hazard.id ?? hazard.hazardId ?? hazard.cameraId ?? hazard.schoolZoneId;
      if (id == null) continue;
      hazardMoves.push({ hazard, id, geometry: translated, isSchoolZone });
    }
    const description = plan.chainCount === 4 ? `Set four-road gaps to ${target} m center and ${sideTarget} m sides` : `Set carriageway gap to ${target} m`;
    const run = typeof state.sdk.Editing.doActions === "function" ? (fn) => state.sdk.Editing.doActions(fn, description) : (fn) => fn();
    const before = unsavedCount();
    try {
      run(() => {
        for (const [nodeId, coordinates] of nodeNew) {
          state.sdk.DataModel.Nodes.moveNode({ id: nodeId, geometry: { type: "Point", coordinates } });
        }
        for (const [segmentId, coordinates] of geoms) {
          state.sdk.DataModel.Segments.updateSegment({
            segmentId,
            geometry: { type: "LineString", coordinates }
          });
        }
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
      return fail("WME did not register any change, so nothing was moved. Try again once the map settles.");
    }
    const s = plan.stats;
    const completionMessage = plan.chainCount === 4 ? `Done: center gap ${plan.intervals[1].avg.toFixed(1)} m \u2192 ${widenOnly ? "at least " : ""}${target} m; side gaps ${plan.intervals[0].avg.toFixed(1)} / ${plan.intervals[2].avg.toFixed(1)} m \u2192 ${widenOnly ? "at least " : ""}${sideTarget} m. ` : `Done: gap was ${s.min.toFixed(1)}\u2013${s.max.toFixed(1)} m (avg ${s.avg.toFixed(1)}) \u2192 ${widenOnly ? "at least " : ""}${target} m. `;
    return {
      ok: true,
      message: completionMessage + `${nodeNew.size} nodes moved, ${ids.length} segments reshaped, ${affected.size} connected road(s) adjusted.` + (fixedNodes.size ? ` ${fixedNodes.size} roundabout connection node(s) left in place - adjust them by hand.` : "") + (plan.mode !== "both" ? ` Only the road on the ${plan.sides[plan.mode].label} side was moved; the other road was left untouched.` : "")
    };
  }
  var COMPASS;
  var init_actions = __esm({
    "scripts/wme-dual-carriageway-spacer/src/actions.js"() {
      init_config();
      init_geometry();
      init_segments();
      init_sdk();
      COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
    }
  });

  // scripts/wme-dual-carriageway-spacer/src/ui.js
  function setStatus(text, kind) {
    if (!state.ui) return;
    const colors = { info: "#555", ok: "#1b7f3b", error: "#c0392b" };
    state.ui.status.style.color = colors[kind] || colors.info;
    state.ui.status.textContent = text;
  }
  function currentSelectionIds() {
    try {
      const sel = state.sdk.Editing.getSelection();
      if (sel?.objectType === "segment" && sel.ids?.length) return sel.ids.slice();
    } catch (err) {
      log2("getSelection failed", err);
    }
    return [];
  }
  function updateModeOptions(plan, ids) {
    const key = ids.slice().sort((a, b) => a - b).join(",");
    if (key !== state.lastSelectionKey) {
      state.lastSelectionKey = key;
      state.ui.mode.value = "both";
    }
    state.ui.modeContainer.hidden = plan?.chainCount === 4;
    const [optBoth, optHigh, optLow] = state.ui.mode.options;
    optBoth.text = "Both roads (the change is split between them)";
    if (plan && plan.sides) {
      optHigh.text = `Only the road on the ${plan.sides.high.label} side`;
      optLow.text = `Only the road on the ${plan.sides.low.label} side`;
      optHigh.disabled = false;
      optLow.disabled = false;
    } else {
      optHigh.text = "Only one road (select both roads first)";
      optLow.text = "Only the other road (select both roads first)";
      optHigh.disabled = true;
      optLow.disabled = true;
      state.ui.mode.value = "both";
    }
  }
  function refreshStatus() {
    if (!state.ui) return;
    const ids = currentSelectionIds();
    const selectionKey = ids.slice().sort((a, b) => a - b).join(",");
    if (!state.drawingCenterline && state.manualCenterlineLL && state.manualCenterlineSelectionKey !== selectionKey) {
      state.manualCenterlineLL = null;
      state.manualCenterlineSelectionKey = null;
    }
    if (!ids.length) {
      updateModeOptions(null, ids);
      setStatus("Select every segment of both carriageways or all four parallel roads, without the connecting roads.", "info");
      return;
    }
    const parsedGap = parseFloat(state.ui.gap.value);
    const parsedSideGap = parseFloat(state.ui.sideGap.value);
    const plan = planShift(
      ids,
      Number.isFinite(parsedGap) ? parsedGap : NaN,
      state.ui.widenOnly.checked,
      state.ui.mode.value,
      Number.isFinite(parsedSideGap) ? parsedSideGap : NaN,
      state.manualCenterlineLL
    );
    if (plan.error) {
      updateModeOptions(null, ids);
      setStatus(plan.error, "error");
      return;
    }
    updateModeOptions(plan, ids);
    const mode = state.ui.mode.value;
    const moving = plan.chainCount === 4 || mode === "both" ? plan.chains : [plan.chains[plan.sides[mode].idx]];
    const s = plan.stats;
    let rbNote = "";
    if (state.ui.keepRb.checked) {
      const rb = findRoundaboutNodes(moving, new Set(ids));
      if (rb.fixed.size) rbNote = ` ${rb.fixed.size} roundabout connection(s) will stay in place.`;
    }
    const modeNote = mode === "both" || plan.chainCount === 4 ? "" : ` Only the road on the ${plan.sides[mode].label} side will move.`;
    const centerlineNote = plan.chainCount === 4 ? state.manualCenterlineLL ? ` Reference: drawn centerline (${state.manualCenterlineLL.length} points).` : " Reference: automatic midpoint centerline." : "";
    const gapNote = plan.chainCount === 4 ? ` Current gaps (left to right): ${plan.intervals.map((gap) => gap.avg.toFixed(1)).join(" / ")} m; target center ${parsedGap} m and sides ${parsedSideGap} m.` : ` Current gap: min ${s.min.toFixed(1)} m \xB7 avg ${s.avg.toFixed(1)} m \xB7 max ${s.max.toFixed(1)} m.`;
    setStatus(
      `${ids.length} segments selected.${gapNote}${centerlineNote}${modeNote}${rbNote}`,
      "info"
    );
  }
  function onApplyClick() {
    const ids = currentSelectionIds();
    if (!ids.length) {
      setStatus("Select all segments of both carriageways or all four parallel roads first.", "error");
      return;
    }
    if (state.drawingCenterline) {
      setStatus("Finish or cancel the drawn centerline before applying spacing.", "error");
      return;
    }
    const selectionKey = ids.slice().sort((a, b) => a - b).join(",");
    let manualCenterline = state.manualCenterlineLL;
    if (state.drawingCenterline || manualCenterline && state.manualCenterlineSelectionKey !== selectionKey) {
      manualCenterline = null;
    }
    const target = parseFloat(state.ui.gap.value);
    const sideTarget = parseFloat(state.ui.sideGap.value);
    state.settings.gap = Number.isFinite(target) ? target : state.settings.gap;
    state.settings.sideGap = Number.isFinite(sideTarget) ? sideTarget : state.settings.sideGap;
    state.settings.widenOnly = state.ui.widenOnly.checked;
    state.settings.keepRoundabout = state.ui.keepRb.checked;
    saveSettings();
    const result = runShift(
      ids,
      target,
      state.settings.widenOnly,
      state.settings.keepRoundabout,
      state.ui.mode.value,
      sideTarget,
      manualCenterline
    );
    setStatus(result.message, result.ok ? "ok" : "error");
    log2(result.message);
  }
  function stopDrawingCenterline() {
    state.drawingCenterline = false;
    state.centerlinePendingConversions = 0;
    state.centerlineFinishRequested = false;
    state.centerlineDrawingId++;
    if (state.centerlineOverlayTimer) {
      clearInterval(state.centerlineOverlayTimer);
      state.centerlineOverlayTimer = null;
    }
    if (state.centerlineOverlay) {
      state.centerlineOverlay.remove();
      state.centerlineOverlay = null;
    }
    if (state.centerlinePointerHandler) {
      document.removeEventListener("pointerdown", state.centerlinePointerHandler, true);
      state.centerlinePointerHandler = null;
    }
    if (state.centerlineKeyHandler) {
      document.removeEventListener("keydown", state.centerlineKeyHandler, true);
      state.centerlineKeyHandler = null;
    }
    if (state.ui?.drawCenterline) state.ui.drawCenterline.textContent = "Draw centerline";
  }
  function finishDrawingCenterline(cancel = false) {
    if (!cancel && state.centerlinePendingConversions > 0) {
      state.centerlineFinishRequested = true;
      setStatus("Finishing the centerline: waiting for the last map click to resolve.", "info");
      return;
    }
    stopDrawingCenterline();
    if (cancel) {
      state.manualCenterlineLL = null;
      state.manualCenterlineSelectionKey = null;
      state.centerlineSelectionKey = null;
      setStatus("Centerline drawing cancelled. Automatic midpoint centerline restored.", "info");
      refreshStatus();
      return;
    }
    if (!Array.isArray(state.manualCenterlineLL) || state.manualCenterlineLL.length < 2) {
      state.manualCenterlineLL = null;
      state.manualCenterlineSelectionKey = null;
      state.centerlineSelectionKey = null;
      setStatus("A centerline needs at least two map points.", "error");
      refreshStatus();
      return;
    }
    const ids = currentSelectionIds();
    const selectionKey = ids.slice().sort((a, b) => a - b).join(",");
    if (state.centerlineSelectionKey !== selectionKey) {
      state.manualCenterlineLL = null;
      state.manualCenterlineSelectionKey = null;
      state.centerlineSelectionKey = null;
      setStatus("The road selection changed during centerline drawing. Draw the centerline again.", "error");
      refreshStatus();
      return;
    }
    state.manualCenterlineSelectionKey = selectionKey;
    state.centerlineSelectionKey = null;
    setStatus(`Drawn centerline ready with ${state.manualCenterlineLL.length} points.`, "ok");
    refreshStatus();
  }
  function ensureCenterlineOverlay() {
    if (state.centerlineOverlay?.isConnected) return state.centerlineOverlay;
    const mapElement = document.querySelector(".ol-viewport") || document.querySelector("canvas")?.parentElement || document.querySelector("#map");
    if (!mapElement) return null;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "dcs-centerline-overlay");
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    const rect = mapElement.getBoundingClientRect();
    svg.setAttribute("viewBox", `0 0 ${Math.max(1, rect.width)} ${Math.max(1, rect.height)}`);
    Object.assign(svg.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      pointerEvents: "none",
      zIndex: "1000"
    });
    mapElement.appendChild(svg);
    state.centerlineOverlay = svg;
    return svg;
  }
  async function updateCenterlineOverlay(drawingId) {
    const svg = ensureCenterlineOverlay();
    if (!svg) return;
    const mapElement = svg.parentElement;
    if (mapElement) {
      const rect = mapElement.getBoundingClientRect();
      svg.setAttribute("viewBox", `0 0 ${Math.max(1, rect.width)} ${Math.max(1, rect.height)}`);
    }
    if (!state.drawingCenterline || state.centerlineDrawingId !== drawingId) return;
    if (!state.sdk?.Map?.getMapPixelFromLonLat) return;
    const updateId = ++state.centerlineOverlayUpdateId;
    const pixels = [];
    for (const [lon, lat] of state.manualCenterlineLL) {
      try {
        const pixel = await state.sdk.Map.getMapPixelFromLonLat({ lonLat: { lon, lat } });
        if (state.drawingCenterline && state.centerlineDrawingId === drawingId && pixel && Number.isFinite(pixel.x) && Number.isFinite(pixel.y)) {
          pixels.push({ x: pixel.x, y: pixel.y });
        }
      } catch (err) {
        log2("centerline preview conversion failed", err);
      }
    }
    if (!state.drawingCenterline || state.centerlineDrawingId !== drawingId || state.centerlineOverlayUpdateId !== updateId) return;
    svg.replaceChildren();
    if (pixels.length > 1) {
      const polyline = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      polyline.setAttribute("points", pixels.map((point) => `${point.x},${point.y}`).join(" "));
      polyline.setAttribute("fill", "none");
      polyline.setAttribute("stroke", "#00aaff");
      polyline.setAttribute("stroke-width", "4");
      polyline.setAttribute("stroke-opacity", "0.75");
      polyline.setAttribute("stroke-linecap", "round");
      polyline.setAttribute("stroke-linejoin", "round");
      svg.appendChild(polyline);
    }
    for (const point of pixels) {
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.setAttribute("cx", String(point.x));
      circle.setAttribute("cy", String(point.y));
      circle.setAttribute("r", "5");
      circle.setAttribute("fill", "#00aaff");
      circle.setAttribute("fill-opacity", "0.75");
      circle.setAttribute("stroke", "#ffffff");
      circle.setAttribute("stroke-width", "1.5");
      svg.appendChild(circle);
    }
  }
  function startDrawingCenterline() {
    if (state.drawingCenterline) {
      finishDrawingCenterline(false);
      return;
    }
    state.manualCenterlineLL = [];
    state.manualCenterlineSelectionKey = null;
    const startIds = currentSelectionIds();
    state.centerlineSelectionKey = startIds.slice().sort((a, b) => a - b).join(",");
    state.centerlinePendingConversions = 0;
    state.centerlineFinishRequested = false;
    state.drawingCenterline = true;
    state.centerlineDrawingId++;
    const drawingId = state.centerlineDrawingId;
    let nextPointIndex = 0;
    const pendingPoints = /* @__PURE__ */ new Map();
    if (state.ui?.drawCenterline) state.ui.drawCenterline.textContent = "Finish centerline";
    ensureCenterlineOverlay();
    if (state.centerlineOverlayTimer) clearInterval(state.centerlineOverlayTimer);
    state.centerlineOverlayTimer = setInterval(() => {
      if (state.drawingCenterline) updateCenterlineOverlay(drawingId);
    }, 300);
    state.centerlinePointerHandler = async (event) => {
      if (!state.drawingCenterline || event.target?.closest?.(".dcs-centerline-control")) return;
      const mapElement = document.querySelector(".ol-viewport") || document.querySelector("canvas") || document.querySelector("#map");
      if (!mapElement?.contains(event.target) && event.target !== mapElement) return;
      event.preventDefault();
      event.stopPropagation();
      const pointIndex = nextPointIndex++;
      if (typeof state.sdk?.Map?.getLonLatFromPixel !== "function") {
        setStatus("Map coordinate conversion is unavailable while drawing the centerline.", "error");
        return;
      }
      state.centerlinePendingConversions++;
      try {
        const result = await state.sdk.Map.getLonLatFromPixel({ x: event.clientX, y: event.clientY });
        if (!state.drawingCenterline || state.centerlineDrawingId !== drawingId) return;
        const lon = Number(result?.lon ?? result?.lng);
        const lat = Number(result?.lat);
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) return;
        const point = [lon, lat];
        pendingPoints.set(pointIndex, point);
        state.manualCenterlineLL = [...pendingPoints.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
        updateCenterlineOverlay(drawingId);
        setStatus(`Centerline point ${state.manualCenterlineLL.length} added. Press Enter or Finish to apply.`, "info");
      } catch (err) {
        log2("centerline point conversion failed", err);
        setStatus("Could not convert that map click to a centerline point.", "error");
      } finally {
        if (state.centerlineDrawingId === drawingId) {
          state.centerlinePendingConversions = Math.max(0, state.centerlinePendingConversions - 1);
          if (state.centerlinePendingConversions === 0 && state.centerlineFinishRequested) {
            state.centerlineFinishRequested = false;
            finishDrawingCenterline(false);
          }
        }
      }
    };
    state.centerlineKeyHandler = (event) => {
      if (!state.drawingCenterline) return;
      if (event.key === "Enter") {
        event.preventDefault();
        finishDrawingCenterline(false);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finishDrawingCenterline(true);
      }
    };
    document.addEventListener("pointerdown", state.centerlinePointerHandler, true);
    document.addEventListener("keydown", state.centerlineKeyHandler, true);
    setStatus("Click two or more map locations for the centerline. Press Enter to finish or Esc to cancel.", "info");
  }
  async function initUi() {
    const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
    const W = page?.W || (typeof window !== "undefined" ? window.W : void 0);
    let tab;
    try {
      tab = W.userscripts.registerSidebarTab(SCRIPT_ID);
    } catch (err) {
      console.error(`${SCRIPT_NAME}: could not register sidebar tab`, err);
      return;
    }
    const { tabLabel, tabPane } = tab;
    tabLabel.innerText = "DCS";
    tabLabel.title = "Dual Carriageway Spacer";
    tabPane.innerHTML = `
      <div style="padding:8px 10px;">
        <h4 style="margin:0 0 8px 0;">Dual Carriageway Spacer</h4>
        <p style="margin:0 0 8px 0;font-size:12px;color:#555;">
          Select every segment of both carriageways, or all four parallel roads. For four roads, the center field
          controls the gap between the inner pair and the side field controls each outer-to-inner gap.
        </p>
        <div style="margin-bottom:6px;">
          <label for="dcs-gap" style="font-weight:bold;">Center gap (m)</label><br>
          <input id="dcs-gap" type="number" min="${MIN_TARGET_M}" max="${MAX_TARGET_M}" step="0.5"
                 style="width:80px;padding:2px 4px;" value="${state.settings.gap}">
        </div>
        <div style="margin-bottom:6px;">
          <label for="dcs-side-gap" style="font-weight:bold;">Side gaps (m)</label><br>
          <input id="dcs-side-gap" type="number" min="${MIN_TARGET_M}" max="${MAX_TARGET_M}" step="0.5"
                 style="width:80px;padding:2px 4px;" value="${state.settings.sideGap}">
        </div>
        <div id="dcs-mode-container" style="margin-bottom:6px;">
          <label for="dcs-mode" style="font-weight:bold;">Which road moves</label><br>
          <select id="dcs-mode" style="max-width:100%;padding:2px 4px;">
            <option value="both">Both roads (the change is split between them)</option>
            <option value="high" disabled>Only one road (select both roads first)</option>
            <option value="low" disabled>Only the other road (select both roads first)</option>
          </select>
        </div>
        <div style="margin-bottom:8px;">
          <label style="font-weight:normal;"><input id="dcs-widen-only" type="checkbox"> Only widen (never pull closer)</label><br>
          <label style="font-weight:normal;"><input id="dcs-keep-rb" type="checkbox"> Don't move nodes connected to a roundabout</label>
        </div>
        <div class="dcs-centerline-control" style="margin-bottom:8px;">
          <button id="dcs-draw-centerline" class="dcs-centerline-control btn btn-default btn-xs" type="button">Draw centerline</button>
          <button id="dcs-clear-centerline" class="dcs-centerline-control btn btn-default btn-xs" type="button">Use automatic centerline</button>
        </div>
        <button id="dcs-apply" type="button" class="btn btn-primary btn-sm">Set gap</button>
        <div id="dcs-status" style="margin-top:10px;font-size:12px;line-height:1.4;"></div>
      </div>`;
    await W.userscripts.waitForElementConnected(tabPane);
    state.ui = {
      gap: tabPane.querySelector("#dcs-gap"),
      sideGap: tabPane.querySelector("#dcs-side-gap"),
      mode: tabPane.querySelector("#dcs-mode"),
      modeContainer: tabPane.querySelector("#dcs-mode-container"),
      widenOnly: tabPane.querySelector("#dcs-widen-only"),
      keepRb: tabPane.querySelector("#dcs-keep-rb"),
      drawCenterline: tabPane.querySelector("#dcs-draw-centerline"),
      clearCenterline: tabPane.querySelector("#dcs-clear-centerline"),
      apply: tabPane.querySelector("#dcs-apply"),
      status: tabPane.querySelector("#dcs-status")
    };
    state.ui.widenOnly.checked = !!state.settings.widenOnly;
    state.ui.keepRb.checked = !!state.settings.keepRoundabout;
    state.ui.keepRb.addEventListener("change", () => {
      state.settings.keepRoundabout = state.ui.keepRb.checked;
      saveSettings();
      refreshStatus();
    });
    state.ui.drawCenterline.addEventListener("click", startDrawingCenterline);
    state.ui.clearCenterline.addEventListener("click", () => {
      if (state.drawingCenterline) stopDrawingCenterline();
      state.manualCenterlineLL = null;
      state.manualCenterlineSelectionKey = null;
      state.centerlineSelectionKey = null;
      setStatus("Automatic midpoint centerline restored.", "info");
      refreshStatus();
    });
    state.ui.apply.addEventListener("click", onApplyClick);
    state.ui.gap.addEventListener("change", refreshStatus);
    state.ui.sideGap.addEventListener("change", refreshStatus);
    state.ui.widenOnly.addEventListener("change", refreshStatus);
    state.ui.mode.addEventListener("change", refreshStatus);
    state.sdk.Events.on({
      eventName: "wme-selection-changed",
      eventHandler: () => {
        clearTimeout(state.selectionTimer);
        state.selectionTimer = setTimeout(refreshStatus, 150);
      }
    });
    refreshStatus();
  }
  var init_ui = __esm({
    "scripts/wme-dual-carriageway-spacer/src/ui.js"() {
      init_config();
      init_config();
      init_sdk();
      init_actions();
    }
  });

  // scripts/wme-dual-carriageway-spacer/src/bootstrap.js
  async function bootstrap() {
    if (state.bootstrapped || state.bootstrapping) return;
    state.bootstrapping = true;
    try {
      const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
      const W = page?.W || (typeof window !== "undefined" ? window.W : void 0);
      const userscriptReady = W?.userscripts?.state?.isReady === true;
      if (typeof page.getWmeSdk !== "function") throw new Error("getWmeSdk() was not found.");
      const wmeSdk = page.getWmeSdk({
        scriptId: SCRIPT_ID,
        scriptName: SCRIPT_NAME
      });
      try {
        const plus = typeof initWmeSdkPlus === "function" ? await initWmeSdkPlus(wmeSdk, { hooks: ["Editing.Transactions"] }) : null;
        if (plus) state.sdk = plus;
      } catch (err) {
        log2("wme-sdk-plus unavailable - edits will be separate undo steps", err);
      }
      if (!state.sdk) state.sdk = wmeSdk;
      if (!userscriptReady && !stateFlag("isReady")) {
        await state.sdk.Events.once({ eventName: "wme-ready" });
      }
      loadSettings();
      await initUi();
      state.bootstrapped = true;
    } catch (err) {
      console.error(`${SCRIPT_NAME}: bootstrap failed`, err);
    } finally {
      state.bootstrapping = false;
    }
  }
  function waitForSdk() {
    const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
    const W = page?.W || (typeof window !== "undefined" ? window.W : void 0);
    const ready = W?.userscripts?.state?.isReady === true || stateFlag("isReady");
    if (typeof page.getWmeSdk === "function" && (ready || page.SDK_INITIALIZED)) {
      if (page.SDK_INITIALIZED) {
        page.SDK_INITIALIZED.then(bootstrap).catch((err) => {
          console.error(`${SCRIPT_NAME}: SDK initialization failed`, err);
        });
      } else {
        bootstrap();
      }
      return;
    }
    page.addEventListener?.("wme-ready", () => bootstrap(), { once: true });
    setTimeout(waitForSdk, 500);
  }
  var init_bootstrap = __esm({
    "scripts/wme-dual-carriageway-spacer/src/bootstrap.js"() {
      init_config();
      init_sdk();
      init_ui();
    }
  });

  // scripts/wme-dual-carriageway-spacer/src/main.js
  var require_main = __commonJS({
    "scripts/wme-dual-carriageway-spacer/src/main.js"() {
      init_bootstrap();
      console.log("[WME Dual Carriageway Spacer] Bundle loaded");
      waitForSdk();
    }
  });
  require_main();
})();
