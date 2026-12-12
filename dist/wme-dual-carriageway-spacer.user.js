// ==UserScript==
// @name         WME Dual Carriageway Spacer
// @namespace    wme.dual.carriageway.spacer
// @version      1.13.03
// @description  Sidebar tool: pushes the two carriageways of a dual road apart (or together) until the gap between them is exactly N metres (default 16), moving every connected road along with them.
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
      log("could not read saved settings", err);
    }
  }
  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    } catch (err) {
      log("could not save settings", err);
    }
  }
  var SCRIPT_ID, SCRIPT_NAME, STORAGE_KEY, DEFAULTS, EARTH_RADIUS_M, MAX_PLAUSIBLE_GAP_M, MIN_TARGET_M, MAX_TARGET_M, state, log;
  var init_config = __esm({
    "scripts/wme-dual-carriageway-spacer/src/config.js"() {
      SCRIPT_ID = "wme-dual-carriageway-spacer";
      SCRIPT_NAME = "WME Dual Carriageway Spacer";
      STORAGE_KEY = "WME_DCSpacer";
      DEFAULTS = { gap: 16, widenOnly: false, keepRoundabout: true };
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
        lastSelectionKey: ""
      };
      log = (...args) => console.log(`${SCRIPT_NAME}:`, ...args);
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
      log("getAll fallback failed", err);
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
  function orderChain(comp, segs, nodeSegs) {
    const nodeIds = /* @__PURE__ */ new Set();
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
      return { error: "A carriageway forms a loop or has a gap in the selection - select one continuous line per direction." };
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
    if (comps.length !== 2) {
      return {
        error: comps.length < 2 ? "The selection forms ONE connected line: either only one carriageway is selected, or a road joining the two directions is selected too. Select both carriageways but NOT the roads joining them." : `Found ${comps.length} separate lines - select exactly two (one per direction).`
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
  var init_segments = __esm({
    "scripts/wme-dual-carriageway-spacer/src/segments.js"() {
      init_sdk();
    }
  });

  // scripts/wme-dual-carriageway-spacer/src/actions.js
  function compassName(bearing) {
    return COMPASS[Math.round((bearing % 360 + 360) % 360 / 45) % 8];
  }
  function planShift(ids, target, widenOnly, mode = "both") {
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
    return { chains, proj, stats, newLL, sides, weights, mode: chosen };
  }
  function fail(message) {
    return { ok: false, message };
  }
  function runShift(ids, target, widenOnly, keepRoundabout = true, mode = "both") {
    if (!Number.isFinite(target) || target < MIN_TARGET_M || target > MAX_TARGET_M) {
      return fail(`Target gap must be between ${MIN_TARGET_M} and ${MAX_TARGET_M} metres.`);
    }
    if (editingFlag("isEditingAllowed") === false) return fail("Editing is not allowed right now (login, area or save mode).");
    if (editingFlag("isPracticeModeOn") === true) return fail("Not available in practice mode.");
    if (editingFlag("isSnapshotModeOn") === true) return fail("Not available in snapshot mode.");
    const plan = planShift(ids, target, widenOnly, mode);
    if (plan.error) return fail(plan.error);
    const selected = new Set(ids);
    const fixedNodes = /* @__PURE__ */ new Set();
    if (keepRoundabout) {
      const rb = findRoundaboutNodes(plan.chains.filter((c, ci) => plan.newLL[ci]), selected);
      if (rb.missing !== null) {
        return fail(`Connected segment ${rb.missing} is not loaded yet - pan or zoom slightly and try again.`);
      }
      for (const nid of rb.fixed) fixedNodes.add(nid);
    }
    const nodeNew = /* @__PURE__ */ new Map();
    plan.chains.forEach((chain, ci) => {
      chain.nodeIdx.forEach((idx, nid) => {
        if (plan.newLL[ci] && !fixedNodes.has(nid)) nodeNew.set(nid, plan.newLL[ci][idx]);
      });
    });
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
    return {
      ok: true,
      message: `Done: gap was ${s.min.toFixed(1)}\u2013${s.max.toFixed(1)} m (avg ${s.avg.toFixed(1)}) \u2192 ${widenOnly ? "at least " : ""}${target} m. ${nodeNew.size} nodes moved, ${ids.length} segments reshaped, ${affected.size} connected road(s) adjusted.` + (fixedNodes.size ? ` ${fixedNodes.size} roundabout connection node(s) left in place - adjust them by hand.` : "") + (plan.mode !== "both" ? ` Only the road on the ${plan.sides[plan.mode].label} side was moved; the other road was left untouched.` : "")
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
      log("getSelection failed", err);
    }
    return [];
  }
  function updateModeOptions(plan, ids) {
    const key = ids.slice().sort((a, b) => a - b).join(",");
    if (key !== state.lastSelectionKey) {
      state.lastSelectionKey = key;
      state.ui.mode.value = "both";
    }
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
    if (!ids.length) {
      updateModeOptions(null, ids);
      setStatus("Select all segments of BOTH carriageways (Shift+click), without the connecting roads.", "info");
      return;
    }
    const plan = planShift(ids, parseFloat(state.ui.gap.value) || state.settings.gap, state.ui.widenOnly.checked);
    if (plan.error) {
      updateModeOptions(null, ids);
      setStatus(plan.error, "error");
      return;
    }
    updateModeOptions(plan, ids);
    const mode = state.ui.mode.value;
    const moving = mode === "both" ? plan.chains : [plan.chains[plan.sides[mode].idx]];
    const s = plan.stats;
    let rbNote = "";
    if (state.ui.keepRb.checked) {
      const rb = findRoundaboutNodes(moving, new Set(ids));
      if (rb.fixed.size) rbNote = ` ${rb.fixed.size} roundabout connection(s) will stay in place.`;
    }
    const modeNote = mode === "both" ? "" : ` Only the road on the ${plan.sides[mode].label} side will move.`;
    setStatus(
      `${ids.length} segments selected. Current gap: min ${s.min.toFixed(1)} m \xB7 avg ${s.avg.toFixed(1)} m \xB7 max ${s.max.toFixed(1)} m.${modeNote}${rbNote}`,
      "info"
    );
  }
  function onApplyClick() {
    const ids = currentSelectionIds();
    if (!ids.length) {
      setStatus("Select all segments of BOTH carriageways first.", "error");
      return;
    }
    const target = parseFloat(state.ui.gap.value);
    state.settings.gap = Number.isFinite(target) ? target : state.settings.gap;
    state.settings.widenOnly = state.ui.widenOnly.checked;
    state.settings.keepRoundabout = state.ui.keepRb.checked;
    saveSettings();
    const result = runShift(ids, target, state.settings.widenOnly, state.settings.keepRoundabout, state.ui.mode.value);
    setStatus(result.message, result.ok ? "ok" : "error");
    log(result.message);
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
          Select every segment of both directions of the road, then press the button. Both sides are pushed apart
          (perpendicular to the road) until the gap equals the value below. Connected roads follow.
        </p>
        <div style="margin-bottom:6px;">
          <label for="dcs-gap" style="font-weight:bold;">Gap between carriageways (m)</label><br>
          <input id="dcs-gap" type="number" min="${MIN_TARGET_M}" max="${MAX_TARGET_M}" step="0.5"
                 style="width:80px;padding:2px 4px;" value="${state.settings.gap}">
        </div>
        <div style="margin-bottom:6px;">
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
        <button id="dcs-apply" type="button" class="btn btn-primary btn-sm">Set gap</button>
        <div id="dcs-status" style="margin-top:10px;font-size:12px;line-height:1.4;"></div>
      </div>`;
    await W.userscripts.waitForElementConnected(tabPane);
    state.ui = {
      gap: tabPane.querySelector("#dcs-gap"),
      mode: tabPane.querySelector("#dcs-mode"),
      widenOnly: tabPane.querySelector("#dcs-widen-only"),
      keepRb: tabPane.querySelector("#dcs-keep-rb"),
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
    state.ui.apply.addEventListener("click", onApplyClick);
    state.ui.gap.addEventListener("change", refreshStatus);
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
        scriptName: SCRIPT_NAME,
        mode: "async"
      });
      try {
        const plus = typeof initWmeSdkPlus === "function" ? await initWmeSdkPlus(wmeSdk, { hooks: ["Editing.Transactions"] }) : null;
        if (plus) state.sdk = plus;
      } catch (err) {
        log("wme-sdk-plus unavailable - edits will be separate undo steps", err);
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
