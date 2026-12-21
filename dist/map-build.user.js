// ==UserScript==
// @name         WMEgypt Map Build
// @namespace    WMEgypt.Map.Build
// @version      3.16.3
// @description  Draws the roads that OpenStreetMap has and WME is missing: mark an area, check the count, draw. Nothing is saved automatically.
// @author       WMEgypt Map Build
// @match        https://www.waze.com/*/editor*
// @match        https://www.waze.com/editor*
// @match        https://waze.com/*/editor*
// @match        https://waze.com/editor*
// @updateURL    https://gist.githubusercontent.com/1boosh/75a9c8d1a75f742ed988e69adb13976b/raw/wmegypt-map-build.user.js
// @downloadURL  https://gist.githubusercontent.com/1boosh/75a9c8d1a75f742ed988e69adb13976b/raw/wmegypt-map-build.user.js
// @grant        GM_xmlhttpRequest
// @grant        GM_info
// @grant        unsafeWindow
// @connect      overpass.nextgis.com
// @connect      api.openstreetmap.org
// @connect      overpass.private.coffee
// @connect      maps.mail.ru
// @connect      overpass.osm.ch
// @connect      overpass-api.de
// @run-at       document-idle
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

  // scripts/map-build/src/app.js
  function init() {
    "use strict";
    const SCRIPT_NAME = "WMEgypt Map Build";
    const SCRIPT_ID = "wme-map-build";
    const SCRIPT_VERSION = typeof GM_info !== "undefined" && GM_info?.script?.version || "0.0.0";
    const SETTINGS_KEY = "wmb-panel-v3";
    const AREA_LAYER = "wme-map-build-area";
    const NOT_DRAWN_ROAD_TYPES = /* @__PURE__ */ new Set([5, 9, 10, 16]);
    const WME_DRIVABLE_ROAD_TYPES = [
      { id: 1, label: "Street" },
      { id: 22, label: "Narrow Street" },
      { id: 2, label: "Primary Street" },
      { id: 7, label: "Minor Highway" },
      { id: 6, label: "Major Highway" },
      { id: 3, label: "Freeway" },
      { id: 4, label: "Ramp" },
      { id: 20, label: "Parking Lot Road" },
      { id: 17, label: "Private Road" },
      { id: 8, label: "Off-road / Not maintained" }
    ];
    const ALL_STREETS_ZOOM = 16;
    const CLIP_MIN_PIECE_M = 20;
    const COMPARE_GRID_CELL_DEGREES = 5e-3;
    const CENTER_MATCH_MAX_M = 40;
    const ALONG_ANGLE_COS_MIN = 0.87;
    const INSIDE_COVERED_SHARE = 0.5;
    const NEAR_ALONG_M = 10;
    const NEAR_ALONG_SERVICE_M = 6;
    const NEAR_ALONG_SHARE = 0.3;
    const COVERAGE_CELL_DEG = 2e-4;
    const OUTSIDE_COVERED_SHARE = 0.5;
    const NODE_GAP_PROBLEM_M = 0.3;
    const MIN_LOOP_M = 15;
    const CONTACT_M = 0.1;
    const SAME_PLACE_M = 1;
    const JUNCTION_ZONE_M = 2.5;
    const SPLIT_CLEAR_M = 5;
    const SHORT_SEGMENT_M = 2;
    const NODE_CLEAR_M = 2;
    const MIN_SEPARATE_GAP_M = 6;
    const TOPO = {
      CREATED_SNAP_M: 5,
      // free end of a NEW road -> any road
      EXISTING_DEAD_END_SNAP_M: 3,
      // free end of an EXISTING road -> a NEW road
      CONNECT_EXISTING_DEAD_ENDS: true,
      // only matters when TOUCH_EXISTING_ROADS is on
      NODE_SNAP_M: 2.5,
      // prefer joining a node this close (avoids <2m stubs)
      OVERSHOOT_M: 3.5,
      // how far to push a road end past the target for a T
      CROSS_END_MARGIN_M: 2.5,
      // crossings nearer than this to an end = endpoint junction
      MAX_ITERATIONS: 200
    };
    const JOIN = {
      TRIM_M: 2
      // end-to-end join: cross the target this far before its end
    };
    const END_REACH_M = 10;
    const END_TRIM_M = 8;
    const NODE_KEEP_M = 3;
    const MIN_LEFT_M = 5;
    const MIN_ANGLE_DEG = 25;
    const NO_JOIN_TYPES = /* @__PURE__ */ new Set([5, 9, 10, 15, 16, 18, 19]);
    const EXISTING_END_GAP_M = 1;
    const OLD_POINT_CLEAR_M = 1;
    const BATCH = {
      BASE_ROAD_TYPE: 1,
      // temporary type while connecting (decision D6)
      POINT_EPS_M: 0.35,
      // two points this close are the same point
      // Merge-then-split node join is disabled: corrupted node links in testing (decision D5).
      ALLOW_MERGE_JOIN: false,
      // Per-run opt-in switch read from localStorage ('wmb-touch-existing', off by default).
      // When false, existing WME roads are never split, shortened, or retyped (decision D4).
      get TOUCH_EXISTING_ROADS() {
        try {
          return localStorage.getItem("wmb-touch-existing") === "1";
        } catch (error) {
          return false;
        }
      }
    };
    const USE_INTERNAL_WME_ACTIONS = false;
    const OSM_MAP_API_URL = "https://api.openstreetmap.org/api/0.6/map.json";
    const OSM_MAP_API_MAX_AREA_DEG2 = 25e-4;
    const OSM_MAP_API_TIMEOUT_MS = 8e3;
    const OVERPASS_SERVERS = [
      "https://overpass.private.coffee/api/interpreter",
      "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
      "https://overpass.osm.ch/api/interpreter",
      "https://overpass-api.de/api/interpreter"
    ];
    const OVERPASS_BUILD_TIMEOUT_SECONDS = 25;
    const OVERPASS_BUILD_CLIENT_TIMEOUT_MS = 35e3;
    const OVERPASS_TILE_FALLBACK_TIMEOUT_MS = 25e3;
    const OVERPASS_HEDGE_MS = 1e3;
    const CUSTOM_OVERPASS_HEDGE_MS = 4e3;
    const OVERPASS_MAX_PARALLEL = 3;
    const OSM_CACHE_KEY = "wmb-osm-cache-v1";
    const OSM_CACHE_MAX_AGE_MS = 48 * 60 * 60 * 1e3;
    const OSM_CACHE_PAD_DEG = 8e-4;
    let forceFreshOsm = false;
    let osmCacheAgeMin = null;
    const OFF_SCREEN_MESSAGE = "Move the map until the whole marked area is on screen. WME only knows the roads of the visible map, so anything outside it would look missing and be drawn a second time.";
    let sdk = null;
    let comparisonData = null;
    const createdWmeSegments = /* @__PURE__ */ new Map();
    let selectedBounds = null;
    let selectedRing = null;
    let selectedIsBox = true;
    let batchRunning = false;
    const ui = {
      sdkError: "",
      selecting: false,
      areaError: "",
      extentCheck: false,
      // true once the SDK map extent proved usable
      scanning: false,
      scanToken: 0,
      // raised by every scan; an older scan that answers late is ignored
      scanError: "",
      scanZoom: null,
      scanInfo: null,
      // { seconds, host } of the last OpenStreetMap answer
      apiError: "",
      // validation message for the custom Overpass/NextGIS input
      buildBlock: "",
      offScreenAsked: false,
      // true while the off-screen choice box is shown
      offScreenCount: 0,
      // number of queued roads extending past the screen edge
      offScreenMode: "full",
      // 'full' (default) | 'clip' | 'skip'
      status: "",
      result: null
    };
    const excludedHighways = /* @__PURE__ */ new Set();
    const roadTypeOverrides = /* @__PURE__ */ new Map();
    const skippedOsmIds = /* @__PURE__ */ new Set();
    const drawnOsmIds = /* @__PURE__ */ new Set();
    function log(...args) {
      console.log(`[${SCRIPT_NAME}]`, ...args);
    }
    function sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }
    function safeCall(fn, fallback = "?") {
      try {
        return fn();
      } catch (error) {
        return fallback;
      }
    }
    async function safeAsyncCall(fn, fallback = null) {
      try {
        return await fn();
      } catch (error) {
        return fallback;
      }
    }
    function escapeHtml(value) {
      return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
    }
    function plural(count, word) {
      return `${count} ${word}${count === 1 ? "" : "s"}`;
    }
    function normalizeName(name) {
      return String(name || "").trim().toLowerCase().replace(/\s+/g, " ").replace(/[،,.;:()[\]{}"'`]/g, "");
    }
    function hostOf(url) {
      return safeCall(() => new URL(url).host, String(url || ""));
    }
    function loadSettings() {
      try {
        return JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {};
      } catch (error) {
        return {};
      }
    }
    function saveSettings(patch) {
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...loadSettings(), ...patch }));
      } catch (error) {
      }
    }
    function distanceMeters(lat1, lon1, lat2, lon2) {
      const R = 6371e3;
      const p1 = lat1 * Math.PI / 180;
      const p2 = lat2 * Math.PI / 180;
      const dLat = (lat2 - lat1) * Math.PI / 180;
      const dLon = (lon2 - lon1) * Math.PI / 180;
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
      return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }
    function pointToLineStringDistanceMeters(lat, lon, geometry) {
      const safeLat = Number(lat);
      const safeLon = Number(lon);
      if (!Number.isFinite(safeLat) || !Number.isFinite(safeLon)) return Infinity;
      const coords = Array.isArray(geometry?.coordinates) ? geometry.coordinates : [];
      if (!coords.length) return Infinity;
      const lat0 = safeLat * Math.PI / 180;
      const metersPerDegLat = 111320;
      const metersPerDegLon = 111320 * Math.cos(lat0);
      const px = safeLon * metersPerDegLon;
      const py = safeLat * metersPerDegLat;
      const toXY = (point) => {
        const lon2 = Number(point?.[0]);
        const lat2 = Number(point?.[1]);
        if (!Number.isFinite(lon2) || !Number.isFinite(lat2)) return null;
        return [lon2 * metersPerDegLon, lat2 * metersPerDegLat];
      };
      if (coords.length === 1) {
        const q = toXY(coords[0]);
        return q ? Math.hypot(px - q[0], py - q[1]) : Infinity;
      }
      let best = Infinity;
      for (let i = 1; i < coords.length; i += 1) {
        const a = toXY(coords[i - 1]);
        const b = toXY(coords[i]);
        if (!a || !b) continue;
        const vx = b[0] - a[0];
        const vy = b[1] - a[1];
        const wx = px - a[0];
        const wy = py - a[1];
        const vv = vx * vx + vy * vy;
        const t = vv > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / vv)) : 0;
        const d = Math.hypot(px - (a[0] + t * vx), py - (a[1] + t * vy));
        if (d < best) best = d;
      }
      return best;
    }
    function metersPerDegree(lat) {
      const r = Number(lat) * Math.PI / 180;
      return { x: 111320 * Math.max(0.1, Math.cos(r)), y: 110540 };
    }
    function asLonLat(point) {
      if (!Array.isArray(point) || point.length < 2) return null;
      const lon = Number(point[0]);
      const lat = Number(point[1]);
      return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
    }
    function distanceM(a, b) {
      const p = asLonLat(a);
      const q = asLonLat(b);
      if (!p || !q) return Infinity;
      const m = metersPerDegree((p[1] + q[1]) / 2);
      return Math.hypot((p[0] - q[0]) * m.x, (p[1] - q[1]) * m.y);
    }
    function lineLengthM(coords) {
      let total = 0;
      for (let i = 1; i < (coords?.length || 0); i++) total += distanceM(coords[i - 1], coords[i]);
      return total;
    }
    function geometryBounds(geometry) {
      const coordinates = Array.isArray(geometry?.coordinates) ? geometry.coordinates : [];
      if (coordinates.length < 2) return null;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const point of coordinates) {
        if (!Array.isArray(point) || point.length < 2) continue;
        const x = Number(point[0]);
        const y = Number(point[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
      return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
    }
    function boxesOverlap(a, b, epsilon = 1e-6) {
      return !!a && !!b && a.minX <= b.maxX + epsilon && a.maxX + epsilon >= b.minX && a.minY <= b.maxY + epsilon && a.maxY + epsilon >= b.minY;
    }
    function expandBox(box, meters) {
      if (!box) return null;
      const m = metersPerDegree((box.minY + box.maxY) / 2);
      return {
        minX: box.minX - meters / m.x,
        maxX: box.maxX + meters / m.x,
        minY: box.minY - meters / m.y,
        maxY: box.maxY + meters / m.y
      };
    }
    function pointBox(point, meters) {
      const p = asLonLat(point);
      return p ? expandBox({ minX: p[0], maxX: p[0], minY: p[1], maxY: p[1] }, meters) : null;
    }
    function pointInside(lat, lon, bounds) {
      return lat >= bounds.south && lat <= bounds.north && lon >= bounds.west && lon <= bounds.east;
    }
    function fmtPoint(p) {
      const q = asLonLat(p);
      return q ? `${q[1].toFixed(6)}, ${q[0].toFixed(6)}` : "?";
    }
    function closestPointOnLineSegmentMeters(point, a, b) {
      if (!Array.isArray(point) || !Array.isArray(a) || !Array.isArray(b)) return null;
      const lat = (Number(point[1]) + Number(a[1]) + Number(b[1])) / 3 * Math.PI / 180;
      const mLon = 111320 * Math.max(0.1, Math.cos(lat));
      const mLat = 110540;
      const px = Number(point[0]) * mLon, py = Number(point[1]) * mLat;
      const ax = Number(a[0]) * mLon, ay = Number(a[1]) * mLat;
      const bx = Number(b[0]) * mLon, by = Number(b[1]) * mLat;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const qx = ax + t * dx, qy = ay + t * dy;
      return {
        coordinates: [qx / mLon, qy / mLat],
        distanceSquaredMeters: (px - qx) * (px - qx) + (py - qy) * (py - qy),
        t
      };
    }
    function nearestPointOnLine(point, coords) {
      if (!Array.isArray(coords) || coords.length < 2) return null;
      let best = null;
      for (let i = 0; i < coords.length - 1; i++) {
        const c = closestPointOnLineSegmentMeters(point, coords[i], coords[i + 1]);
        if (!c) continue;
        const d = Math.sqrt(c.distanceSquaredMeters);
        if (!best || d < best.distance) best = { coordinates: c.coordinates, distance: d, segIndex: i };
      }
      if (best) {
        best.distToStart = distanceM(best.coordinates, coords[0]);
        best.distToEnd = distanceM(best.coordinates, coords[coords.length - 1]);
      }
      return best;
    }
    function findLineIntersectionPoint(a, b, c, d) {
      if (![a, b, c, d].every((p) => Array.isArray(p) && p.length >= 2)) return null;
      const lat = (Number(a[1]) + Number(b[1]) + Number(c[1]) + Number(d[1])) / 4 * Math.PI / 180;
      const mx = 111320 * Math.max(0.1, Math.cos(lat));
      const my = 110540;
      const ax = Number(a[0]) * mx, ay = Number(a[1]) * my;
      const bx = Number(b[0]) * mx, by = Number(b[1]) * my;
      const cx = Number(c[0]) * mx, cy = Number(c[1]) * my;
      const dx = Number(d[0]) * mx, dy = Number(d[1]) * my;
      const rX = bx - ax, rY = by - ay;
      const sX = dx - cx, sY = dy - cy;
      const den = rX * sY - rY * sX;
      if (Math.abs(den) < 1e-9) return null;
      const qX = cx - ax, qY = cy - ay;
      const t = (qX * sY - qY * sX) / den;
      const u = (qX * rY - qY * rX) / den;
      const EPS = 1e-7;
      if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return null;
      return { coordinates: [(ax + t * rX) / mx, (ay + t * rY) / my], t, u };
    }
    function findInteriorCrossing(geomA, geomB, marginM) {
      const a = geomA?.coordinates || [];
      const b = geomB?.coordinates || [];
      if (a.length < 2 || b.length < 2) return null;
      const lenA = lineLengthM(a);
      const lenB = lineLengthM(b);
      let alongA = 0;
      for (let i = 0; i < a.length - 1; i++) {
        const legA = distanceM(a[i], a[i + 1]);
        let alongB = 0;
        for (let j = 0; j < b.length - 1; j++) {
          const legB = distanceM(b[j], b[j + 1]);
          const hit = findLineIntersectionPoint(a[i], a[i + 1], b[j], b[j + 1]);
          if (hit) {
            const pa = alongA + hit.t * legA;
            const pb = alongB + hit.u * legB;
            if (pa > marginM && pa < lenA - marginM && pb > marginM && pb < lenB - marginM) {
              return { coordinates: hit.coordinates };
            }
          }
          alongB += legB;
        }
        alongA += legA;
      }
      return null;
    }
    function pointAlongLineFromEnd(coords, fromStart, distM) {
      if (!Array.isArray(coords) || coords.length < 2) return null;
      const n = coords.length;
      const pts = fromStart ? coords : [...coords].reverse();
      let remaining = Math.max(0, distM);
      for (let i = 0; i < n - 1; i++) {
        const leg = distanceM(pts[i], pts[i + 1]);
        if (leg > 0 && leg >= remaining) {
          const t = remaining / leg;
          const a = asLonLat(pts[i]);
          const b = asLonLat(pts[i + 1]);
          return {
            coordinates: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
            segIndex: fromStart ? i : n - 2 - i
          };
        }
        remaining -= leg;
      }
      return null;
    }
    function lineMidpoint(coords) {
      const p = pointAlongLineFromEnd(coords, true, lineLengthM(coords) / 2);
      return p ? p.coordinates : asLonLat(coords?.[0]);
    }
    function alongPositionM(point, coords) {
      let cumulative = 0;
      let best = null;
      for (let i = 0; i < coords.length - 1; i++) {
        const leg = distanceM(coords[i], coords[i + 1]);
        const c = closestPointOnLineSegmentMeters(point, coords[i], coords[i + 1]);
        if (c) {
          const d = Math.sqrt(c.distanceSquaredMeters);
          if (!best || d < best.d) best = { d, along: cumulative + c.t * leg };
        }
        cumulative += leg;
      }
      return best ? best.along : 0;
    }
    function cleanLineCoords(coords) {
      const pts = (coords || []).map(asLonLat).filter(Boolean);
      if (pts.length < 2) return pts;
      const out = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const isLast = i === pts.length - 1;
        if (distanceM(out[out.length - 1], pts[i]) < 0.2) {
          if (isLast && out.length > 1) out[out.length - 1] = pts[i];
          continue;
        }
        out.push(pts[i]);
      }
      let changed = true;
      while (changed && out.length > 2) {
        changed = false;
        for (let i = 1; i < out.length - 1; i++) {
          const a = out[i - 1];
          const b = out[i];
          const c = out[i + 1];
          const m = metersPerDegree(b[1]);
          const u = [(a[0] - b[0]) * m.x, (a[1] - b[1]) * m.y];
          const v = [(c[0] - b[0]) * m.x, (c[1] - b[1]) * m.y];
          const lu = Math.hypot(u[0], u[1]);
          const lv = Math.hypot(v[0], v[1]);
          if (!lu || !lv || (u[0] * v[0] + u[1] * v[1]) / (lu * lv) > 0.985) {
            out.splice(i, 1);
            changed = true;
            break;
          }
        }
      }
      return out;
    }
    function clipLeg(a, b, bounds) {
      let t0 = 0;
      let t1 = 1;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const checks = [
        [-dx, a[0] - bounds.west],
        [dx, bounds.east - a[0]],
        [-dy, a[1] - bounds.south],
        [dy, bounds.north - a[1]]
      ];
      for (const [p, q] of checks) {
        if (p === 0) {
          if (q < 0) return null;
          continue;
        }
        const r = q / p;
        if (p < 0) {
          if (r > t1) return null;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return null;
          if (r < t1) t1 = r;
        }
      }
      return [t0, t1];
    }
    function clipWayToBounds(way, bounds) {
      const pieces = [];
      let current = null;
      let cuts = 0;
      const pointAt = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const cutId = () => `clip:${way.osmId}:${cuts++}`;
      const close = () => {
        if (current && current.coords.length >= 2) pieces.push(current);
        current = null;
      };
      for (let i = 0; i < way.coords.length - 1; i++) {
        const a = way.coords[i];
        const b = way.coords[i + 1];
        const span = clipLeg(a, b, bounds);
        if (!span || span[1] - span[0] <= 1e-9) {
          close();
          continue;
        }
        const [t0, t1] = span;
        if (t0 > 0) {
          close();
          current = { nodeIds: [cutId()], coords: [pointAt(a, b, t0)] };
        } else if (!current) {
          current = { nodeIds: [way.nodeIds[i]], coords: [a] };
        }
        if (t1 < 1) {
          current.nodeIds.push(cutId());
          current.coords.push(pointAt(a, b, t1));
          close();
        } else {
          current.nodeIds.push(way.nodeIds[i + 1]);
          current.coords.push(b);
        }
      }
      close();
      const whole = pieces.length === 1 && cuts === 0 && pieces[0].nodeIds.length === way.nodeIds.length;
      pieces.forEach((piece) => {
        piece.clipped = !whole;
      });
      return pieces;
    }
    function pointInRing(lon, lat, ring) {
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        if (yi > lat !== yj > lat && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) {
          inside = !inside;
        }
      }
      return inside;
    }
    function legCrossShare(a, b, c, d) {
      const rx = b[0] - a[0], ry = b[1] - a[1];
      const sx = d[0] - c[0], sy = d[1] - c[1];
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-18) return null;
      const qx = c[0] - a[0], qy = c[1] - a[1];
      const t = (qx * sy - qy * sx) / den;
      const u = (qx * ry - qy * rx) / den;
      return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
    }
    function legSpansInRing(a, b, ring) {
      const shares = [0, 1];
      for (let i = 0; i < ring.length; i++) {
        const t = legCrossShare(a, b, ring[i], ring[(i + 1) % ring.length]);
        if (t != null && t > 1e-9 && t < 1 - 1e-9) shares.push(t);
      }
      shares.sort((x, y) => x - y);
      const spans = [];
      for (let i = 0; i < shares.length - 1; i++) {
        const from = shares[i];
        const to = shares[i + 1];
        if (to - from <= 1e-9) continue;
        const mid = (from + to) / 2;
        if (!pointInRing(a[0] + (b[0] - a[0]) * mid, a[1] + (b[1] - a[1]) * mid, ring)) continue;
        const last = spans[spans.length - 1];
        if (last && Math.abs(last[1] - from) <= 1e-9) last[1] = to;
        else spans.push([from, to]);
      }
      return spans;
    }
    function clipWayToRing(way, ring) {
      const pieces = [];
      let current = null;
      let cuts = 0;
      const pointAt = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const cutId = () => `clip:${way.osmId}:${cuts++}`;
      const close = () => {
        if (current && current.coords.length >= 2) pieces.push(current);
        current = null;
      };
      for (let i = 0; i < way.coords.length - 1; i++) {
        const a = way.coords[i];
        const b = way.coords[i + 1];
        const spans = legSpansInRing(a, b, ring);
        if (!spans.length) {
          close();
          continue;
        }
        for (const [from, to] of spans) {
          if (from > 1e-9) {
            close();
            current = { nodeIds: [cutId()], coords: [pointAt(a, b, from)] };
          } else if (!current) {
            current = { nodeIds: [way.nodeIds[i]], coords: [a] };
          }
          if (to < 1 - 1e-9) {
            current.nodeIds.push(cutId());
            current.coords.push(pointAt(a, b, to));
            close();
          } else {
            current.nodeIds.push(way.nodeIds[i + 1]);
            current.coords.push(b);
          }
        }
      }
      close();
      const whole = pieces.length === 1 && cuts === 0 && pieces[0].nodeIds.length === way.nodeIds.length;
      pieces.forEach((piece) => {
        piece.clipped = !whole;
      });
      return pieces;
    }
    function shapeCrossesItself(points) {
      const n = points.length;
      const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      for (let i = 0; i < n; i++) {
        const a = points[i];
        const b = points[(i + 1) % n];
        for (let j = i + 1; j < n; j++) {
          if ((j + 1) % n === i || (i + 1) % n === j) continue;
          const c = points[j];
          const d = points[(j + 1) % n];
          if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
        }
      }
      return false;
    }
    let preferredOverpassServer = null;
    function restorePreferredOverpassServer() {
      const saved = loadSettings().overpass;
      if (OVERPASS_SERVERS.includes(saved)) preferredOverpassServer = saved;
    }
    function normalizeCustomOverpassUrl(raw) {
      const text = String(raw ?? "").trim();
      if (!text) return "";
      if (!text.includes("://")) {
        if (/\s|\//.test(text)) return null;
        return `https://overpass.nextgis.com/${encodeURIComponent(text)}/api/interpreter`;
      }
      let parsed = null;
      try {
        parsed = new URL(text);
      } catch (error) {
        return null;
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
      if (parsed.hostname === "overpass.nextgis.com") {
        const parts = parsed.pathname.split("/").filter(Boolean);
        if (!parts.length) return null;
        if (parts.length === 1) {
          return `https://overpass.nextgis.com/${parts[0]}/api/interpreter`;
        }
      }
      return parsed.toString();
    }
    function getCustomOverpassUrl() {
      return normalizeCustomOverpassUrl(loadSettings().customOverpass) || "";
    }
    function queryOsmMapApi(bounds, signal) {
      const areaDeg2 = (Number(bounds.north) - Number(bounds.south)) * (Number(bounds.east) - Number(bounds.west));
      if (!(areaDeg2 > 0 && areaDeg2 <= OSM_MAP_API_MAX_AREA_DEG2)) {
        return Promise.reject(new Error("Area exceeds fast OSM v0.6 map.json threshold."));
      }
      const bbox = `${bounds.west.toFixed(6)},${bounds.south.toFixed(6)},${bounds.east.toFixed(6)},${bounds.north.toFixed(6)}`;
      const url = `${OSM_MAP_API_URL}?bbox=${bbox}`;
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error("Aborted"));
          return;
        }
        const request = GM_xmlhttpRequest({
          method: "GET",
          url,
          headers: {
            "Accept": "application/json",
            "User-Agent": `WME-Map-Build/${SCRIPT_VERSION} (OpenStreetMap editor helper)`
          },
          timeout: OSM_MAP_API_TIMEOUT_MS,
          anonymous: true,
          onload(response) {
            if (signal?.aborted) return;
            if (response.status < 200 || response.status >= 300) {
              reject(new Error(`OSM v0.6 HTTP ${response.status}`));
              return;
            }
            let json = null;
            try {
              json = JSON.parse(response.responseText);
            } catch (error) {
              reject(new Error("Invalid JSON from OSM v0.6 API."));
              return;
            }
            if (!Array.isArray(json?.elements)) {
              reject(new Error("OSM v0.6 API returned no elements."));
              return;
            }
            resolve({ data: json, server: OSM_MAP_API_URL });
          },
          onerror() {
            if (!signal?.aborted) reject(new Error("Network error contacting OSM v0.6 API."));
          },
          ontimeout() {
            if (!signal?.aborted) reject(new Error("OSM v0.6 API timed out."));
          }
        });
        if (signal?.onAbort) {
          signal.onAbort.push(() => safeCall(() => request.abort(), null));
        }
      });
    }
    function queryOverpassWithFallback(query, label, timeoutMs, signal) {
      const customUrl = getCustomOverpassUrl();
      const preferred = OVERPASS_SERVERS.includes(preferredOverpassServer) ? preferredOverpassServer : null;
      const servers = [...new Set([customUrl, preferred, ...OVERPASS_SERVERS].filter(Boolean))];
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(new Error("Aborted"));
          return;
        }
        const live = /* @__PURE__ */ new Map();
        let next = 0;
        let settled = false;
        let lastError = null;
        let timer = null;
        const abortAll = (keepServer) => {
          clearTimeout(timer);
          for (const [other, request] of live) {
            if (other !== keepServer) safeCall(() => request.abort(), null);
          }
          live.clear();
        };
        if (signal?.onAbort) {
          signal.onAbort.push(() => {
            if (settled) return;
            settled = true;
            abortAll(null);
          });
        }
        const showStatus = () => {
          if (settled || signal?.aborted) return;
          const hosts = [...live.keys()].map(hostOf);
          if (signal?.extraHost) hosts.unshift(signal.extraHost);
          updateStatus(
            `${escapeHtml(label)}<small>${escapeHtml([...new Set(hosts)].join(", "))}</small>`
          );
        };
        const finish = (server, data) => {
          if (settled || signal?.aborted) return;
          settled = true;
          abortAll(server);
          preferredOverpassServer = server;
          if (OVERPASS_SERVERS.includes(server)) {
            saveSettings({ overpass: server });
          }
          resolve({ data, server });
        };
        const fail = (server, error) => {
          if (settled || signal?.aborted) return;
          live.delete(server);
          lastError = error;
          log(`${label} failed:`, hostOf(server), error);
          if (next < servers.length) {
            launch();
          } else if (!live.size) {
            settled = true;
            clearTimeout(timer);
            reject(new Error(
              `${label} failed on all Overpass servers. ` + (lastError?.message || "No Overpass response.")
            ));
          } else {
            showStatus();
          }
        };
        const launch = () => {
          if (settled || signal?.aborted || next >= servers.length) return;
          const server = servers[next++];
          const request = GM_xmlhttpRequest({
            method: "POST",
            url: server,
            data: "data=" + encodeURIComponent(query),
            headers: {
              "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
              "Accept": "application/json,text/plain,*/*",
              "User-Agent": `WME-Map-Build/${SCRIPT_VERSION} (OpenStreetMap/Overpass client)`,
              "Referer": "https://www.waze.com/editor/"
            },
            timeout: timeoutMs,
            anonymous: true,
            onload(response) {
              if (response.status < 200 || response.status >= 300) {
                fail(server, new Error(`Overpass HTTP ${response.status}`));
                return;
              }
              let json = null;
              try {
                json = JSON.parse(response.responseText);
              } catch (error) {
                fail(server, new Error("Invalid JSON returned by Overpass."));
                return;
              }
              if (!Array.isArray(json?.elements)) {
                fail(server, new Error("Overpass answered without any data."));
                return;
              }
              if (/error|timed out|out of memory/i.test(String(json.remark || ""))) {
                fail(server, new Error(`Overpass: ${json.remark}`));
                return;
              }
              finish(server, json);
            },
            onerror() {
              fail(server, new Error("Network error while contacting Overpass."));
            },
            ontimeout() {
              fail(server, new Error("Overpass request timed out."));
            }
          });
          live.set(server, request);
          showStatus();
          const hedgeMs = server === customUrl ? CUSTOM_OVERPASS_HEDGE_MS : OVERPASS_HEDGE_MS;
          clearTimeout(timer);
          timer = setTimeout(() => {
            if (!settled && !signal?.aborted && live.size < OVERPASS_MAX_PARALLEL) launch();
          }, hedgeMs);
        };
        launch();
      });
    }
    function buildOverpassRoadQuery(bounds) {
      return `[out:json][timeout:${OVERPASS_BUILD_TIMEOUT_SECONDS}][maxsize:33554432];
way["highway"]["highway"!~"^(footway|path|steps|pedestrian|cycleway|bridleway|corridor|proposed)$"](${bounds.south},${bounds.west},${bounds.north},${bounds.east});
out geom qt;`;
    }
    function splitBoundsIntoTiles(bounds) {
      const midLat = (Number(bounds.south) + Number(bounds.north)) / 2;
      const midLon = (Number(bounds.west) + Number(bounds.east)) / 2;
      return [
        { south: bounds.south, west: bounds.west, north: midLat, east: midLon },
        { south: bounds.south, west: midLon, north: midLat, east: bounds.east },
        { south: midLat, west: bounds.west, north: bounds.north, east: midLon },
        { south: midLat, west: midLon, north: bounds.north, east: bounds.east }
      ];
    }
    async function queryOverpassRoads(bounds) {
      const fresh = forceFreshOsm;
      forceFreshOsm = false;
      osmCacheAgeMin = null;
      if (!fresh) {
        try {
          const cached = JSON.parse(sessionStorage.getItem(OSM_CACHE_KEY) || "null");
          const b = cached?.bounds;
          const age = Date.now() - Number(cached?.at);
          if (b && Array.isArray(cached.roads) && age >= 0 && age < OSM_CACHE_MAX_AGE_MS && b.south <= bounds.south && b.north >= bounds.north && b.west <= bounds.west && b.east >= bounds.east) {
            osmCacheAgeMin = Math.round(age / 6e4);
            log(`OSM roads taken from the cache: ${cached.roads.length} ways, ${osmCacheAgeMin} min old`);
            return cached.roads;
          }
        } catch (error) {
          log("OSM cache could not be read:", error);
        }
      }
      const padded = {
        south: bounds.south - OSM_CACHE_PAD_DEG,
        north: bounds.north + OSM_CACHE_PAD_DEG,
        west: bounds.west - OSM_CACHE_PAD_DEG,
        east: bounds.east + OSM_CACHE_PAD_DEG
      };
      const roads = await queryOverpassRoadsFresh(padded);
      try {
        sessionStorage.setItem(OSM_CACHE_KEY, JSON.stringify({ at: Date.now(), bounds: padded, roads }));
      } catch (error) {
        log("OSM cache could not be stored:", error);
      }
      return roads;
    }
    async function queryOverpassRoadsFresh(bounds) {
      const customUrl = getCustomOverpassUrl();
      const areaDeg2 = (Number(bounds.north) - Number(bounds.south)) * (Number(bounds.east) - Number(bounds.west));
      const useFastMapApi = !customUrl && areaDeg2 > 0 && areaDeg2 <= OSM_MAP_API_MAX_AREA_DEG2;
      const signal = {
        aborted: false,
        onAbort: [],
        extraHost: useFastMapApi ? hostOf(OSM_MAP_API_URL) : null
      };
      const abortRest = () => {
        if (signal.aborted) return;
        signal.aborted = true;
        for (const fn of signal.onAbort) safeCall(fn, null);
        signal.onAbort = [];
      };
      try {
        const racers = [
          queryOverpassWithFallback(
            buildOverpassRoadQuery(bounds),
            "Reading OpenStreetMap roads...",
            OVERPASS_BUILD_CLIENT_TIMEOUT_MS,
            signal
          )
        ];
        if (useFastMapApi) {
          racers.push(queryOsmMapApi(bounds, signal));
        }
        const result = await Promise.any(racers);
        abortRest();
        preferredOverpassServer = result.server;
        return parseOsmRoads(result.data);
      } catch (aggError) {
        abortRest();
        const fullAreaError = Array.isArray(aggError?.errors) ? aggError.errors[aggError.errors.length - 1] : aggError;
        log("Full-area OSM road query failed; switching to 4 tiles:", fullAreaError);
        const tiles = splitBoundsIntoTiles(bounds);
        const roadMap = /* @__PURE__ */ new Map();
        let tileFailures = 0;
        let lastTileError = fullAreaError;
        for (let index = 0; index < tiles.length; index++) {
          try {
            const result = await queryOverpassWithFallback(
              buildOverpassRoadQuery(tiles[index]),
              `Reading OpenStreetMap roads (tile ${index + 1}/4)...`,
              OVERPASS_TILE_FALLBACK_TIMEOUT_MS
            );
            for (const road of parseOsmRoads(result.data)) {
              const key = String(road.osmId);
              if (!roadMap.has(key)) roadMap.set(key, road);
            }
          } catch (tileError) {
            tileFailures++;
            lastTileError = tileError;
            log(`OSM road tile ${index + 1}/4 failed:`, tileError);
          }
        }
        if (roadMap.size > 0 && tileFailures < tiles.length) {
          return Array.from(roadMap.values());
        }
        throw new Error(
          "Unable to load OSM roads. Full-area query failed and the 4-tile fallback also failed. " + (lastTileError?.message || "")
        );
      }
    }
    function parseOsmRoads(data) {
      const elements = Array.isArray(data?.elements) ? data.elements : [];
      const roads = [];
      const nodeCoords = /* @__PURE__ */ new Map();
      for (const element of elements) {
        if (element?.type !== "node" || element.id == null) continue;
        const lon = Number(element.lon);
        const lat = Number(element.lat);
        if (Number.isFinite(lon) && Number.isFinite(lat)) {
          nodeCoords.set(String(element.id), [lon, lat]);
        }
      }
      for (const element of elements) {
        const tags = element?.tags || {};
        if (element?.type !== "way" || !tags.highway) continue;
        const hw = String(tags.highway).trim().toLowerCase();
        if (hw === "proposed") continue;
        if (NOT_DRAWN_ROAD_TYPES.has(inferWmeRoadType(tags.highway, tags))) continue;
        if (!Array.isArray(element.nodes) || element.nodes.length < 2) continue;
        const nodeIds = element.nodes.map(String);
        let coords = null;
        if (Array.isArray(element.geometry) && element.geometry.length === nodeIds.length) {
          coords = element.geometry.map((point) => [Number(point?.lon), Number(point?.lat)]);
        } else if (nodeCoords.size > 0) {
          coords = nodeIds.map((nid) => nodeCoords.get(nid) || null);
        }
        if (!coords || coords.length < 2) continue;
        if (!coords.every((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))) continue;
        roads.push({
          id: `osm-way-${element.id}`,
          osmId: element.id,
          name: getOsmStreetName(tags),
          streetName: getOsmStreetName(tags),
          cityName: getOsmCityName(tags),
          countryName: getOsmCountryName(tags),
          stateName: getOsmStateName(tags),
          highway: tags.highway || "",
          ref: tags.ref || "",
          lat: null,
          // set by placeRoadsInArea: centre of the part inside the area
          lon: null,
          nodeIds,
          coords,
          tags
        });
      }
      return roads;
    }
    function firstNonEmpty(candidates) {
      for (const value of candidates) {
        const text = String(value ?? "").trim();
        if (text) return text;
      }
      return "";
    }
    function getOsmStreetName(tags) {
      const s = tags || {};
      return firstNonEmpty([s["name:ar"], s.name, s["name:en"], s.ref]);
    }
    function getOsmCityName(tags) {
      const s = tags || {};
      return firstNonEmpty([
        s["addr:city:ar"],
        s["addr:town:ar"],
        s["addr:municipality:ar"],
        s["addr:city"],
        s["addr:town"],
        s["addr:municipality"],
        s["is_in:city:ar"],
        s["is_in:town:ar"],
        s["is_in:city"],
        s["is_in:town"],
        s.city,
        s.town,
        s.municipality
      ]);
    }
    function getOsmCountryName(tags) {
      const s = tags || {};
      return firstNonEmpty([s["addr:country"], s["is_in:country"], s.country]);
    }
    function getOsmStateName(tags) {
      const s = tags || {};
      return firstNonEmpty([s["addr:state"], s["is_in:state"], s.state]);
    }
    async function initSDK() {
      if (document.readyState === "loading") {
        await new Promise((resolve) => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
      }
      const w = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
      const W = w?.W || (typeof window !== "undefined" ? window.W : void 0);
      const userscriptReady = W?.userscripts?.state?.isReady === true;
      for (let i = 0; i < 120; i++) {
        const currentlyReady = (w?.W || W)?.userscripts?.state?.isReady === true;
        const sdkInitialized = !!w.SDK_INITIALIZED;
        if (typeof w.getWmeSdk === "function" && (currentlyReady || userscriptReady || sdkInitialized)) break;
        await sleep(500);
      }
      if (typeof w.getWmeSdk !== "function") throw new Error("getWmeSdk() was not found.");
      if (w.SDK_INITIALIZED) await w.SDK_INITIALIZED;
      if (typeof w.getWmeSdk !== "function") throw new Error("getWmeSdk() was not found.");
      sdk = w.getWmeSdk({
        scriptId: SCRIPT_ID,
        scriptName: SCRIPT_NAME,
        mode: "async"
      });
      const wmeNowReady = (w?.W || W)?.userscripts?.state?.isReady === true;
      if (!wmeNowReady && typeof sdk.Events?.once === "function") {
        await Promise.race([
          sdk.Events.once({ eventName: "wme-ready" }),
          (async () => {
            for (let i = 0; i < 40; i++) {
              await sleep(250);
              const ready = await safeAsyncCall(async () => {
                const initialized = typeof sdk.State?.isInitialized === "function" ? await sdk.State.isInitialized() : true;
                const extent = await sdk.Map.getMapExtent();
                return !!initialized && Array.isArray(extent) && extent.length >= 4;
              }, false);
              if (ready) return;
            }
          })()
        ]);
      }
      const sdkVer = await safeAsyncCall(async () => sdk.getSDKVersion(), "unknown");
      log("WME SDK (async):", sdkVer);
      return sdk;
    }
    async function mapViewportElement() {
      try {
        return typeof sdk?.Map?.getMapViewportElement === "function" ? await sdk.Map.getMapViewportElement() : null;
      } catch (error) {
        return null;
      }
    }
    async function mapRect() {
      const element = await mapViewportElement();
      if (element) {
        const r = element.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          return { left: r.left, top: r.top, width: r.width, height: r.height };
        }
      }
      return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    }
    async function clientToLonLat(clientX, clientY) {
      if (!sdk) return null;
      try {
        const result = await sdk.Map.getLonLatFromPixel({ x: clientX, y: clientY });
        if (!result) return null;
        const lat = Number(result.lat);
        const lon = Number(result.lon ?? result.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
        return { lat, lon };
      } catch (error) {
        log("clientToLonLat error:", error);
        return null;
      }
    }
    async function mapPixelToLonLat(mapX, mapY) {
      if (!sdk) return null;
      try {
        const result = await sdk.Map.getLonLatFromMapPixel({ x: mapX, y: mapY });
        if (!result) return null;
        const lat = Number(result.lat);
        const lon = Number(result.lon ?? result.lng);
        return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
      } catch (error) {
        return null;
      }
    }
    async function lonLatToMapPixel(lon, lat) {
      if (!sdk) return null;
      try {
        const pixel = await sdk.Map.getMapPixelFromLonLat({ lonLat: { lon: Number(lon), lat: Number(lat) } });
        return pixel && Number.isFinite(pixel.x) && Number.isFinite(pixel.y) ? { x: Number(pixel.x), y: Number(pixel.y) } : null;
      } catch (error) {
        return null;
      }
    }
    async function mapExtent() {
      const raw = await safeAsyncCall(async () => sdk.Map.getMapExtent(), null);
      if (!Array.isArray(raw) || raw.length < 4) return null;
      const [west, south, east, north] = raw.map(Number);
      if (![west, south, east, north].every(Number.isFinite)) return null;
      if (Math.abs(west) > 180 || Math.abs(east) > 180 || Math.abs(south) > 90 || Math.abs(north) > 90) return null;
      if (west >= east || south >= north) return null;
      return { west, south, east, north };
    }
    function extentContains(extent, b) {
      const pad = 2e-5;
      return extent.west <= b.west + pad && extent.east >= b.east - pad && extent.south <= b.south + pad && extent.north >= b.north - pad;
    }
    async function areaIsOnScreen() {
      if (!ui.extentCheck || !selectedBounds) return true;
      const extent = await mapExtent();
      return !extent || extentContains(extent, selectedBounds);
    }
    async function validateNodeConnectionsForSegment(realSegments, segmentId, coords) {
      const seg = await safeAsyncCall(async () => realSegments.getById({ segmentId: Number(segmentId) }), null);
      if (!seg) {
        return { ok: false, reason: `Segment ${segmentId} not found in WME data model.` };
      }
      if (!Array.isArray(coords) || coords.length < 2 || coords.some((p) => !p)) {
        return { ok: false, reason: `Segment ${segmentId} has invalid coordinates.` };
      }
      const fromId = segmentEndNodeId(seg, true);
      const toId = segmentEndNodeId(seg, false);
      if (fromId == null || toId == null) {
        return { ok: false, reason: `Segment ${segmentId} is missing an end node id.` };
      }
      if (fromId === toId) {
        return { ok: false, reason: `Segment ${segmentId} connects node ${fromId} to itself.` };
      }
      const fromNode = await getNodeById(fromId);
      const toNode = await getNodeById(toId);
      if (!fromNode || !toNode) {
        return { ok: false, reason: `Segment ${segmentId} has an unloaded end node (${fromId} or ${toId}).` };
      }
      const fromLinks = Array.isArray(fromNode.connectedSegmentIds) ? fromNode.connectedSegmentIds.map(Number) : [];
      const toLinks = Array.isArray(toNode.connectedSegmentIds) ? toNode.connectedSegmentIds.map(Number) : [];
      if (!fromLinks.includes(Number(segmentId)) || !toLinks.includes(Number(segmentId))) {
        return {
          ok: false,
          reason: `End node (${fromId} or ${toId}) does not list segment ${segmentId} in connectedSegmentIds.`
        };
      }
      const snapped = coords.slice();
      const fromPos = asLonLat(fromNode.geometry?.coordinates);
      const toPos = asLonLat(toNode.geometry?.coordinates);
      if (fromPos && distanceM(fromPos, snapped[0]) < 0.5) snapped[0] = fromPos;
      if (toPos && distanceM(toPos, snapped[snapped.length - 1]) < 0.5) snapped[snapped.length - 1] = toPos;
      return { ok: true, coords: snapped };
    }
    function wmeSegments() {
      const real = sdk?.DataModel?.Segments || null;
      if (!real) return null;
      if (wmeSegments.cache?.real === real) return wmeSegments.cache.proxy;
      const proxy = new Proxy({}, {
        get(unused, prop) {
          if (prop === "addSegment") {
            return async (args) => {
              const cleaned = cleanLineCoords(args?.geometry?.coordinates || []);
              if (cleaned.length < 2) {
                throw new Error("Pre-validation blocked addSegment: fewer than 2 valid coordinates.");
              }
              const len = lineLengthM(cleaned);
              if (len < 1.2) {
                throw new Error(`Pre-validation blocked addSegment: segment too short (${len.toFixed(2)} m).`);
              }
              const rt = Number(args?.roadType);
              if (NOT_DRAWN_ROAD_TYPES.has(rt)) {
                throw new Error(`Pre-validation blocked addSegment: pedestrian roadType ${rt} is unsupported (745).`);
              }
              return await real.addSegment({
                ...args,
                geometry: { type: "LineString", coordinates: cleaned }
              });
            };
          }
          if (prop === "updateSegment") {
            return async (args) => {
              if (args?.roadType != null && NOT_DRAWN_ROAD_TYPES.has(Number(args.roadType))) {
                throw new Error(
                  `Pre-validation blocked updateSegment(${args.segmentId}): pedestrian roadType ${args.roadType} causes save error [745].`
                );
              }
              if (args?.geometry) {
                const rawCoords = Array.isArray(args.geometry.coordinates) ? args.geometry.coordinates.map(asLonLat) : [];
                if (rawCoords.length < 2 || rawCoords.some((p) => !p)) {
                  throw new Error(`Pre-validation blocked updateSegment(${args.segmentId}): invalid geometry.`);
                }
                const len = lineLengthM(rawCoords);
                if (len < 1.2) {
                  throw new Error(
                    `Pre-validation blocked updateSegment(${args.segmentId}): resulting length ${len.toFixed(2)} m is too short.`
                  );
                }
                const check = await validateNodeConnectionsForSegment(real, args.segmentId, rawCoords);
                if (!check.ok) {
                  throw new Error(`Pre-validation blocked updateSegment(${args.segmentId}): ${check.reason}`);
                }
                return await real.updateSegment({
                  ...args,
                  geometry: { type: "LineString", coordinates: check.coords }
                });
              }
              return await real.updateSegment(args);
            };
          }
          if (prop === "splitSegment") {
            return async (args) => {
              const segId = Number(args?.segmentId);
              const seg = await liveSegment(segId);
              if (!seg) {
                throw new Error(`Pre-validation blocked splitSegment(${segId}): segment does not exist.`);
              }
              if (!await segmentNodesLoaded(seg)) {
                throw new Error(`Pre-validation blocked splitSegment(${segId}): end nodes not loaded.`);
              }
              const pt = asLonLat(args?.splitPoint?.coordinates);
              const coords = (seg.geometry?.coordinates || []).map(asLonLat).filter(Boolean);
              if (!pt || coords.length < 2) {
                throw new Error(`Pre-validation blocked splitSegment(${segId}): invalid splitPoint.`);
              }
              if (distanceM(pt, coords[0]) < 1.2 || distanceM(pt, coords[coords.length - 1]) < 1.2) {
                throw new Error(`Pre-validation blocked splitSegment(${segId}): splitPoint too close to segment end.`);
              }
              return await real.splitSegment(args);
            };
          }
          if (prop === "addIntersection") {
            return async (args) => {
              const ids = Array.isArray(args?.segmentIds) ? args.segmentIds.map(Number) : [];
              if (ids.length !== 2 || ids[0] === ids[1]) {
                throw new Error("Pre-validation blocked addIntersection: requires two distinct segmentIds.");
              }
              const segA = await liveSegment(ids[0]);
              const segB = await liveSegment(ids[1]);
              if (!segA || !segB) {
                throw new Error(`Pre-validation blocked addIntersection(${ids.join(", ")}): missing segment.`);
              }
              if (!await segmentNodesLoaded(segA) || !await segmentNodesLoaded(segB)) {
                throw new Error(`Pre-validation blocked addIntersection(${ids.join(", ")}): unloaded end nodes.`);
              }
              if (Number(segA.roadType) !== Number(segB.roadType)) {
                throw new Error(
                  `Pre-validation blocked addIntersection(${ids.join(", ")}): mismatched roadTypes (${segA.roadType} vs ${segB.roadType}).`
                );
              }
              return await real.addIntersection(args);
            };
          }
          const value = real[prop];
          return typeof value === "function" ? value.bind(real) : value;
        }
      });
      wmeSegments.cache = { real, proxy };
      return proxy;
    }
    async function liveSegment(id) {
      const n = Number(id);
      if (id == null || !Number.isFinite(n)) return null;
      try {
        const seg = await wmeSegments()?.getById({ segmentId: n });
        if (!seg) return null;
        if (Number(seg.id) > 0 && seg.fromNodeId == null && seg.toNodeId == null) return null;
        return seg;
      } catch (error) {
        return null;
      }
    }
    async function allSegments() {
      try {
        const list = await wmeSegments()?.getAll?.() || [];
        return list.filter((s) => !(Number(s?.id) > 0 && s.fromNodeId == null && s.toNodeId == null));
      } catch (error) {
        return [];
      }
    }
    async function segmentCoords(segmentId) {
      const seg = await liveSegment(segmentId);
      return (seg?.geometry?.coordinates || []).map(asLonLat).filter(Boolean);
    }
    async function getNodeById(nodeId) {
      const nodes = sdk?.DataModel?.Nodes;
      if (!nodes?.getById || nodeId == null || !Number.isFinite(Number(nodeId))) return null;
      try {
        return await nodes.getById({ nodeId: Number(nodeId) });
      } catch (error) {
        return null;
      }
    }
    async function getNodeConnectedSegmentIds(nodeId) {
      const node = await getNodeById(nodeId);
      if (!node) return [];
      return Array.isArray(node.connectedSegmentIds) ? node.connectedSegmentIds.map(Number).filter(Number.isFinite) : [];
    }
    function segmentEndNodeId(segment, atStart) {
      const value = atStart ? segment?.fromNodeId : segment?.toNodeId;
      return value == null || !Number.isFinite(Number(value)) ? null : Number(value);
    }
    async function segmentNodesLoaded(segment) {
      const from = segmentEndNodeId(segment, true);
      const to = segmentEndNodeId(segment, false);
      if (from == null || to == null) return false;
      const [fromNode, toNode] = await Promise.all([getNodeById(from), getNodeById(to)]);
      return !!fromNode && !!toNode;
    }
    function segmentElevation(segment) {
      const value = Number(segment?.elevationLevel ?? segment?.level ?? 0);
      return Number.isFinite(value) ? value : 0;
    }
    function replaceCreatedSegmentId(owner, oldId, newIds) {
      if (!owner) return;
      const current = Array.isArray(owner.segmentIds) ? owner.segmentIds.map(Number).filter(Number.isFinite) : [];
      const replacement = (newIds || []).map(Number).filter(Number.isFinite);
      owner.segmentIds = [...new Set(current.flatMap((id) => id === Number(oldId) ? replacement : [id]))];
      owner.segmentId = owner.segmentIds[0] || null;
    }
    function removeCreatedSegmentId(owner, segmentId) {
      if (!owner) return;
      owner.segmentIds = (owner.segmentIds || []).map(Number).filter((id) => Number.isFinite(id) && id !== Number(segmentId));
      owner.segmentId = owner.segmentIds[0] || null;
    }
    function getCreatedEntries() {
      return Array.from(createdWmeSegments.entries()).map(([key, value]) => ({ key, value })).filter((entry) => Array.isArray(entry.value?.segmentIds) && entry.value.segmentIds.length);
    }
    function getCreatedSegmentIdSet() {
      const result = /* @__PURE__ */ new Set();
      for (const value of createdWmeSegments.values()) {
        for (const id of value?.segmentIds || []) {
          const n = Number(id);
          if (Number.isFinite(n)) result.add(n);
        }
      }
      return result;
    }
    function findCreatedOwner(segmentId) {
      const id = Number(segmentId);
      for (const [key, value] of createdWmeSegments.entries()) {
        if ((value?.segmentIds || []).map(Number).includes(id)) return { key, value };
      }
      return null;
    }
    async function pruneCreatedSegmentIds() {
      for (const value of createdWmeSegments.values()) {
        const candidateIds = [...new Set((value.segmentIds || []).map(Number).filter(Number.isFinite))];
        const liveIds = [];
        for (const id of candidateIds) {
          if (await liveSegment(id)) liveIds.push(id);
        }
        value.segmentIds = liveIds;
        value.segmentId = value.segmentIds[0] || null;
      }
    }
    function getOsmTagsForCreatedKey(key) {
      const osmId = String(key).split("~")[0];
      const items = comparisonData?.roads?.missing || [];
      const item = items.find((x) => String(x?.osm?.osmId) === osmId);
      return item?.osm?.tags || {};
    }
    function isGradeSeparated(segment) {
      if (segmentElevation(segment) !== 0) return true;
      const owner = findCreatedOwner(segment?.id);
      if (!owner) return false;
      const tags = getOsmTagsForCreatedKey(owner.key);
      const truthy = (value) => {
        const s = String(value || "").trim().toLowerCase();
        return !!s && s !== "no" && s !== "0" && s !== "false";
      };
      if (truthy(tags.bridge) || truthy(tags.tunnel)) return true;
      const layer = Number(tags.layer);
      return Number.isFinite(layer) && layer !== 0;
    }
    async function sanitizeSegmentGeometry(segmentId) {
      const id = Number(segmentId);
      if (!getCreatedSegmentIdSet().has(id)) return false;
      const seg = await liveSegment(id);
      const c = seg?.geometry?.coordinates;
      if (!c || c.length < 3) return false;
      const cleaned = cleanLineCoords(c);
      if (cleaned.length < 2 || cleaned.length === c.length) return false;
      try {
        await wmeSegments().updateSegment({
          segmentId: id,
          geometry: { type: "LineString", coordinates: cleaned }
        });
        log("Cleaned segment geometry:", id, `${c.length} -> ${cleaned.length} points`);
        return true;
      } catch (error) {
        log("Segment geometry clean failed:", id, error);
        return false;
      }
    }
    async function splitCreatedSegment(segmentId, point) {
      const segments = wmeSegments();
      const id = Number(segmentId);
      if (typeof segments?.splitSegment !== "function" || !await liveSegment(id)) return null;
      const owner = findCreatedOwner(id);
      try {
        const splitResult = await segments.splitSegment({
          segmentId: id,
          splitPoint: { type: "Point", coordinates: point }
        });
        const pieces = Array.isArray(splitResult) ? splitResult.map(Number).filter(Number.isFinite) : [];
        if (pieces.length < 2) return null;
        if (owner) replaceCreatedSegmentId(owner.value, id, pieces);
        return pieces;
      } catch (error) {
        log("splitSegment refused:", id, error);
        return null;
      }
    }
    function measureRoadInArea(road, ring) {
      const pieces = clipWayToRing(
        { osmId: String(road.osmId), nodeIds: road.nodeIds, coords: road.coords },
        ring
      );
      const fullLength = lineLengthM(road.coords);
      const insideLength = pieces.reduce((sum, piece) => sum + lineLengthM(piece.coords), 0);
      const entire = pieces.length === 1 && !pieces[0].clipped;
      return {
        pieces,
        fullLength,
        insideLength,
        entire,
        belongs: pieces.length > 0 && (entire || insideLength >= CLIP_MIN_PIECE_M)
      };
    }
    function roadRunsOffScreen(road, extent) {
      return !!extent && !road.coords.every((c) => pointInside(c[1], c[0], extent));
    }
    let existingLegIndexCache = null;
    async function getExistingLegIndex() {
      const now = Date.now();
      if (existingLegIndexCache && now - existingLegIndexCache.at < 5e3) {
        return existingLegIndexCache.index;
      }
      const index = /* @__PURE__ */ new Map();
      const segments = await allSegments();
      for (const seg of segments) {
        const c = seg?.geometry?.coordinates;
        if (!Array.isArray(c)) continue;
        for (let i = 0; i < c.length - 1; i++) {
          const a = asLonLat(c[i]);
          const b = asLonLat(c[i + 1]);
          if (!a || !b) continue;
          const minX = Math.floor(Math.min(a[0], b[0]) / COVERAGE_CELL_DEG);
          const maxX = Math.floor(Math.max(a[0], b[0]) / COVERAGE_CELL_DEG);
          const minY = Math.floor(Math.min(a[1], b[1]) / COVERAGE_CELL_DEG);
          const maxY = Math.floor(Math.max(a[1], b[1]) / COVERAGE_CELL_DEG);
          if ((maxX - minX + 1) * (maxY - minY + 1) > 400) continue;
          for (let x = minX; x <= maxX; x++) {
            for (let y = minY; y <= maxY; y++) {
              const key = `${x}:${y}`;
              if (!index.has(key)) index.set(key, []);
              index.get(key).push({ a, b });
            }
          }
        }
      }
      existingLegIndexCache = { at: now, index };
      return index;
    }
    async function wayCoverageByExisting(way) {
      const coords = way?.coords || [];
      const total = lineLengthM(coords);
      if (total <= 0) return 0;
      const index = await getExistingLegIndex();
      const step = Math.max(3, Math.min(10, total / 20));
      let samples = 0;
      let covered = 0;
      for (let d = step / 2; d < total; d += step) {
        const pt = pointAlongLineFromEnd(coords, true, d)?.coordinates;
        const ahead = pointAlongLineFromEnd(coords, true, Math.min(total, d + 1))?.coordinates;
        if (!pt || !ahead) continue;
        const m = metersPerDegree(pt[1]);
        const wv = [(ahead[0] - pt[0]) * m.x, (ahead[1] - pt[1]) * m.y];
        const wl = Math.hypot(wv[0], wv[1]);
        samples++;
        const cx = Math.floor(pt[0] / COVERAGE_CELL_DEG);
        const cy = Math.floor(pt[1] / COVERAGE_CELL_DEG);
        let hit = false;
        for (let dx = -1; dx <= 1 && !hit; dx++) {
          for (let dy = -1; dy <= 1 && !hit; dy++) {
            for (const leg of index.get(`${cx + dx}:${cy + dy}`) || []) {
              const cp = closestPointOnLineSegmentMeters(pt, leg.a, leg.b);
              if (!cp || cp.distanceSquaredMeters > 36) continue;
              const lv = [(leg.b[0] - leg.a[0]) * m.x, (leg.b[1] - leg.a[1]) * m.y];
              const ll = Math.hypot(lv[0], lv[1]);
              if (!wl || !ll || Math.abs((wv[0] * lv[0] + wv[1] * lv[1]) / (wl * ll)) > ALONG_ANGLE_COS_MIN) {
                hit = true;
                break;
              }
            }
          }
        }
        if (hit) covered++;
      }
      return samples ? covered / samples : 0;
    }
    async function insideCoverage(pieces) {
      let covered = 0;
      let total = 0;
      for (const piece of pieces) {
        const length = lineLengthM(piece.coords);
        covered += await wayCoverageByExisting(piece) * length;
        total += length;
      }
      return total > 0 ? covered / total : 0;
    }
    function geometryInside(geometry, bounds) {
      if (!geometry || geometry.type !== "LineString") return false;
      const coords = geometry.coordinates || [];
      return coords.some((point) => {
        if (!Array.isArray(point) || point.length < 2) return false;
        return pointInside(Number(point[1]), Number(point[0]), bounds);
      });
    }
    async function extractWmeRoads(bounds) {
      if (!sdk) throw new Error("WME SDK is not initialized.");
      const [segments, streets] = await Promise.all([
        allSegments(),
        safeAsyncCall(() => sdk.DataModel.Streets.getAll(), [])
      ]);
      const streetMap = /* @__PURE__ */ new Map();
      for (const street of streets || []) {
        if (street && street.id != null) {
          streetMap.set(Number(street.id), street.name || "");
        }
      }
      const roads = [];
      for (const segment of segments) {
        if (!segment) continue;
        const geometry = segment.geometry;
        if (!geometryInside(geometry, bounds)) continue;
        let name = "";
        if (segment.primaryStreetId != null) {
          name = streetMap.get(Number(segment.primaryStreetId)) || "";
        }
        roads.push({
          id: String(segment.id),
          name,
          roadType: segment.roadType,
          length: Number(segment.length) || 0,
          isAtoB: !!segment.isAtoB,
          isBtoA: !!segment.isBtoA,
          isTwoWay: !!segment.isTwoWay,
          geometry
        });
      }
      return roads;
    }
    function placeRoadsInArea(osmRoads, ring) {
      const inside = [];
      let touching = 0;
      let loops = 0;
      for (const road of osmRoads) {
        const area = measureRoadInArea(road, ring);
        if (!area.belongs) {
          touching++;
          continue;
        }
        if (road.nodeIds[0] === road.nodeIds[road.nodeIds.length - 1]) {
          loops++;
          continue;
        }
        let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
        for (const piece of area.pieces) {
          for (const c of piece.coords) {
            minLon = Math.min(minLon, c[0]);
            maxLon = Math.max(maxLon, c[0]);
            minLat = Math.min(minLat, c[1]);
            maxLat = Math.max(maxLat, c[1]);
          }
        }
        road.lon = (minLon + maxLon) / 2;
        road.lat = (minLat + maxLat) / 2;
        road.area = area;
        inside.push(road);
      }
      return { inside, touching, loops };
    }
    function roadDistance(osmRoad, wmeRoad, stopAtMeters = Infinity) {
      const geometry = wmeRoad.geometry;
      if (!geometry || !Array.isArray(geometry.coordinates)) return Infinity;
      let min = Infinity;
      for (const point of geometry.coordinates) {
        if (!Array.isArray(point) || point.length < 2) continue;
        const lon = Number(point[0]);
        const lat = Number(point[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const d = distanceMeters(osmRoad.lat, osmRoad.lon, lat, lon);
        if (d < min) {
          min = d;
          if (min <= stopAtMeters) return min;
        }
      }
      return min;
    }
    function gridKey(lat, lon) {
      return `${Math.floor(Number(lat) / COMPARE_GRID_CELL_DEGREES)}:${Math.floor(Number(lon) / COMPARE_GRID_CELL_DEGREES)}`;
    }
    function getNearbyIndexedItems(index, lat, lon) {
      const baseLat = Math.floor(Number(lat) / COMPARE_GRID_CELL_DEGREES);
      const baseLon = Math.floor(Number(lon) / COMPARE_GRID_CELL_DEGREES);
      const candidates = /* @__PURE__ */ new Set();
      for (let dLat = -1; dLat <= 1; dLat++) {
        for (let dLon = -1; dLon <= 1; dLon++) {
          const bucket = index.get(`${baseLat + dLat}:${baseLon + dLon}`);
          if (!bucket) continue;
          for (const itemIndex of bucket) candidates.add(itemIndex);
        }
      }
      return candidates;
    }
    function compareRoads(wmeRoads, osmRoads) {
      const missing = [];
      const matched = [];
      const index = /* @__PURE__ */ new Map();
      for (let i = 0; i < wmeRoads.length; i++) {
        const coordinates = wmeRoads[i]?.geometry?.coordinates;
        if (!Array.isArray(coordinates)) continue;
        const seenKeys = /* @__PURE__ */ new Set();
        for (const point of coordinates) {
          if (!Array.isArray(point) || point.length < 2) continue;
          const lon = Number(point[0]);
          const lat = Number(point[1]);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
          const key = gridKey(lat, lon);
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          let bucket = index.get(key);
          if (!bucket) {
            bucket = [];
            index.set(key, bucket);
          }
          bucket.push(i);
        }
      }
      for (const osmRoad of osmRoads) {
        let bestMatch = null;
        let bestDistance = Infinity;
        for (const candidateIndex of getNearbyIndexedItems(index, osmRoad.lat, osmRoad.lon)) {
          const wmeRoad = wmeRoads[candidateIndex];
          const d = roadDistance(osmRoad, wmeRoad, CENTER_MATCH_MAX_M);
          if (d < bestDistance) {
            bestDistance = d;
            bestMatch = wmeRoad;
          }
        }
        if (bestMatch && bestDistance <= CENTER_MATCH_MAX_M) {
          const osmName = normalizeName(osmRoad.name);
          const wmeName = normalizeName(bestMatch.name);
          matched.push({
            osm: osmRoad,
            wme: bestMatch,
            distance: bestDistance,
            sameName: !osmName || !wmeName || osmName === wmeName
          });
        } else {
          missing.push({ osm: osmRoad, nearestWME: bestMatch, distance: bestDistance });
        }
      }
      return { missing, matched };
    }
    async function scanArea() {
      if (!sdk || !selectedBounds || !selectedRing || batchRunning) return;
      const token = ++ui.scanToken;
      const bounds = selectedBounds;
      const ring = selectedRing;
      const zoom = await safeAsyncCall(async () => Number(await sdk.Map.getZoomLevel()), null);
      ui.scanning = false;
      ui.scanError = "";
      ui.scanInfo = null;
      ui.buildBlock = "";
      ui.offScreenAsked = false;
      ui.scanZoom = Number.isFinite(zoom) ? zoom : null;
      ui.result = null;
      comparisonData = null;
      skippedOsmIds.clear();
      drawnOsmIds.clear();
      if (!await areaIsOnScreen()) {
        ui.scanError = OFF_SCREEN_MESSAGE;
        render();
        return;
      }
      await pruneCreatedSegmentIds();
      ui.scanning = true;
      updateStatus("Reading WME roads...");
      render();
      try {
        const wmeRoads = await extractWmeRoads(bounds);
        if (token !== ui.scanToken) return;
        const askedAt = Date.now();
        const osmRoads = await queryOverpassRoads(bounds);
        if (token !== ui.scanToken) return;
        ui.scanInfo = {
          seconds: ((Date.now() - askedAt) / 1e3).toFixed(1),
          // 3.8.8: say so when the answer came from the cache (Section 3)
          host: osmCacheAgeMin != null ? `the cache (${osmCacheAgeMin} min old)` : hostOf(preferredOverpassServer)
        };
        updateStatus("Comparing OpenStreetMap with WME...");
        const placed = placeRoadsInArea(osmRoads, ring);
        const compared = compareRoads(wmeRoads, placed.inside);
        existingLegIndexCache = null;
        const missing = [];
        const alongLimitFor = (road) => String(road?.highway || "").trim().toLowerCase() === "service" ? NEAR_ALONG_SERVICE_M : NEAR_ALONG_M;
        const runsAlong = async (pieces, maxDistM = NEAR_ALONG_M) => {
          const maxDistSq = maxDistM * maxDistM;
          const index = await getExistingLegIndex();
          let samples = 0;
          let covered = 0;
          for (const piece of pieces) {
            const length = lineLengthM(piece.coords);
            const step = Math.max(3, Math.min(10, length / 20));
            for (let d = step / 2; d < length; d += step) {
              const pt = pointAlongLineFromEnd(piece.coords, true, d)?.coordinates;
              const ahead = pointAlongLineFromEnd(piece.coords, true, Math.min(length, d + 1))?.coordinates;
              if (!pt || !ahead) continue;
              const m = metersPerDegree(pt[1]);
              const wv = [(ahead[0] - pt[0]) * m.x, (ahead[1] - pt[1]) * m.y];
              const wl = Math.hypot(wv[0], wv[1]);
              const cx = Math.floor(pt[0] / COVERAGE_CELL_DEG);
              const cy = Math.floor(pt[1] / COVERAGE_CELL_DEG);
              let hit = false;
              for (let dx = -1; dx <= 1 && !hit; dx++) {
                for (let dy = -1; dy <= 1 && !hit; dy++) {
                  for (const leg of index.get(`${cx + dx}:${cy + dy}`) || []) {
                    const cp = closestPointOnLineSegmentMeters(pt, leg.a, leg.b);
                    if (!cp || cp.distanceSquaredMeters > maxDistSq) continue;
                    const lv = [(leg.b[0] - leg.a[0]) * m.x, (leg.b[1] - leg.a[1]) * m.y];
                    const ll = Math.hypot(lv[0], lv[1]);
                    if (wl && ll && Math.abs((wv[0] * lv[0] + wv[1] * lv[1]) / (wl * ll)) > ALONG_ANGLE_COS_MIN) {
                      hit = true;
                      break;
                    }
                  }
                }
              }
              samples++;
              if (hit) covered++;
            }
          }
          return samples ? covered / samples : 0;
        };
        const candidates = compared.missing.slice();
        const confirmed = [];
        for (const match of compared.matched) {
          if (await runsAlong(match.osm.area.pieces, alongLimitFor(match.osm)) >= NEAR_ALONG_SHARE) {
            confirmed.push(match);
          } else {
            candidates.push({ osm: match.osm, nearestWME: match.wme, distance: match.distance, nearOnly: true });
          }
        }
        log(`Scan: ${compared.matched.length - confirmed.length} of ${compared.matched.length} roads had a WME point near their centre but no WME road along them; they are checked again as missing.`);
        compared.matched = confirmed;
        for (const item of candidates) {
          if (await insideCoverage(item.osm.area.pieces) >= INSIDE_COVERED_SHARE) {
            compared.matched.push({ osm: item.osm, wme: null, distance: null, sameName: true });
          } else {
            missing.push(item);
          }
        }
        const missingIds = new Set(missing.map((item) => String(item.osm.osmId)));
        const matchById = new Map(compared.matched.map((match) => [String(match.osm.osmId), match]));
        const percent = (share) => `${Math.round(share * 100)}%`;
        const report = [];
        for (const road of osmRoads) {
          const id = String(road.osmId);
          const head = `OSM ${id} "${road.name || "-"}" ${road.highway || "-"}`;
          const area = road.area || measureRoadInArea(road, ring);
          if (!area.belongs) {
            report.push(`${head}: outside the area (${area.insideLength.toFixed(0)} m of ${area.fullLength.toFixed(0)} m inside)`);
            continue;
          }
          if (road.nodeIds[0] === road.nodeIds[road.nodeIds.length - 1]) {
            report.push(`${head}: closed loop, left for the roundabout tool`);
            continue;
          }
          if (missingIds.has(id)) {
            report.push(`${head}: MISSING, offered (${area.insideLength.toFixed(0)} m inside)`);
            continue;
          }
          const match = matchById.get(id);
          if (match?.wme) {
            const alongShare = await runsAlong(area.pieces, alongLimitFor(road));
            report.push(
              `${head}: in WME already: a point of WME ${match.wme.id} is ${Number(match.distance).toFixed(0)} m from its centre and WME roads run along ${percent(alongShare)} of it`
            );
          } else {
            const covShare = await insideCoverage(area.pieces);
            report.push(`${head}: in WME already: ${percent(covShare)} of it runs along existing roads`);
          }
        }
        if (token !== ui.scanToken) return;
        comparisonData = {
          roads: { missing, matched: compared.matched },
          touching: placed.touching,
          loops: placed.loops,
          report
        };
        log("Scan:", {
          osmSeconds: ui.scanInfo.seconds,
          osmServer: ui.scanInfo.host,
          wmeRoads: wmeRoads.length,
          osmRoads: osmRoads.length,
          inArea: placed.inside.length,
          touching: placed.touching,
          loops: placed.loops,
          missing: missing.length
        });
      } catch (error) {
        if (token !== ui.scanToken) return;
        console.error(`[${SCRIPT_NAME}] Scan failed`, error);
        ui.scanError = `OpenStreetMap could not be read: ${error?.message || error} Wait a minute and scan again, or mark a smaller area.`;
      } finally {
        if (token === ui.scanToken) {
          ui.scanning = false;
          updateStatus("");
          render();
        }
      }
    }
    function builtOsmIdSet() {
      const result = /* @__PURE__ */ new Set();
      for (const [key, value] of createdWmeSegments.entries()) {
        if (value?.segmentIds?.length) result.add(String(key).split("~")[0]);
      }
      return result;
    }
    function remainingMissing() {
      if (!comparisonData) return [];
      const built = builtOsmIdSet();
      return comparisonData.roads.missing.filter((item) => {
        const id = String(item.osm.osmId);
        return !built.has(id) && !skippedOsmIds.has(id) && !drawnOsmIds.has(id);
      });
    }
    function highwayOf(item) {
      return String(item?.osm?.highway || "other");
    }
    function getBuildQueue() {
      return remainingMissing().filter((item) => !excludedHighways.has(highwayOf(item)));
    }
    function inferWmeRoadType(highway, tags) {
      const value = String(highway || "").trim().toLowerCase();
      if (value && roadTypeOverrides.has(value)) {
        const override = Number(roadTypeOverrides.get(value));
        if (Number.isFinite(override) && !NOT_DRAWN_ROAD_TYPES.has(override)) {
          return override;
        }
      }
      const map = {
        motorway: 3,
        motorway_link: 4,
        // 3.9.1: one step up the WME ladder per OSM class, as the owner
        // asked: residential = Street, tertiary = Primary Street,
        // secondary = Minor Highway, primary = Major Highway, and
        // everything above that (trunk, motorway) = Freeway, the
        // biggest type WME has. Before: trunk 6, primary 2, tertiary 7.
        trunk: 3,
        trunk_link: 4,
        primary: 6,
        primary_link: 4,
        secondary: 7,
        secondary_link: 4,
        tertiary: 2,
        tertiary_link: 4,
        residential: 1,
        unclassified: 1,
        living_street: 1,
        service: 20,
        track: 8,
        construction: 8,
        path: 5,
        footway: 5,
        cycleway: 5,
        bridleway: 5,
        pedestrian: 9,
        pedestrian_area: 9,
        steps: 16,
        corridor: 9,
        alley: 22,
        ferry: 15,
        rail: 18,
        railway: 18,
        runway: 19,
        taxiway: 19
      };
      return map[value] || 1;
    }
    function parseSpeedLimitKmH(value) {
      if (value == null || String(value).trim() === "") return null;
      const text = String(value).trim().toLowerCase();
      const match = text.match(/(-?\d+(?:[.,]\d+)?)/);
      if (!match) return null;
      const number = Number(match[1].replace(",", "."));
      if (!Number.isFinite(number)) return null;
      if (text.includes("mph")) return Math.round(number * 1.609344);
      if (text.includes("kn")) return Math.round(number * 1.852);
      return Math.round(number);
    }
    function parseLaneCount(value) {
      if (value == null || String(value).trim() === "") return null;
      const match = String(value).match(/\d+(?:[.,]\d+)?/);
      if (!match) return null;
      const number = Number(match[0].replace(",", "."));
      if (!Number.isFinite(number) || number <= 0) return null;
      return Math.max(1, Math.round(number));
    }
    function getPreparedDirection(oneway) {
      const value = String(oneway ?? "").trim().toLowerCase();
      if (value === "yes" || value === "true" || value === "1") return "A_TO_B";
      if (value === "-1") return "B_TO_A";
      return "TWO_WAY";
    }
    function buildLaneInfo(lanes) {
      const n = Number(lanes);
      if (!Number.isFinite(n) || n < 1 || n > 32) return null;
      return { lanesCount: Math.round(n) };
    }
    function batchEdgeSignature(item, network) {
      const edge = network.edges[item.edge];
      const tags = network.ways[edge.wayIndex].tags || {};
      let dir = getPreparedDirection(tags.oneway);
      if (item.reversed && dir !== "TWO_WAY") dir = dir === "A_TO_B" ? "B_TO_A" : "A_TO_B";
      return JSON.stringify([
        inferWmeRoadType(tags.highway, tags),
        dir,
        getOsmStreetName(tags),
        tags.maxspeed || "",
        tags.lanes || "",
        tags.surface || "",
        tags.bridge || "",
        tags.tunnel || "",
        tags.layer || "",
        tags.toll || ""
      ]);
    }
    function isSegmentReversedAgainstWay(coords, wayEdges) {
      const L = lineLengthM(coords);
      if (!wayEdges.length || L <= 0) return false;
      const d = Math.min(1, L / 4);
      const p1 = pointAlongLineFromEnd(coords, true, L / 2 - d)?.coordinates;
      const p2 = pointAlongLineFromEnd(coords, true, L / 2 + d)?.coordinates;
      const mid = lineMidpoint(coords);
      if (!p1 || !p2 || !mid) return false;
      let best = null;
      for (const edge of wayEdges) {
        const near = nearestPointOnLine(mid, edge.coords);
        if (near && (!best || near.distance < best.distance)) best = { distance: near.distance, edge };
      }
      if (!best) return false;
      return alongPositionM(p2, best.edge.coords) < alongPositionM(p1, best.edge.coords);
    }
    function buildBatchSegmentUpdate(tags, reversed) {
      const yes = (v) => ["yes", "true", "1"].includes(String(v || "").toLowerCase());
      const update = { roadType: inferWmeRoadType(tags.highway, tags) };
      let direction = getPreparedDirection(tags.oneway);
      if (reversed && direction !== "TWO_WAY") direction = direction === "A_TO_B" ? "B_TO_A" : "A_TO_B";
      update.direction = direction;
      const base = parseSpeedLimitKmH(tags.maxspeed);
      const fwd = parseSpeedLimitKmH(reversed ? tags["maxspeed:backward"] : tags["maxspeed:forward"]) ?? base;
      const rev = parseSpeedLimitKmH(reversed ? tags["maxspeed:forward"] : tags["maxspeed:backward"]) ?? base;
      if (fwd != null && direction !== "B_TO_A") update.fwdSpeedLimit = fwd;
      if (rev != null && direction !== "A_TO_B") update.revSpeedLimit = rev;
      let fwdLanes = parseLaneCount(reversed ? tags["lanes:backward"] : tags["lanes:forward"]);
      let revLanes = parseLaneCount(reversed ? tags["lanes:forward"] : tags["lanes:backward"]);
      const total = parseLaneCount(tags.lanes);
      if (direction === "A_TO_B" && fwdLanes == null) fwdLanes = total;
      if (direction === "B_TO_A" && revLanes == null) revLanes = total;
      const fwdInfo = direction !== "B_TO_A" ? buildLaneInfo(fwdLanes) : null;
      const revInfo = direction !== "A_TO_B" ? buildLaneInfo(revLanes) : null;
      if (fwdInfo) update.fromLanesInfo = fwdInfo;
      if (revInfo) update.toLanesInfo = revInfo;
      const unpaved = ["unpaved", "dirt", "gravel", "ground", "fine_gravel", "compacted", "sand", "earth"].includes(String(tags.surface || "").toLowerCase());
      const tunnel = yes(tags.tunnel);
      if (unpaved || tunnel) {
        update.flagAttributes = {
          ...unpaved ? { unpaved: true } : {},
          ...tunnel ? { tunnel: true } : {}
        };
      }
      if (yes(tags.toll)) update.hasToll = true;
      const hasLayer = tags.layer != null && String(tags.layer).trim() !== "" && Number.isFinite(Number(tags.layer));
      const elevation = hasLayer ? Math.max(-5, Math.min(9, Math.round(Number(tags.layer)))) : yes(tags.bridge) ? 1 : tunnel ? -1 : 0;
      if (elevation !== 0) update.elevationLevel = elevation;
      return update;
    }
    async function applySegmentUpdateSafely(id, update, stats) {
      const segments = wmeSegments();
      if (typeof segments?.updateSegment !== "function") return;
      const current = await liveSegment(id);
      if (!current) return;
      const currentDirection = current.isTwoWay ? "TWO_WAY" : current.isAtoB ? "A_TO_B" : current.isBtoA ? "B_TO_A" : null;
      if (update.direction && update.direction === currentDirection) delete update.direction;
      if (update.roadType != null && Number(update.roadType) === Number(current.roadType)) delete update.roadType;
      if (!Object.keys(update).length) return;
      try {
        await segments.updateSegment({ segmentId: id, ...update });
        return;
      } catch (error) {
      }
      for (const [key, value] of Object.entries(update)) {
        try {
          await segments.updateSegment({ segmentId: id, [key]: value });
        } catch (error) {
          stats.propertiesFailed++;
          stats.warnings.push(`Segment ${id} ${key}: ${error?.message || error}`);
        }
      }
    }
    const wmeNearbyAddressCache = /* @__PURE__ */ new Map();
    const wmeNearbyAddressPromises = /* @__PURE__ */ new Map();
    async function findNearestWmeAddress(lat, lon) {
      const safeLat = Number(lat);
      const safeLon = Number(lon);
      if (!Number.isFinite(safeLat) || !Number.isFinite(safeLon)) return null;
      const cacheKey = `${safeLat.toFixed(5)},${safeLon.toFixed(5)}`;
      if (wmeNearbyAddressCache.has(cacheKey)) return wmeNearbyAddressCache.get(cacheKey);
      if (wmeNearbyAddressPromises.has(cacheKey)) return wmeNearbyAddressPromises.get(cacheKey);
      const requestPromise = (async () => {
        try {
          const segmentModule = sdk?.DataModel?.Segments;
          if (!segmentModule || typeof segmentModule.getAddress !== "function") return null;
          const candidates = [];
          const segments = await allSegments();
          for (const segment of segments) {
            const distance = pointToLineStringDistanceMeters(safeLat, safeLon, segment?.geometry);
            if (!Number.isFinite(distance)) continue;
            candidates.push({ segment, distance });
          }
          candidates.sort((a, b) => a.distance - b.distance);
          const inspectCount = Math.min(40, candidates.length);
          const nearestCity = [];
          const nearestCountry = [];
          for (let i = 0; i < inspectCount; i += 1) {
            const candidate = candidates[i];
            let address = null;
            try {
              address = await segmentModule.getAddress({ segmentId: Number(candidate.segment?.id) });
            } catch (error) {
              continue;
            }
            if (!address) continue;
            if (address.city?.name) {
              nearestCity.push({
                name: String(address.city.name).trim(),
                id: address.city.id != null ? Number(address.city.id) : null,
                countryId: address.city.countryId != null ? Number(address.city.countryId) : null,
                stateId: address.city.stateId != null ? Number(address.city.stateId) : null,
                distance: candidate.distance,
                segmentId: candidate.segment?.id
              });
            }
            if (address.country?.name) {
              nearestCountry.push({
                name: String(address.country.name).trim(),
                id: address.country.id != null ? Number(address.country.id) : null,
                distance: candidate.distance,
                segmentId: candidate.segment?.id
              });
            }
            if (nearestCity.length && nearestCountry.length && candidate.distance < 250) break;
          }
          const result = {
            city: nearestCity[0] || null,
            country: nearestCountry[0] || null
          };
          wmeNearbyAddressCache.set(cacheKey, result);
          return result;
        } catch (error) {
          log("Nearest WME address lookup failed:", error);
          return null;
        }
      })();
      wmeNearbyAddressPromises.set(cacheKey, requestPromise);
      try {
        return await requestPromise;
      } finally {
        wmeNearbyAddressPromises.delete(cacheKey);
      }
    }
    function normalizeLookupName(value) {
      return normalizeName(String(value || "")).replace(/أ/g, "\u0627").replace(/إ/g, "\u0627").replace(/آ/g, "\u0627").replace(/ة/g, "\u0647").replace(/ى/g, "\u064A");
    }
    async function resolveWmeAddressIds(draft) {
      const result = {
        countryId: Number.isFinite(Number(draft.countryId)) && draft.countryId != null ? Number(draft.countryId) : null,
        stateId: Number.isFinite(Number(draft.stateId)) && draft.stateId != null ? Number(draft.stateId) : null,
        countryName: draft.countryName || "",
        stateName: draft.stateName || "",
        wmeCityId: null,
        wmeCityName: "",
        wmeCityCountryId: null,
        wmeCityStateId: null
      };
      try {
        const dm = sdk?.DataModel;
        const countryModule = dm?.Countries;
        const stateModule = dm?.States;
        const cityModule = dm?.Cities;
        if (!result.countryId && draft.wmeCountryId != null && Number.isFinite(Number(draft.wmeCountryId))) {
          result.countryId = Number(draft.wmeCountryId);
          if (typeof countryModule?.getById === "function") {
            const country = await safeAsyncCall(() => countryModule.getById({ countryId: result.countryId }), null);
            if (country?.name) result.countryName = country.name;
          }
        }
        if (typeof cityModule?.getById === "function" && draft.wmeCityId != null && Number.isFinite(Number(draft.wmeCityId))) {
          const knownCity = await safeAsyncCall(() => cityModule.getById({ cityId: Number(draft.wmeCityId) }), null);
          if (knownCity) {
            result.wmeCityId = Number(knownCity.id);
            result.wmeCityName = String(knownCity.name || "").trim();
            result.wmeCityCountryId = knownCity.countryId != null ? Number(knownCity.countryId) : null;
            result.wmeCityStateId = knownCity.stateId != null ? Number(knownCity.stateId) : null;
            if (!result.countryId && result.wmeCityCountryId != null) result.countryId = result.wmeCityCountryId;
            if (!result.stateId && result.wmeCityStateId != null) result.stateId = result.wmeCityStateId;
          }
        }
        if (!result.countryId && countryModule) {
          const countries = typeof countryModule.getAll === "function" ? await safeAsyncCall(() => countryModule.getAll(), []) || [] : [];
          const target = normalizeLookupName(draft.countryName);
          const match = countries.find((country) => {
            const names = [country?.name, country?.englishName, country?.abbr].filter(Boolean).map(normalizeLookupName);
            return target && names.includes(target);
          });
          const topCountry = typeof countryModule.getTopCountry === "function" ? await safeAsyncCall(() => countryModule.getTopCountry(), null) : null;
          const chosen = match || topCountry;
          if (chosen?.id != null) {
            result.countryId = Number(chosen.id);
            result.countryName = chosen.name || chosen.englishName || result.countryName;
          }
        }
        const cities = typeof cityModule?.getAll === "function" ? await safeAsyncCall(() => cityModule.getAll(), []) || [] : [];
        const targetCity = normalizeLookupName(draft.cityName);
        const addressLat = Number(draft._addressLat);
        const addressLon = Number(draft._addressLon);
        let bestCity = null;
        let bestDistance = Infinity;
        const cityDistance = (city) => {
          const point = city.geometry?.coordinates;
          const lon = Array.isArray(point) ? Number(point[0]) : NaN;
          const lat = Array.isArray(point) ? Number(point[1]) : NaN;
          return Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(addressLat) && Number.isFinite(addressLon) ? distanceMeters(addressLat, addressLon, lat, lon) : null;
        };
        const cityAllowed = (city) => {
          if (result.countryId && city.countryId != null && Number(city.countryId) !== Number(result.countryId)) return false;
          if (result.stateId && city.stateId != null && Number(city.stateId) !== Number(result.stateId)) return false;
          return true;
        };
        for (const city of cities) {
          if (!city) continue;
          const cityName = normalizeLookupName(city.name);
          if (!targetCity || !cityName || cityName !== targetCity) continue;
          if (!cityAllowed(city)) continue;
          const d = cityDistance(city) ?? 0;
          if (!bestCity || d < bestDistance) {
            bestCity = city;
            bestDistance = d;
          }
        }
        if (!bestCity && Number.isFinite(addressLat) && Number.isFinite(addressLon)) {
          for (const city of cities) {
            if (!city || city.isEmpty || !cityAllowed(city)) continue;
            const d = cityDistance(city);
            if (d == null) continue;
            if (d < bestDistance) {
              bestCity = city;
              bestDistance = d;
            }
          }
          if (bestCity && bestDistance > 5e4) bestCity = null;
        }
        if (bestCity) {
          result.wmeCityId = bestCity.id != null ? Number(bestCity.id) : null;
          result.wmeCityName = String(bestCity.name || "").trim();
          result.wmeCityCountryId = bestCity.countryId != null ? Number(bestCity.countryId) : null;
          result.wmeCityStateId = bestCity.stateId != null ? Number(bestCity.stateId) : null;
          if (!result.countryId && result.wmeCityCountryId != null) result.countryId = result.wmeCityCountryId;
          if (!result.stateId && result.wmeCityStateId != null) result.stateId = result.wmeCityStateId;
        }
        if (!result.stateId && typeof stateModule?.getAll === "function") {
          const targetState = normalizeLookupName(draft.stateName);
          const states = await safeAsyncCall(() => stateModule.getAll(), []) || [];
          const stateMatch = states.find((state) => {
            const stateName = normalizeLookupName(state?.name);
            return targetState && stateName && stateName === targetState;
          });
          if (stateMatch?.id != null) {
            result.stateId = Number(stateMatch.id);
            result.stateName = stateMatch.name || result.stateName;
          }
        }
        if (!result.countryId && typeof countryModule?.getTopCountry === "function") {
          const topCountry = await safeAsyncCall(() => countryModule.getTopCountry(), null);
          if (topCountry?.id != null) {
            result.countryId = Number(topCountry.id);
            result.countryName = topCountry.name || result.countryName;
          }
        }
        if (bestCity && !result.stateId && bestCity.stateId != null) {
          result.stateId = Number(bestCity.stateId);
        }
      } catch (error) {
        log("WME address ID resolution failed:", error);
      }
      return result;
    }
    async function resolveBatchAddress(way) {
      const P = asLonLat(way.coords[Math.floor(way.coords.length / 2)]);
      if (!P) return null;
      let near = null;
      try {
        near = await findNearestWmeAddress(P[1], P[0]);
      } catch (e) {
      }
      let cityName = near?.city?.name || "";
      let countryId = near?.city?.countryId ?? near?.country?.id ?? null;
      let stateId = near?.city?.stateId ?? null;
      if (!countryId || stateId == null) {
        const ids = await resolveWmeAddressIds({
          countryName: getOsmCountryName(way.tags),
          cityName: cityName || getOsmCityName(way.tags),
          stateName: getOsmStateName(way.tags),
          _addressLat: P[1],
          _addressLon: P[0]
        });
        countryId = countryId || ids.countryId;
        if (stateId == null) stateId = ids.stateId;
        if (!cityName) cityName = ids.wmeCityName || "";
      }
      if (stateId == null && typeof sdk?.DataModel?.States?.getTopState === "function") {
        const top = await safeAsyncCall(() => sdk.DataModel.States.getTopState(), null);
        if (top?.id != null) stateId = Number(top.id);
      }
      if (!countryId) return null;
      const address = { cityName, countryId: Number(countryId) };
      if (stateId != null) address.stateId = Number(stateId);
      return address;
    }
    async function applyBatchProperties(network, stats) {
      const segments = wmeSegments();
      const edgesByWay = /* @__PURE__ */ new Map();
      network.edges.forEach((edge) => {
        if (!edgesByWay.has(edge.wayIndex)) edgesByWay.set(edge.wayIndex, []);
        edgesByWay.get(edge.wayIndex).push(edge);
      });
      for (let wi = 0; wi < network.ways.length; wi++) {
        const way = network.ways[wi];
        const owner = createdWmeSegments.get(way.osmId);
        if (!owner?.segmentIds?.length) continue;
        const tags = way.tags || {};
        const address = await resolveBatchAddress(way);
        for (const raw of owner.segmentIds) {
          const id = Number(raw);
          const seg = await liveSegment(id);
          const c = seg?.geometry?.coordinates;
          if (!c || c.length < 2) continue;
          const reversed = isSegmentReversedAgainstWay(c, edgesByWay.get(wi) || []);
          await applySegmentUpdateSafely(id, buildBatchSegmentUpdate(tags, reversed), stats);
          if (address && typeof segments?.updateAddress === "function") {
            try {
              await segments.updateAddress({
                segmentId: id,
                addressData: { ...address, streetName: getOsmStreetName(tags) || "" }
              });
            } catch (error) {
              stats.propertiesFailed++;
              stats.warnings.push(`Address ${id}: ${error?.message || error}`);
            }
          }
        }
        owner.propertiesApplied = true;
        if (wi % 10 === 9) {
          updateStatus(`Applying road properties... ${wi + 1}/${network.ways.length}`);
          await sleep(0);
        }
      }
    }
    function buildBatchNetwork(ways, warnings) {
      const nodeCoord = /* @__PURE__ */ new Map();
      const usage = /* @__PURE__ */ new Map();
      for (const way of ways) {
        way.nodeIds.forEach((nid, k) => {
          nodeCoord.set(nid, way.coords[k]);
          usage.set(nid, (usage.get(nid) || 0) + 1);
        });
      }
      const edges = [];
      ways.forEach((way, wayIndex) => {
        let startK = 0;
        for (let k = 1; k < way.nodeIds.length; k++) {
          const last = k === way.nodeIds.length - 1;
          if (!last && (usage.get(way.nodeIds[k]) || 0) < 2) continue;
          const nodeIds = way.nodeIds.slice(startK, k + 1);
          startK = k;
          if (nodeIds[0] === nodeIds[nodeIds.length - 1]) {
            if (nodeIds.length >= 4) {
              const mid = Math.floor(nodeIds.length / 2);
              const part1 = nodeIds.slice(0, mid + 1);
              const part2 = nodeIds.slice(mid);
              edges.push({
                index: edges.length,
                wayIndex,
                nodeIds: part1,
                coords: part1.map((n) => nodeCoord.get(n)),
                from: part1[0],
                to: part1[part1.length - 1]
              });
              edges.push({
                index: edges.length,
                wayIndex,
                nodeIds: part2,
                coords: part2.map((n) => nodeCoord.get(n)),
                from: part2[0],
                to: part2[part2.length - 1]
              });
            } else {
              warnings.push(`OSM way ${way.osmId}: a tiny loop part was skipped.`);
            }
            continue;
          }
          edges.push({
            index: edges.length,
            wayIndex,
            nodeIds,
            coords: nodeIds.map((n) => nodeCoord.get(n)),
            from: nodeIds[0],
            to: nodeIds[nodeIds.length - 1]
          });
        }
      });
      const endKey = (edge, atStart) => `${edge}:${atStart ? 1 : 0}`;
      const incidence = /* @__PURE__ */ new Map();
      const addEnd = (nid, end) => {
        if (!incidence.has(nid)) incidence.set(nid, []);
        incidence.get(nid).push(end);
      };
      for (const edge of edges) {
        addEnd(edge.from, { edge: edge.index, atStart: true });
        addEnd(edge.to, { edge: edge.index, atStart: false });
      }
      const leaving = (end) => {
        const c = edges[end.edge].coords;
        const a = end.atStart ? c[0] : c[c.length - 1];
        const b = end.atStart ? c[1] : c[c.length - 2];
        const m = metersPerDegree(a[1]);
        const v = [(b[0] - a[0]) * m.x, (b[1] - a[1]) * m.y];
        const l = Math.hypot(v[0], v[1]) || 1;
        return [v[0] / l, v[1] / l];
      };
      const angleDeg = (u, v) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) * 180 / Math.PI;
      const pairOf = /* @__PURE__ */ new Map();
      for (const ends of incidence.values()) {
        if (ends.length < 2) continue;
        const items = ends.map((end) => {
          const v = leaving(end);
          return { ...end, v, theta: Math.atan2(v[1], v[0]) };
        }).sort((a, b) => a.theta - b.theta);
        const link = (a, b) => {
          if (a.edge === b.edge) return;
          pairOf.set(endKey(a.edge, a.atStart), { edge: b.edge, atStart: b.atStart });
          pairOf.set(endKey(b.edge, b.atStart), { edge: a.edge, atStart: a.atStart });
        };
        const pairOpposite = (list) => {
          const half = list.length / 2;
          for (let i = 0; i < half; i++) link(list[i], list[i + half]);
        };
        if (items.length === 2) {
          link(items[0], items[1]);
          continue;
        }
        if (items.length % 2 === 0) {
          pairOpposite(items);
          continue;
        }
        let bestSkip = 0;
        let bestScore = -Infinity;
        for (let k = 0; k < items.length; k++) {
          const rest = items.filter((_, i) => i !== k);
          const half = rest.length / 2;
          let score = 0;
          for (let i = 0; i < half; i++) score += angleDeg(rest[i].v, rest[i + half].v);
          if (score > bestScore) {
            bestScore = score;
            bestSkip = k;
          }
        }
        pairOpposite(items.filter((_, i) => i !== bestSkip));
      }
      const used = /* @__PURE__ */ new Set();
      const strokes = [];
      const walkForward = (entry) => {
        const list = [];
        const seen = /* @__PURE__ */ new Set();
        let cur = entry;
        while (cur && !used.has(cur.edge) && !seen.has(cur.edge)) {
          seen.add(cur.edge);
          const reversed = !cur.atStart;
          list.push({ edge: cur.edge, reversed });
          cur = pairOf.get(endKey(cur.edge, reversed)) || null;
        }
        return list;
      };
      const makeStroke = (list) => {
        const coords = [];
        const nodeSeq = [];
        for (const item of list) {
          const e = edges[item.edge];
          const ids = item.reversed ? [...e.nodeIds].reverse() : e.nodeIds;
          ids.forEach((nid, k) => {
            if (k === 0 && nodeSeq.length && nodeSeq[nodeSeq.length - 1] === nid) return;
            nodeSeq.push(nid);
            coords.push(nodeCoord.get(nid));
          });
        }
        return { index: 0, list, coords, nodeSeq };
      };
      const strokeLengthM = (coords) => {
        let total = 0;
        for (let i = 1; i < coords.length; i++) total += distanceM(coords[i - 1], coords[i]);
        return total;
      };
      const sliceEdgeList = (edgeList, sliceFrom, sliceTo) => {
        if (!Array.isArray(edgeList) || !edgeList.length || sliceTo <= sliceFrom) return [];
        const sliced = [];
        let cursor = 0;
        for (let idx = 0; idx < edgeList.length; idx++) {
          const item = edgeList[idx];
          const e = edges[item.edge];
          if (!e || !Array.isArray(e.nodeIds) || e.nodeIds.length < 2) continue;
          const len = e.nodeIds.length;
          const itemStart = cursor;
          const itemEnd = cursor + len - 1;
          cursor = itemEnd;
          const overlapStart = Math.max(itemStart, sliceFrom);
          const overlapEnd = Math.min(itemEnd, sliceTo);
          if (overlapEnd <= overlapStart) continue;
          if (overlapStart === itemStart && overlapEnd === itemEnd) {
            sliced.push(item);
            continue;
          }
          const orientedIds = item.reversed ? [...e.nodeIds].reverse() : e.nodeIds;
          const subIds = orientedIds.slice(overlapStart - itemStart, overlapEnd - itemStart + 1);
          const subCoords = subIds.map((nid) => nodeCoord.get(nid));
          const subEdgeIndex = edges.length;
          edges.push({
            index: subEdgeIndex,
            wayIndex: e.wayIndex,
            nodeIds: subIds,
            coords: subCoords,
            from: subIds[0],
            to: subIds[subIds.length - 1]
          });
          used.add(subEdgeIndex);
          sliced.push({ edge: subEdgeIndex, reversed: false });
        }
        return sliced;
      };
      const emitOpenStroke = (list, coords, nodeSeq) => {
        if (coords.length < 2) return;
        const seenAt = /* @__PURE__ */ new Map();
        let repeatA = -1;
        let repeatB = -1;
        for (let i = 0; i < nodeSeq.length; i++) {
          const nid = nodeSeq[i];
          if (seenAt.has(nid)) {
            repeatA = seenAt.get(nid);
            repeatB = i;
            break;
          }
          seenAt.set(nid, i);
        }
        if (repeatA !== -1 && repeatB - repeatA >= 2) {
          const splitPt = Math.floor((repeatA + repeatB) / 2);
          if (splitPt > 0 && splitPt < coords.length - 1) {
            const seqA = nodeSeq.slice(0, splitPt + 1);
            const seqB = nodeSeq.slice(splitPt);
            emitOpenStroke(sliceEdgeList(list, 0, splitPt), coords.slice(0, splitPt + 1), seqA);
            emitOpenStroke(sliceEdgeList(list, splitPt, nodeSeq.length - 1), coords.slice(splitPt), seqB);
            return;
          }
        }
        const endGap = distanceM(coords[0], coords[coords.length - 1]);
        if (endGap < 12 && strokeLengthM(coords) > 20 && coords.length >= 4) {
          const midPt = Math.floor(coords.length / 2);
          const seqA = nodeSeq.slice(0, midPt + 1);
          const seqB = nodeSeq.slice(midPt);
          emitOpenStroke(sliceEdgeList(list, 0, midPt), coords.slice(0, midPt + 1), seqA);
          emitOpenStroke(sliceEdgeList(list, midPt, nodeSeq.length - 1), coords.slice(midPt), seqB);
          return;
        }
        strokes.push({
          index: strokes.length,
          list,
          coords,
          nodeSeq
        });
      };
      const pushStroke = (list) => {
        if (!list.length) return;
        const s = makeStroke(list);
        emitOpenStroke(list, s.coords, s.nodeSeq);
      };
      const initialEdges = [...edges];
      for (const edge of initialEdges) {
        if (used.has(edge.index)) continue;
        let entry = { edge: edge.index, atStart: true };
        const visited = /* @__PURE__ */ new Set([edge.index]);
        let cycle = false;
        for (; ; ) {
          const partner = pairOf.get(endKey(entry.edge, entry.atStart));
          if (!partner) break;
          if (partner.edge === edge.index) {
            cycle = true;
            break;
          }
          if (visited.has(partner.edge) || used.has(partner.edge)) break;
          visited.add(partner.edge);
          entry = { edge: partner.edge, atStart: !partner.atStart };
        }
        if (cycle) entry = { edge: edge.index, atStart: true };
        const list = walkForward(entry);
        list.forEach((item) => used.add(item.edge));
        pushStroke(list);
      }
      return { ways, edges, strokes, nodeCoord, selfJoinPoints: [] };
    }
    async function findOwnerSegmentThrough(owner, point) {
      for (const raw of owner?.segmentIds || []) {
        const seg = await liveSegment(raw);
        const c = seg?.geometry?.coordinates;
        if (!c || c.length < 3) continue;
        for (let k = 1; k < c.length - 1; k++) {
          if (distanceM(c[k], point) <= BATCH.POINT_EPS_M) {
            return { id: Number(raw), segment: seg, vertexIndex: k };
          }
        }
      }
      return null;
    }
    async function findOwnerSegmentEndingAt(owner, point, excludeId = null) {
      for (const raw of owner?.segmentIds || []) {
        if (excludeId != null && Number(raw) === Number(excludeId)) continue;
        const seg = await liveSegment(raw);
        const c = seg?.geometry?.coordinates;
        if (!c || c.length < 2) continue;
        if (distanceM(c[0], point) <= BATCH.POINT_EPS_M) return { id: Number(raw), segment: seg, atStart: true };
        if (distanceM(c[c.length - 1], point) <= BATCH.POINT_EPS_M) return { id: Number(raw), segment: seg, atStart: false };
      }
      return null;
    }
    function contactPoints(a, b) {
      const points = [];
      if (a.length < 2 || b.length < 2) return points;
      const boxA = expandBox(geometryBounds({ coordinates: a }), 1);
      const boxB = expandBox(geometryBounds({ coordinates: b }), 1);
      if (!boxesOverlap(boxA, boxB)) return points;
      const PAD = 2e-6;
      for (let i = 0; i < a.length - 1; i++) {
        const p = a[i];
        const q = a[i + 1];
        const minX = Math.min(p[0], q[0]) - PAD, maxX = Math.max(p[0], q[0]) + PAD;
        const minY = Math.min(p[1], q[1]) - PAD, maxY = Math.max(p[1], q[1]) + PAD;
        for (let j = 0; j < b.length - 1; j++) {
          const r = b[j];
          const s = b[j + 1];
          if (Math.max(r[0], s[0]) < minX || Math.min(r[0], s[0]) > maxX || Math.max(r[1], s[1]) < minY || Math.min(r[1], s[1]) > maxY) continue;
          const hit = findLineIntersectionPoint(p, q, r, s);
          if (hit) points.push(hit.coordinates);
        }
      }
      for (const [line, other, box] of [[a, b, boxB], [b, a, boxA]]) {
        for (const vertex of line) {
          if (vertex[0] < box.minX || vertex[0] > box.maxX || vertex[1] < box.minY || vertex[1] > box.maxY) continue;
          const near = nearestPointOnLine(vertex, other);
          if (near && near.distance <= CONTACT_M) points.push(vertex);
        }
      }
      return points;
    }
    function strayContacts(a, b) {
      return contactPoints(a, b);
    }
    function contactPlaces(points) {
      const places = [];
      for (const p of points) {
        if (!places.some((q) => distanceM(p, q) <= SAME_PLACE_M)) places.push(p);
      }
      return places;
    }
    function alongGap(coords, p, q) {
      return Math.abs(alongPositionM(p, coords) - alongPositionM(q, coords));
    }
    async function splitBetween(segmentId, coords, p, q) {
      if (!getCreatedSegmentIdSet().has(Number(segmentId))) return null;
      const from = alongPositionM(p, coords);
      const to = alongPositionM(q, coords);
      const middle = (from + to) / 2;
      const reach = Math.abs(to - from) / 2 - 1.5;
      const avoid = [...coords, p, q];
      let tries = 0;
      for (let step = 0; step <= reach && tries < 6; step++) {
        for (const nudge of step === 0 ? [0] : [step, -step]) {
          const at = pointAlongLineFromEnd(coords, true, middle + nudge)?.coordinates;
          if (!at || avoid.some((vertex) => distanceM(vertex, at) < SPLIT_CLEAR_M)) continue;
          tries++;
          if (await splitCreatedSegment(segmentId, at)) return at;
        }
      }
      for (const nudge of [0, 1, -1, 2, -2]) {
        if (Math.abs(nudge) > Math.abs(to - from) / 2 - 1.5) continue;
        const at = pointAlongLineFromEnd(coords, true, middle + nudge)?.coordinates;
        if (!at || coords.some((vertex) => distanceM(vertex, at) < 0.5)) continue;
        if (await splitCreatedSegment(segmentId, at)) return at;
      }
      return null;
    }
    async function separateBeforeJunction(findA, findB, point, stats) {
      let other = null;
      for (let round = 0; round < 8; round++) {
        const a = await findA();
        const b = await findB();
        if (!a || !b || a.id === b.id) return true;
        const [ac, bc] = await Promise.all([segmentCoords(a.id), segmentCoords(b.id)]);
        const stray = strayContacts(ac, bc).filter((c) => distanceM(c, point) > JUNCTION_ZONE_M);
        if (!stray.length) return true;
        other = stray[0];
        const options = [
          { id: a.id, coords: ac, gap: alongGap(ac, point, other) },
          { id: b.id, coords: bc, gap: alongGap(bc, point, other) }
        ].sort((x, y) => y.gap - x.gap);
        let cut = null;
        for (const option of options) {
          if (option.gap < MIN_SEPARATE_GAP_M) continue;
          cut = await splitBetween(option.id, option.coords, point, other);
          if (cut) break;
        }
        if (!cut) break;
        stats.loopSplits = (stats.loopSplits || 0) + 1;
        await runLog.ok(`Node added at ${fmtPoint(cut)}: the two roads joined at ${fmtPoint(point)} also meet at ${fmtPoint(other)}`);
      }
      stats.warnings.push(
        `Junction at ${fmtPoint(point)} was left open: the same two roads also meet at ${fmtPoint(other)} and could not be separated. Join it by hand.`
      );
      return false;
    }
    async function addIntersectionPreservingRoadTypes(sourceSegmentId, targetSegmentId, sourceRoadType, targetRoadType) {
      if (Number(sourceSegmentId) === Number(targetSegmentId)) {
        return { ok: false, reason: "a segment cannot be joined to itself" };
      }
      for (const id of [Number(sourceSegmentId), Number(targetSegmentId)]) {
        const seg = await liveSegment(id);
        const from = segmentEndNodeId(seg, true);
        const to = segmentEndNodeId(seg, false);
        if (seg && from != null && from === to) {
          return { ok: false, reason: `segment ${id} is a closed loop (starts and ends at the same node)` };
        }
      }
      const [coordsA, coordsB] = await Promise.all([
        segmentCoords(sourceSegmentId),
        segmentCoords(targetSegmentId)
      ]);
      const places = contactPlaces(strayContacts(coordsA, coordsB));
      if (places.length > 1) {
        return {
          ok: false,
          reason: `the two segments meet in ${places.length} places (${places.map(fmtPoint).join(" and ")}); WME can only join them at one`
        };
      }
      await sanitizeSegmentGeometry(sourceSegmentId);
      await sanitizeSegmentGeometry(targetSegmentId);
      const segments = wmeSegments();
      if (!segments?.addIntersection || typeof segments.updateSegment !== "function") {
        return { ok: false, reason: "WME SDK does not expose addIntersection/updateSegment." };
      }
      const sourceId = Number(sourceSegmentId);
      const targetId = Number(targetSegmentId);
      const sourceType = Number(sourceRoadType);
      const targetType = Number(targetRoadType);
      if (!Number.isFinite(sourceId) || !Number.isFinite(targetId)) {
        return { ok: false, reason: "Invalid segment IDs." };
      }
      const [segSrc, segTgt] = await Promise.all([liveSegment(sourceId), liveSegment(targetId)]);
      const [srcLoaded, tgtLoaded] = await Promise.all([
        segmentNodesLoaded(segSrc),
        segmentNodesLoaded(segTgt)
      ]);
      if (!srcLoaded || !tgtLoaded) {
        const bad = !srcLoaded ? sourceId : targetId;
        const created = getCreatedSegmentIdSet().has(bad);
        return {
          ok: false,
          unloaded: !created,
          reason: created ? `new segment ${bad} has an end node missing from the data model` : `segment ${bad}: an end node is outside the loaded map area`
        };
      }
      if (sourceType !== targetType) {
        const createdIds = getCreatedSegmentIdSet();
        if (!createdIds.has(targetId) && createdIds.has(sourceId)) {
          const swapped = await addIntersectionPreservingRoadTypes(targetId, sourceId, targetType, sourceType);
          return swapped.ok ? { ...swapped, sourceSplits: swapped.targetSplits, targetSplits: swapped.sourceSplits } : swapped;
        }
      }
      if (sourceType === targetType) {
        try {
          const result = await segments.addIntersection({ segmentIds: [sourceId, targetId] });
          return {
            ok: true,
            sourceSplits: (result?.sourceSplits || []).map(Number).filter(Number.isFinite),
            targetSplits: (result?.targetSplits || []).map(Number).filter(Number.isFinite),
            restoreFailures: []
          };
        } catch (error) {
          log("addIntersection failed:", sourceId, targetId, error);
          return { ok: false, reason: error?.message || String(error) };
        }
      }
      let targetTemporarilyChanged = false;
      try {
        await segments.updateSegment({ segmentId: targetId, roadType: sourceType });
        targetTemporarilyChanged = true;
        const result = await segments.addIntersection({ segmentIds: [sourceId, targetId] });
        const sourceSplits = (result?.sourceSplits || []).map(Number).filter(Number.isFinite);
        const targetSplits = (result?.targetSplits || []).map(Number).filter(Number.isFinite);
        const restoreFailures = [];
        for (const splitId of targetSplits) {
          try {
            await segments.updateSegment({ segmentId: splitId, roadType: targetType });
          } catch (restoreError) {
            restoreFailures.push(`${splitId}: ${restoreError?.message || restoreError}`);
          }
        }
        return { ok: true, sourceSplits, targetSplits, restoreFailures };
      } catch (error) {
        if (targetTemporarilyChanged && await liveSegment(targetId)) {
          try {
            await segments.updateSegment({ segmentId: targetId, roadType: targetType });
          } catch (restoreError) {
            log("Failed restoring target road type:", restoreError);
          }
        }
        log("addIntersection (different road types) failed:", sourceId, targetId, error);
        return { ok: false, reason: error?.message || String(error) };
      }
    }
    function offsetCrossingPoint(targetCoords, Q, A, distM) {
      const c = (targetCoords || []).map(asLonLat);
      if (c.length < 2 || !Q || !A) return null;
      let vi = -1;
      let vd = Infinity;
      for (let i = 1; i < c.length - 1; i++) {
        if (!c[i]) continue;
        const d = distanceM(c[i], Q);
        if (d < vd) {
          vd = d;
          vi = i;
        }
      }
      if (vi < 0 || vd > 1) return null;
      const V = c[vi];
      const m = metersPerDegree(V[1]);
      const candidates = [];
      for (const j of [vi - 1, vi + 1]) {
        const W = c[j];
        if (!W) continue;
        const leg = distanceM(V, W);
        if (leg < 0.8) continue;
        const t = Math.min(0.3, leg / 3) / leg;
        candidates.push([V[0] + (W[0] - V[0]) * t, V[1] + (W[1] - V[1]) * t]);
      }
      for (const Qc of candidates) {
        const dir = [(Qc[0] - A[0]) * m.x, (Qc[1] - A[1]) * m.y];
        const l = Math.hypot(dir[0], dir[1]);
        if (l < 0.05) continue;
        const Pout = [Qc[0] + dir[0] / l * distM / m.x, Qc[1] + dir[1] / l * distM / m.y];
        let hits = 0;
        let clean = true;
        for (let i = 0; i < c.length - 1; i++) {
          if (!c[i] || !c[i + 1]) continue;
          const hit = findLineIntersectionPoint(A, Pout, c[i], c[i + 1]);
          if (!hit) continue;
          hits++;
          const dEnd = Math.min(distanceM(hit.coordinates, c[i]), distanceM(hit.coordinates, c[i + 1]));
          if (dEnd < 0.15) clean = false;
        }
        if (hits === 1 && clean) return Pout;
      }
      return null;
    }
    async function findStubSegment(candidateIds, endPoint) {
      const ids = Array.isArray(candidateIds) && candidateIds.length ? candidateIds : (await allSegments()).map((s) => s?.id);
      let best = null;
      for (const raw of ids) {
        const seg = await liveSegment(raw);
        const c = seg?.geometry?.coordinates;
        if (!c || c.length < 2) continue;
        const dEnd = Math.min(distanceM(endPoint, c[0]), distanceM(endPoint, c[c.length - 1]));
        if (dEnd > 0.5) continue;
        const length = lineLengthM(c);
        if (length > TOPO.OVERSHOOT_M * 3 + 1) continue;
        if (!best || length < best.length) best = { id: Number(seg.id), length };
      }
      return best ? best.id : null;
    }
    function getActionManagerHandle() {
      const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
      return page?.W?.model?.actionManager || null;
    }
    function getActionStackLength(actionManager) {
      if (!actionManager) return null;
      try {
        if (typeof actionManager.getActions === "function") {
          const actions = actionManager.getActions();
          if (Array.isArray(actions)) return actions.length;
        }
        if (Array.isArray(actionManager._actions)) return actionManager._actions.length;
      } catch (error) {
        log("getActionStackLength failed:", error);
      }
      return null;
    }
    async function rollbackActionsTo(actionManager, targetLength, maxUndos = 10) {
      if (!actionManager || typeof actionManager.undo !== "function" || !Number.isFinite(targetLength)) {
        return { ok: false, undone: 0, remaining: null };
      }
      let cur = getActionStackLength(actionManager);
      let undone = 0;
      while (cur != null && cur > targetLength && undone < maxUndos) {
        try {
          actionManager.undo();
        } catch (error) {
          log("rollbackActionsTo undo failed:", error);
          break;
        }
        undone++;
        const next = getActionStackLength(actionManager);
        if (next == null || next >= cur) {
          cur = next;
          break;
        }
        cur = next;
      }
      if (undone > 0) await sleep(80);
      return {
        ok: cur === targetLength,
        undone,
        remaining: cur != null ? cur - targetLength : null
      };
    }
    async function connectEndpointByOvershoot(ep, P, coords, target, near, memo, allowedNegativeTargetIds = null) {
      const nodes = sdk?.DataModel?.Nodes;
      const segments = wmeSegments();
      if (typeof nodes?.moveNode !== "function") return { ok: false, reason: "Nodes.moveNode() is unavailable." };
      const tc = target.geometry.coordinates;
      const b0 = asLonLat(tc[near.segIndex]);
      const b1 = asLonLat(tc[near.segIndex + 1]);
      const A = asLonLat(ep.atStart ? coords[1] : coords[coords.length - 2]);
      const Q = near.coordinates;
      if (!b0 || !b1 || !A || !Q) return { ok: false, reason: "Missing geometry." };
      const m = metersPerDegree(Q[1]);
      const dx = (b1[0] - b0[0]) * m.x;
      const dy = (b1[1] - b0[1]) * m.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.05) return { ok: false, reason: "Degenerate target geometry." };
      const nx = -dy / len;
      const ny = dx / len;
      const sideOf = (pt) => (pt[0] - Q[0]) * m.x * nx + (pt[1] - Q[1]) * m.y * ny;
      let outward;
      const sideA = sideOf(A);
      if (Math.abs(sideA) >= 0.2) {
        outward = -Math.sign(sideA);
      } else {
        const travel = (P[0] - A[0]) * m.x * nx + (P[1] - A[1]) * m.y * ny;
        if (Math.abs(travel) < 0.05) return { ok: false, reason: "Road runs parallel to the target at its end." };
        outward = Math.sign(travel);
      }
      const Pout = offsetCrossingPoint(tc, Q, A, TOPO.OVERSHOOT_M) || [
        Q[0] + outward * nx * TOPO.OVERSHOOT_M / m.x,
        Q[1] + outward * ny * TOPO.OVERSHOOT_M / m.y
      ];
      const targetOwner = findCreatedOwner(target.id);
      const isKnownExistingSplit = allowedNegativeTargetIds instanceof Set && allowedNegativeTargetIds.has(Number(target.id));
      if (Number(target.id) < 0 && !targetOwner && !isKnownExistingSplit) {
        return {
          ok: false,
          reason: `target segment ${target.id} at ${fmtPoint(Q)} is an untracked unsaved segment`
        };
      }
      const actionManager = getActionManagerHandle();
      const moveTo = async (pt) => await nodes.moveNode({ id: ep.nodeId, geometry: { type: "Point", coordinates: pt } });
      const MAX_ATTEMPTS = 2;
      let result = null;
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const actionsBefore = getActionStackLength(actionManager);
        try {
          await moveTo(Pout);
        } catch (error) {
          return { ok: false, reason: `moveNode failed: ${error?.message || error}` };
        }
        const [movedSeg, liveTarget] = await Promise.all([
          liveSegment(ep.segmentId),
          liveSegment(target.id)
        ]);
        if (!movedSeg || !liveTarget) {
          const rb = await rollbackActionsTo(actionManager, actionsBefore);
          if (!rb.ok) {
            try {
              await moveTo(P);
            } catch (e) {
            }
          }
          return { ok: false, reason: "Segments disappeared after moving the endpoint." };
        }
        await sleep(80);
        result = await addIntersectionPreservingRoadTypes(
          ep.segmentId,
          Number(target.id),
          Number(movedSeg.roadType),
          Number(liveTarget.roadType)
        );
        if (!result.ok) {
          const actionsAfter = getActionStackLength(actionManager);
          const [srcNow, tgtNow] = await Promise.all([
            liveSegment(ep.segmentId),
            liveSegment(target.id)
          ]);
          const modelMutated = actionsBefore != null && actionsAfter != null && actionsAfter > actionsBefore || !srcNow || !tgtNow;
          if (modelMutated) {
            const rb2 = await rollbackActionsTo(actionManager, actionsBefore);
            await runLog.add(
              `  T-ROLLBACK ${ep.segmentId} x ${target.id} at ${fmtPoint(Q)} after error (${result.reason}): ${rb2.ok ? `undid ${rb2.undone} action(s)` : `incomplete (undid ${rb2.undone})`}`
            );
            if (rb2.ok && attempt + 1 < MAX_ATTEMPTS) {
              await sleep(120);
              continue;
            }
            return {
              ok: false,
              reason: `${result.reason} (${rb2.ok ? "rolled back cleanly" : "rollback incomplete"})`
            };
          }
          const rb = await rollbackActionsTo(actionManager, actionsBefore);
          if (!rb.ok) {
            try {
              await moveTo(P);
            } catch (e) {
            }
          }
          return { ok: false, reason: result.reason };
        }
        const pieces = [...result.sourceSplits || [], ...result.targetSplits || []].map(Number);
        const facts = [];
        for (const pid of pieces) {
          const s = await liveSegment(pid);
          const ends = [];
          for (const atStart of [true, false]) {
            const nid = segmentEndNodeId(s, atStart);
            const connected = await getNodeConnectedSegmentIds(nid);
            ends.push(`${nid}${connected.includes(pid) ? "" : "(NOT LISTED)"}`);
          }
          facts.push(`${pid}[${ends.join(" -> ")}, ${lineLengthM(s?.geometry?.coordinates).toFixed(1)}m]`);
        }
        if (facts.some((fact) => fact.includes("NOT LISTED"))) {
          const fmt = (list) => (list || []).map(asLonLat).filter(Boolean).slice(0, 8).map((p) => `${p[1].toFixed(7)},${p[0].toFixed(7)}`).join(" ; ");
          await runLog.add(`  T-DEBUG source ${ep.segmentId} (${ep.atStart ? "start" : "end"} moved) x target ${target.id} (attempt ${attempt + 1}/${MAX_ATTEMPTS})`);
          await runLog.add(`    source splits: ${(result.sourceSplits || []).join(", ")} | target splits: ${(result.targetSplits || []).join(", ")}`);
          await runLog.add(`    pieces: ${facts.join(" | ")}`);
          await runLog.add(`    end was at ${fmtPoint(P)}, pushed to ${Pout[1].toFixed(7)},${Pout[0].toFixed(7)}, previous point ${fmtPoint(A)}, nearest on target ${fmtPoint(Q)}`);
          await runLog.add(`    source shape before: ${fmt(coords)}`);
          await runLog.add(`    target shape before: ${fmt(tc)}`);
          const nodesSeen = /* @__PURE__ */ new Set();
          for (const pid of pieces) {
            const s = await liveSegment(pid);
            for (const atStart of [true, false]) nodesSeen.add(segmentEndNodeId(s, atStart));
          }
          for (const nid of nodesSeen) {
            const listed = await getNodeConnectedSegmentIds(nid);
            await runLog.add(`    node ${nid} lists: ${listed.join(", ") || "nothing"}`);
          }
          const rb = await rollbackActionsTo(actionManager, actionsBefore);
          await runLog.add(
            `  T-ROLLBACK ${ep.segmentId} x ${target.id} at ${fmtPoint(Q)} after NOT LISTED node: ${rb.ok ? `undid ${rb.undone} action(s)` : `incomplete (undid ${rb.undone})`}`
          );
          if (rb.ok && attempt + 1 < MAX_ATTEMPTS) {
            await sleep(120);
            continue;
          }
          return {
            ok: false,
            reason: `WME left a split segment unlisted on its node at ${fmtPoint(Q)} (${rb.ok ? "rolled back cleanly" : "rollback incomplete"})`
          };
        }
        break;
      }
      if (targetOwner) replaceCreatedSegmentId(targetOwner.value, Number(target.id), result.targetSplits);
      let warning = result.restoreFailures?.length ? `Road type restore failed: ${result.restoreFailures.join(" | ")}` : null;
      const stubId = await findStubSegment(result.sourceSplits, Pout);
      if (stubId != null) {
        try {
          await segments.deleteSegment({ segmentId: stubId });
        } catch (error) {
          warning = `Stub segment ${stubId} could not be deleted (${error?.message || error}). Delete it manually.`;
          const stub = await liveSegment(stubId);
          for (const s of [true, false]) {
            const n = segmentEndNodeId(stub, s);
            if (n != null) memo.skipNodes.add(n);
          }
        }
      } else {
        warning = `Junction created for ${ep.segmentId}, but the ${TOPO.OVERSHOOT_M} m stub was not found. Check it manually.`;
      }
      if (ep.owner) {
        const kept = (result.sourceSplits || []).map(Number).filter((id) => id !== stubId);
        replaceCreatedSegmentId(ep.owner, ep.segmentId, kept);
      }
      log("T-junction created:", { segment: ep.segmentId, target: target.id, stubId });
      return { ok: true, warning, targetSplits: result.targetSplits || [] };
    }
    function getInternalMergeNodeActions() {
      const page = unsafeWindow || window;
      const W = page?.W;
      const actionManager = W?.model?.actionManager;
      if (!actionManager || typeof actionManager.add !== "function") return null;
      let MoveAndMergeNode = W?.Action?.MoveAndMergeNode;
      let MergeNode = W?.Action?.MergeNode;
      if (typeof MoveAndMergeNode !== "function" && typeof page?.require === "function") {
        try {
          MoveAndMergeNode = page.require("Waze/Action/MoveAndMergeNode");
        } catch (e) {
        }
      }
      if (typeof MergeNode !== "function" && typeof page?.require === "function") {
        try {
          MergeNode = page.require("Waze/Action/MergeNode");
        } catch (e) {
        }
      }
      const wmeNodes = W?.model?.nodes;
      if (!wmeNodes || typeof wmeNodes.get !== "function") return null;
      return { actionManager, MoveAndMergeNode, MergeNode, wmeNodes };
    }
    async function mergeNodesUsingWmeAction(sourceNodeId, targetNodeId) {
      if (Number(sourceNodeId) === Number(targetNodeId)) return { ok: true, merged: false };
      if (!USE_INTERNAL_WME_ACTIONS) {
        return { ok: false, reason: "Internal WME node merge is disabled (SDK-only mode)." };
      }
      const actions = getInternalMergeNodeActions();
      if (!actions) return { ok: false, reason: "WME node merge actions are unavailable." };
      const source = actions.wmeNodes.get(Number(sourceNodeId));
      const target = actions.wmeNodes.get(Number(targetNodeId));
      if (!source || !target) return { ok: false, reason: "Could not resolve internal WME nodes for merge." };
      if (typeof actions.MoveAndMergeNode === "function") {
        try {
          actions.actionManager.add(new actions.MoveAndMergeNode(source, target));
          if (!actions.wmeNodes.get(Number(sourceNodeId))) {
            return { ok: true, merged: true, method: "MOVE_AND_MERGE_NODE" };
          }
          const targetAfter = actions.wmeNodes.get(Number(targetNodeId));
          const targetSegIds = (targetAfter?.segIDs || targetAfter?.connectedSegmentIds || []).map(Number).filter(Number.isFinite);
          const sourceSegIds = (source?.segIDs || []).map(Number).filter(Number.isFinite);
          if (targetSegIds.length && sourceSegIds.every((id) => targetSegIds.includes(id))) {
            return { ok: true, merged: true, method: "MOVE_AND_MERGE_NODE" };
          }
        } catch (error) {
          log("MOVE_AND_MERGE_NODE failed:", error);
        }
      }
      if (typeof actions.MergeNode === "function") {
        try {
          const targetPoint = (await getNodeById(targetNodeId))?.geometry;
          if (targetPoint && typeof sdk?.DataModel?.Nodes?.moveNode === "function") {
            await sdk.DataModel.Nodes.moveNode({ id: Number(sourceNodeId), geometry: targetPoint });
          }
          actions.actionManager.add(new actions.MergeNode(source, target));
          if (!actions.wmeNodes.get(Number(sourceNodeId))) {
            return { ok: true, merged: true, method: "MERGE_NODE" };
          }
        } catch (error) {
          log("MERGE_NODE fallback failed:", error);
        }
      }
      return { ok: false, reason: "WME MoveAndMergeNode/MergeNode did not merge the nodes." };
    }
    async function connectEndpointToTargetEnd(ep, P, coords, target, targetAtStart, memo) {
      const nodes = sdk?.DataModel?.Nodes;
      const segments = wmeSegments();
      if (typeof nodes?.moveNode !== "function" || typeof segments?.updateSegment !== "function") {
        return { ok: false, reason: "Nodes.moveNode()/updateSegment() unavailable." };
      }
      const liveTarget = await liveSegment(target?.id);
      const tc = liveTarget?.geometry?.coordinates || [];
      if (tc.length < 2) return { ok: false, reason: "Target geometry missing." };
      const targetLength = lineLengthM(tc);
      if (targetLength < JOIN.TRIM_M + 1.5) {
        return { ok: false, reason: `Target segment is only ${targetLength.toFixed(1)} m long.` };
      }
      const targetEndNode = segmentEndNodeId(liveTarget, targetAtStart);
      const endDegree = (await getNodeConnectedSegmentIds(targetEndNode)).length;
      if (endDegree >= 2) {
        return await joinThroughPassNode(ep, P, coords, targetEndNode, memo);
      }
      const targetEndPoint = asLonLat(targetAtStart ? tc[0] : tc[tc.length - 1]);
      const cut = pointAlongLineFromEnd(tc, targetAtStart, JOIN.TRIM_M);
      if (!cut) return { ok: false, reason: "Could not find a cut point on the target." };
      const Q = cut.coordinates;
      const b0 = asLonLat(tc[cut.segIndex]);
      const b1 = asLonLat(tc[cut.segIndex + 1]);
      const A = asLonLat(ep.atStart ? coords[1] : coords[coords.length - 2]);
      if (!b0 || !b1 || !A || !P) return { ok: false, reason: "Missing geometry." };
      const m = metersPerDegree(Q[1]);
      const dx = (b1[0] - b0[0]) * m.x;
      const dy = (b1[1] - b0[1]) * m.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.05) return { ok: false, reason: "Degenerate target geometry." };
      const nx = -dy / len;
      const ny = dx / len;
      const sideA = (A[0] - Q[0]) * m.x * nx + (A[1] - Q[1]) * m.y * ny;
      const sign = Math.abs(sideA) >= 0.2 ? Math.sign(sideA) : 1;
      const offset = TOPO.OVERSHOOT_M;
      const K = [Q[0] + sign * nx * offset / m.x, Q[1] + sign * ny * offset / m.y];
      const X = [Q[0] - sign * nx * offset / m.x, Q[1] - sign * ny * offset / m.y];
      const original = coords.map((c) => [Number(c[0]), Number(c[1])]);
      const moveTo = async (pt) => await nodes.moveNode({ id: ep.nodeId, geometry: { type: "Point", coordinates: pt } });
      const restore = async () => {
        try {
          await moveTo(P);
        } catch (e) {
        }
        try {
          await segments.updateSegment({
            segmentId: ep.segmentId,
            geometry: { type: "LineString", coordinates: original }
          });
        } catch (e) {
        }
      };
      try {
        await moveTo(X);
        const movedSeg = await liveSegment(ep.segmentId);
        const moved = (movedSeg?.geometry?.coordinates || []).map((c) => [Number(c[0]), Number(c[1])]);
        if (moved.length < 2) throw new Error("Segment geometry missing after move.");
        if (ep.atStart) moved.splice(1, 0, K);
        else moved.splice(moved.length - 1, 0, K);
        await segments.updateSegment({
          segmentId: ep.segmentId,
          geometry: { type: "LineString", coordinates: moved }
        });
      } catch (error) {
        await restore();
        return { ok: false, reason: `Could not bend the road end: ${error?.message || error}` };
      }
      const sourceSeg = await liveSegment(ep.segmentId);
      const targetOwner = findCreatedOwner(liveTarget.id);
      const result = await addIntersectionPreservingRoadTypes(
        ep.segmentId,
        Number(liveTarget.id),
        Number(sourceSeg?.roadType),
        Number(liveTarget.roadType)
      );
      if (!result.ok) {
        await restore();
        return { ok: false, reason: result.reason };
      }
      if (targetOwner) {
        replaceCreatedSegmentId(targetOwner.value, Number(liveTarget.id), result.targetSplits);
      }
      const notes = [];
      if (result.restoreFailures?.length) {
        notes.push(`Road type restore failed: ${result.restoreFailures.join(" | ")}`);
      }
      const stubId = await findStubSegment(result.sourceSplits, X);
      if (stubId != null) {
        try {
          await segments.deleteSegment({ segmentId: stubId });
        } catch (error) {
          notes.push(`Helper stub ${stubId} could not be deleted; delete it manually.`);
          const stub = await liveSegment(stubId);
          for (const s of [true, false]) {
            const n = segmentEndNodeId(stub, s);
            if (n != null) memo?.skipNodes?.add(n);
          }
        }
      }
      const kept = (result.sourceSplits || []).map(Number).filter((id) => id !== stubId);
      if (ep.owner) replaceCreatedSegmentId(ep.owner, ep.segmentId, kept);
      const endPiece = await findStubSegment(result.targetSplits, targetEndPoint);
      if (endPiece != null) {
        if (endDegree <= 1) {
          try {
            await segments.deleteSegment({ segmentId: endPiece });
            if (targetOwner) removeCreatedSegmentId(targetOwner.value, endPiece);
            else notes.push(`Existing road ${liveTarget.id} was shortened by ${JOIN.TRIM_M} m to create the junction.`);
          } catch (error) {
            notes.push(`End piece ${endPiece} could not be deleted: ${error?.message || error}`);
          }
        } else {
          const others = (await getNodeConnectedSegmentIds(targetEndNode)).filter((id) => id !== endPiece);
          let merged = false;
          if (others.length === 1 && typeof segments.mergeSegments === "function") {
            try {
              await segments.mergeSegments({ segmentIds: [endPiece, others[0]] });
              merged = true;
            } catch (e) {
            }
          }
          if (!merged) {
            notes.push(`A ${JOIN.TRIM_M} m segment (#${endPiece}) was left next to node ${targetEndNode}; fix it manually.`);
          }
        }
      }
      for (const id of kept) {
        const seg = await liveSegment(id);
        const c = (seg?.geometry?.coordinates || []).map((p) => [Number(p[0]), Number(p[1])]);
        const k = c.findIndex((p, index) => index > 0 && index < c.length - 1 && distanceM(p, K) < 0.3);
        if (k > 0) {
          c.splice(k, 1);
          try {
            await segments.updateSegment({ segmentId: id, geometry: { type: "LineString", coordinates: c } });
          } catch (e) {
          }
        }
      }
      log("End-to-end junction created:", { segment: ep.segmentId, target: liveTarget.id, stubId, endPiece });
      return { ok: true, warning: notes.length ? notes.join(" ") : null };
    }
    async function joinThroughPassNode(ep, P, coords, targetEndNode, memo) {
      const segments = wmeSegments();
      const connected = await getNodeConnectedSegmentIds(targetEndNode);
      const nodeObj = await getNodeById(targetEndNode);
      const where = fmtPoint(nodeObj?.geometry?.coordinates);
      if (!BATCH.ALLOW_MERGE_JOIN || connected.length !== 2) {
        return {
          ok: false,
          manual: true,
          reason: `Node ${targetEndNode} at ${where} already joins ${connected.length} roads; connect it manually (drag the road end onto the node).`
        };
      }
      if (typeof segments?.mergeSegments !== "function") {
        return { ok: false, reason: "Segments.mergeSegments() is unavailable." };
      }
      const nodePoint = asLonLat(nodeObj?.geometry?.coordinates);
      const [idA, idB] = connected;
      const farEnd = (seg) => {
        const c = seg?.geometry?.coordinates || [];
        if (c.length < 2 || !nodePoint) return null;
        return distanceM(c[0], nodePoint) <= distanceM(c[c.length - 1], nodePoint) ? asLonLat(c[c.length - 1]) : asLonLat(c[0]);
      };
      const [segA, segB] = await Promise.all([liveSegment(idA), liveSegment(idB)]);
      const farA = farEnd(segA);
      const farB = farEnd(segB);
      if (!nodePoint || !farA || !farB) return { ok: false, reason: "Geometry missing around the node." };
      const ownerA = findCreatedOwner(idA);
      const ownerB = findCreatedOwner(idB);
      try {
        await segments.mergeSegments({ segmentIds: [idA, idB] });
      } catch (error) {
        return {
          ok: false,
          reason: `Node ${targetEndNode} could not be removed (${error?.message || error}). Connect it manually.`
        };
      }
      const all = await allSegments();
      const merged = all.find((s) => {
        const c = s?.geometry?.coordinates || [];
        if (c.length < 3) return false;
        const a = c[0];
        const b = c[c.length - 1];
        return distanceM(a, farA) < 0.5 && distanceM(b, farB) < 0.5 || distanceM(a, farB) < 0.5 && distanceM(b, farA) < 0.5;
      });
      if (!merged) return { ok: false, reason: "Merged segment could not be found." };
      const mergedId = Number(merged.id);
      if (ownerA) replaceCreatedSegmentId(ownerA.value, idA, [mergedId]);
      if (ownerB) {
        if (ownerA && ownerB.value === ownerA.value) removeCreatedSegmentId(ownerB.value, idB);
        else replaceCreatedSegmentId(ownerB.value, idB, [mergedId]);
      }
      const near = nearestPointOnLine(P, merged.geometry.coordinates);
      const r = near ? await connectEndpointByOvershoot(ep, P, coords, merged, near, memo) : { ok: false, reason: "No crossing point." };
      if (!r.ok) {
        try {
          const result = await segments.splitSegment({
            segmentId: mergedId,
            splitPoint: { type: "Point", coordinates: nodePoint }
          });
          const ids = (Array.isArray(result) ? result : []).map((x) => x && typeof x === "object" ? x.id : x).map(Number).filter(Number.isFinite);
          const owner = ownerA || ownerB;
          if (owner && ids.length) replaceCreatedSegmentId(owner.value, mergedId, ids);
        } catch (e) {
        }
        return { ok: false, reason: `Crossing through node ${targetEndNode} failed: ${r.reason}` };
      }
      log("Joined through pass node:", { node: targetEndNode, segment: ep.segmentId, merged: mergedId });
      return { ok: true, warning: r.warning || null };
    }
    async function splitOwnerAlong(owner, line, distance) {
      for (const nudge of [0, 1, -1, 2, -2]) {
        const at = pointAlongLineFromEnd(line, true, distance + nudge)?.coordinates;
        if (!at || line.some((vertex) => distanceM(vertex, at) < 0.5)) continue;
        let host = null;
        for (const raw of owner?.segmentIds || []) {
          const seg = await liveSegment(raw);
          const c = seg?.geometry?.coordinates;
          if (!c || c.length < 2) continue;
          const near = nearestPointOnLine(at, c);
          if (near && near.distance < 0.3 && Math.min(near.distToStart, near.distToEnd) > 1) {
            host = Number(raw);
            break;
          }
        }
        if (host != null && await splitCreatedSegment(host, at)) return true;
      }
      return false;
    }
    async function splitLoopBeforeSelfJunction(owner, point, stats) {
      const end = await findOwnerSegmentEndingAt(owner, point);
      const pass = await findOwnerSegmentThrough(owner, point);
      if (!end || !pass || end.id !== pass.id) return;
      const coords = pass.segment.geometry.coordinates.map((p) => [Number(p[0]), Number(p[1])]);
      const k = pass.vertexIndex;
      const loop = end.atStart ? coords.slice(0, k + 1) : coords.slice(k).reverse();
      const loopLength = lineLengthM(loop);
      if (loopLength < MIN_LOOP_M) {
        stats.warnings.push(`Loop at ${fmtPoint(point)} is only ${loopLength.toFixed(0)} m long and was left unjoined. Join it by hand.`);
        return;
      }
      let cuts = 0;
      for (const share of [1 / 3, 2 / 3]) {
        if (await splitOwnerAlong(owner, loop, loopLength * share)) cuts++;
      }
      stats.loopSplits = (stats.loopSplits || 0) + cuts;
      if (cuts === 2) {
        await runLog.ok(`Loop at ${fmtPoint(point)} (${loopLength.toFixed(0)} m) cut into three segments before joining its end`);
      } else {
        stats.warnings.push(`Loop at ${fmtPoint(point)}: only ${cuts} of 2 cuts worked. Check the junction there.`);
      }
    }
    async function splitLinesJoinedAtBothEnds(network, stats) {
      const { strokes, edges } = network;
      const passed = /* @__PURE__ */ new Set();
      for (const stroke of strokes) {
        if (!stroke.owner) continue;
        stroke.list.forEach((item, k) => {
          if (k === stroke.list.length - 1) return;
          const edge = edges[item.edge];
          passed.add(item.reversed ? edge.from : edge.to);
        });
      }
      for (const stroke of strokes) {
        if (!stroke.owner) continue;
        const seq = stroke.nodeSeq;
        if (!passed.has(seq[0]) || !passed.has(seq[seq.length - 1])) continue;
        const id = stroke.owner.segmentIds[0];
        const coords = await segmentCoords(id);
        if (coords.length < 2) continue;
        const at = lineLengthM(coords) >= MIN_SEPARATE_GAP_M ? await splitBetween(id, coords, coords[0], coords[coords.length - 1]) : null;
        if (at) {
          stats.loopSplits = (stats.loopSplits || 0) + 1;
          await runLog.ok(`Line ${stroke.index + 1} ends on other roads at both ends: node added in its middle at ${fmtPoint(at)}`);
        } else {
          stats.warnings.push(
            `Line ${stroke.index + 1} ends on other roads at both ends and could not get a node in its middle. Check it after the build.`
          );
        }
      }
    }
    async function fixTwoSegmentLoops(stats) {
      const failed = /* @__PURE__ */ new Set();
      for (let pass = 0; pass < 60; pass++) {
        const seen = /* @__PURE__ */ new Map();
        let fixed = false;
        for (const id of getCreatedSegmentIdSet()) {
          const seg = await liveSegment(id);
          const from = segmentEndNodeId(seg, true);
          const to = segmentEndNodeId(seg, false);
          if (!seg || from == null || to == null || from === to) continue;
          const key = from < to ? `${from}|${to}` : `${to}|${from}`;
          if (failed.has(key)) continue;
          const otherId = seen.get(key);
          if (otherId == null) {
            seen.set(key, id);
            continue;
          }
          const other = await liveSegment(otherId);
          const lengthA = lineLengthM(other?.geometry?.coordinates);
          const lengthB = lineLengthM(seg.geometry?.coordinates);
          const pick = lengthA >= lengthB ? other : seg;
          const coords = (pick?.geometry?.coordinates || []).map((p) => [Number(p[0]), Number(p[1])]);
          const length = Math.max(lengthA, lengthB);
          let done = false;
          if (coords.length >= 2 && length >= 6) {
            for (const nudge of [0, 1, -1, 2, -2]) {
              const at = pointAlongLineFromEnd(coords, true, length / 2 + nudge)?.coordinates;
              if (!at || coords.some((vertex) => distanceM(vertex, at) < 0.5)) continue;
              if (await splitCreatedSegment(Number(pick.id), at)) {
                done = true;
                await runLog.ok(`Two-segment loop ${otherId} / ${id}: node added in the middle of ${pick.id} at ${fmtPoint(at)}`);
                break;
              }
            }
          }
          if (done) {
            stats.loopSplits = (stats.loopSplits || 0) + 1;
            fixed = true;
            break;
          }
          failed.add(key);
          stats.warnings.push(
            `WME ${otherId} and ${id} join the same two nodes (a two-segment loop) and could not be split. Add a node to one of them by hand.`
          );
        }
        if (!fixed) break;
      }
    }
    async function ensureNoClosedLoopSegment(segId, stats) {
      const id = Number(segId);
      if (!getCreatedSegmentIdSet().has(id)) return true;
      const seg = await liveSegment(id);
      if (!seg) return false;
      const from = segmentEndNodeId(seg, true);
      const to = segmentEndNodeId(seg, false);
      if (from == null || to == null || from !== to) return true;
      const coords = (seg.geometry?.coordinates || []).map((p) => [Number(p[0]), Number(p[1])]);
      const length = lineLengthM(coords);
      if (coords.length < 2 || length < 6) return false;
      for (const nudge of [0, 1, -1, 2, -2]) {
        const at = pointAlongLineFromEnd(coords, true, length / 2 + nudge)?.coordinates;
        if (!at || coords.some((vertex) => distanceM(vertex, at) < 0.5)) continue;
        if (await splitCreatedSegment(id, at)) {
          if (stats) stats.loopSplits = (stats.loopSplits || 0) + 1;
          await runLog.ok(`Closed-loop segment ${id} (${length.toFixed(0)} m) split in its middle at ${fmtPoint(at)} before junction`);
          return true;
        }
      }
      return false;
    }
    async function batchCross(ownerA, ownerB, point, stats) {
      const preA = await findOwnerSegmentThrough(ownerA, point);
      const preB = await findOwnerSegmentThrough(ownerB, point);
      if (preA && !await ensureNoClosedLoopSegment(preA.id, stats)) {
        stats.warnings.push(`Crossing at ${fmtPoint(point)}: closed-loop segment ${preA.id} could not be split first. Join by hand.`);
        return;
      }
      if (preB && !await ensureNoClosedLoopSegment(preB.id, stats)) {
        stats.warnings.push(`Crossing at ${fmtPoint(point)}: closed-loop segment ${preB.id} could not be split first. Join by hand.`);
        return;
      }
      const ready = await separateBeforeJunction(
        () => findOwnerSegmentThrough(ownerA, point),
        () => findOwnerSegmentThrough(ownerB, point),
        point,
        stats
      );
      if (!ready) return;
      const segments = wmeSegments();
      const a = await findOwnerSegmentThrough(ownerA, point);
      const b = await findOwnerSegmentThrough(ownerB, point);
      if (!a || !b) {
        stats.warnings.push(`A crossing at ${fmtPoint(point)} could not be located.`);
        return;
      }
      const attempt = async () => {
        const [segA, segB] = await Promise.all([liveSegment(a.id), liveSegment(b.id)]);
        return await addIntersectionPreservingRoadTypes(
          a.id,
          b.id,
          Number(segA?.roadType),
          Number(segB?.roadType)
        );
      };
      let r = await attempt();
      if (!r.ok) {
        const segB = await liveSegment(b.id);
        const original = (segB?.geometry?.coordinates || []).map((p) => [Number(p[0]), Number(p[1])]);
        const k = original.findIndex(
          (p, i) => i > 0 && i < original.length - 1 && distanceM(p, point) <= BATCH.POINT_EPS_M
        );
        if (k > 0) {
          const prev = original[k - 1];
          const next = original[k + 1];
          const V = original[k];
          const m = metersPerDegree(V[1]);
          const chord = [(next[0] - prev[0]) * m.x, (next[1] - prev[1]) * m.y];
          const cl = Math.hypot(chord[0], chord[1]) || 1;
          const offsets = [
            [-chord[1] / cl, chord[0] / cl],
            [chord[1] / cl, -chord[0] / cl]
          ];
          const tryGeometry = async (coords) => {
            try {
              await segments.updateSegment({ segmentId: b.id, geometry: { type: "LineString", coordinates: coords } });
              return await attempt();
            } catch (error) {
              return { ok: false, reason: error?.message || String(error) };
            }
          };
          for (const o of offsets) {
            const shifted = original.map((p) => p.slice());
            shifted[k] = [V[0] + o[0] * 0.3 / m.x, V[1] + o[1] * 0.3 / m.y];
            r = await tryGeometry(shifted);
            if (r.ok) break;
          }
          if (!r.ok) r = await tryGeometry(original.filter((_, i) => i !== k));
          if (!r.ok) {
            try {
              await segments.updateSegment({ segmentId: b.id, geometry: { type: "LineString", coordinates: original } });
            } catch (e) {
            }
          }
        }
      }
      if (!r.ok) {
        stats.warnings.push(`Crossing ${a.id}/${b.id} at ${fmtPoint(point)}: ${r.reason}`);
        return;
      }
      replaceCreatedSegmentId(ownerA, a.id, r.sourceSplits);
      replaceCreatedSegmentId(ownerB, b.id, r.targetSplits);
      for (const pieceId of [...r.sourceSplits, ...r.targetSplits]) {
        const piece = await liveSegment(pieceId);
        const shape = await segmentCoords(pieceId);
        if (!piece || shape.length < 2) continue;
        const [fromConn, toConn] = await Promise.all([
          getNodeConnectedSegmentIds(segmentEndNodeId(piece, true)),
          getNodeConnectedSegmentIds(segmentEndNodeId(piece, false))
        ]);
        if (!fromConn.includes(Number(pieceId)) || !toConn.includes(Number(pieceId))) continue;
        try {
          await segments.updateSegment({ segmentId: pieceId, geometry: { type: "LineString", coordinates: shape } });
        } catch (error) {
          log("Rewriting the shape after a crossing failed:", pieceId, error);
        }
      }
      stats.crossings++;
      await runLog.ok(`X crossing ${a.id} x ${b.id} at ${fmtPoint(point)} -> ${[...r.sourceSplits, ...r.targetSplits].join(",")}`);
    }
    async function batchTee(endOwner, passOwner, point, stats, memo) {
      if (endOwner && endOwner === passOwner) await splitLoopBeforeSelfJunction(endOwner, point, stats);
      const preEnd = await findOwnerSegmentEndingAt(endOwner, point);
      const prePass = await findOwnerSegmentThrough(passOwner, point);
      if (preEnd && !await ensureNoClosedLoopSegment(preEnd.id, stats)) {
        stats.warnings.push(`T-junction at ${fmtPoint(point)}: closed-loop segment ${preEnd.id} could not be split first. Join by hand.`);
        return;
      }
      if (prePass && !await ensureNoClosedLoopSegment(prePass.id, stats)) {
        stats.warnings.push(`T-junction at ${fmtPoint(point)}: closed-loop segment ${prePass.id} could not be split first. Join by hand.`);
        return;
      }
      const ready = await separateBeforeJunction(
        () => findOwnerSegmentEndingAt(endOwner, point),
        () => findOwnerSegmentThrough(passOwner, point),
        point,
        stats
      );
      if (!ready) return;
      const end = await findOwnerSegmentEndingAt(endOwner, point);
      if (!end) {
        let nearest = Infinity;
        for (const raw of endOwner?.segmentIds || []) {
          const seg = await liveSegment(raw);
          const c = seg?.geometry?.coordinates;
          if (!c || c.length < 2) continue;
          nearest = Math.min(nearest, distanceM(c[0], point), distanceM(c[c.length - 1], point));
        }
        stats.warnings.push(
          `T-junction end at ${fmtPoint(point)} could not be located (nearest end of that line is ${Number.isFinite(nearest) ? nearest.toFixed(1) + " m" : "unknown"}). Connect manually.`
        );
        return;
      }
      const coords = end.segment.geometry.coordinates;
      const P = asLonLat(end.atStart ? coords[0] : coords[coords.length - 1]);
      const ep = {
        segmentId: end.id,
        nodeId: segmentEndNodeId(end.segment, end.atStart),
        atStart: end.atStart,
        owner: endOwner
      };
      const pass = await findOwnerSegmentThrough(passOwner, point);
      if (pass) {
        const near = nearestPointOnLine(P, pass.segment.geometry.coordinates);
        const r2 = await connectEndpointByOvershoot(ep, P, coords, pass.segment, near, memo);
        if (r2.ok) {
          stats.tees++;
          await runLog.ok(`T junction ${end.id} -> ${pass.id} at ${fmtPoint(point)}${r2.warning ? ` (${r2.warning})` : ""}`);
          if (r2.warning) stats.warnings.push(r2.warning);
          return;
        }
        await runLog.fail(`T junction ${end.id} -> ${pass.id} at ${fmtPoint(point)}: ${r2.reason}`);
        const passNow = await liveSegment(pass.id);
        const pc = passNow?.geometry?.coordinates || [];
        if (pc.length >= 2) {
          const atStart = distanceM(pc[0], point) <= distanceM(pc[pc.length - 1], point);
          const endPoint = atStart ? pc[0] : pc[pc.length - 1];
          if (distanceM(endPoint, point) <= 3) {
            const retry = await connectEndpointToTargetEnd(ep, P, coords, passNow, atStart, memo);
            if (retry.ok) {
              stats.tees++;
              await runLog.ok(`T junction (retry as end join) ${end.id} -> ${pass.id} at ${fmtPoint(point)}`);
              if (retry.warning) stats.warnings.push(retry.warning);
              return;
            }
            await runLog.fail(`T junction retry ${end.id} -> ${pass.id}: ${retry.reason}`);
          }
        }
        stats.warnings.push(`T-junction ${end.id} -> ${pass.id} at ${fmtPoint(point)}: ${r2.reason}`);
        return;
      }
      const endHit = await findOwnerSegmentEndingAt(passOwner, point, end.id);
      if (!endHit) {
        stats.warnings.push(`T-junction for ${end.id} at ${fmtPoint(point)} could not be located.`);
        return;
      }
      const merged = await mergeNodesUsingWmeAction(ep.nodeId, segmentEndNodeId(endHit.segment, endHit.atStart));
      if (merged.ok) {
        stats.tees++;
        await runLog.ok(`Node merge ${end.id} -> ${endHit.id} at ${fmtPoint(point)} (${merged.method})`);
        return;
      }
      const r = await connectEndpointToTargetEnd(ep, P, coords, endHit.segment, endHit.atStart, memo);
      if (r.ok) {
        stats.tees++;
        await runLog.ok(`End join ${end.id} -> ${endHit.id} at ${fmtPoint(point)}${r.warning ? ` (${r.warning})` : ""}`);
        if (r.warning) stats.warnings.push(r.warning);
      } else {
        stats.warnings.push(`Junction ${end.id} -> ${endHit.id} at ${fmtPoint(point)}: ${r.reason}`);
      }
    }
    async function batchEndJoin(ownerA, ownerB, point, stats, memo) {
      if (!ownerA || !ownerB || ownerA === ownerB) return false;
      const preA = await findOwnerSegmentEndingAt(ownerA, point);
      const preB = await findOwnerSegmentEndingAt(ownerB, point, preA?.id);
      if (preA && !await ensureNoClosedLoopSegment(preA.id, stats)) return false;
      if (preB && !await ensureNoClosedLoopSegment(preB.id, stats)) return false;
      const ready = await separateBeforeJunction(
        () => findOwnerSegmentEndingAt(ownerA, point),
        async () => {
          const a = await findOwnerSegmentEndingAt(ownerA, point);
          return await findOwnerSegmentEndingAt(ownerB, point, a?.id);
        },
        point,
        stats
      );
      if (!ready) return false;
      const endA = await findOwnerSegmentEndingAt(ownerA, point);
      const endB = await findOwnerSegmentEndingAt(ownerB, point, endA?.id);
      if (!endA || !endB || endA.id === endB.id) return false;
      const coordsA = endA.segment.geometry.coordinates;
      const PA = asLonLat(endA.atStart ? coordsA[0] : coordsA[coordsA.length - 1]);
      const epA = {
        segmentId: endA.id,
        nodeId: segmentEndNodeId(endA.segment, endA.atStart),
        atStart: endA.atStart,
        owner: ownerA
      };
      const merged = await mergeNodesUsingWmeAction(epA.nodeId, segmentEndNodeId(endB.segment, endB.atStart));
      if (merged.ok) {
        stats.tees++;
        await runLog.ok(`End node merge ${endA.id} -> ${endB.id} at ${fmtPoint(point)} (${merged.method})`);
        return true;
      }
      const r = await connectEndpointToTargetEnd(epA, PA, coordsA, endB.segment, endB.atStart, memo);
      if (r.ok) {
        stats.tees++;
        await runLog.ok(`End join ${endA.id} -> ${endB.id} at ${fmtPoint(point)}${r.warning ? ` (${r.warning})` : ""}`);
        if (r.warning) stats.warnings.push(r.warning);
        return true;
      }
      await runLog.fail(`End join ${endA.id} -> ${endB.id} at ${fmtPoint(point)}: ${r.reason}`);
      return false;
    }
    async function batchSplit(owner, point, stats) {
      const hit = await findOwnerSegmentThrough(owner, point);
      if (!hit) return;
      const c = hit.segment.geometry.coordinates;
      const V = asLonLat(c[hit.vertexIndex]);
      const next = asLonLat(c[hit.vertexIndex + 1]);
      const candidates = [point];
      if (V && next) {
        const leg = distanceM(V, next);
        if (leg > 0.8) {
          const t = 0.3 / leg;
          candidates.push([V[0] + (next[0] - V[0]) * t, V[1] + (next[1] - V[1]) * t]);
        }
      }
      let lastError = null;
      for (const splitAt of candidates) {
        try {
          const result = await wmeSegments().splitSegment({
            segmentId: hit.id,
            splitPoint: { type: "Point", coordinates: splitAt }
          });
          const ids = (Array.isArray(result) ? result : []).map((x) => x && typeof x === "object" ? x.id : x).map(Number).filter(Number.isFinite);
          if (ids.length) replaceCreatedSegmentId(owner, hit.id, ids);
          stats.splits++;
          return;
        } catch (error) {
          lastError = error;
        }
      }
      stats.warnings.push(`Split ${hit.id}: ${lastError?.message || lastError}`);
    }
    async function runBatchJunctions(network, stats, memo) {
      const { strokes, edges, nodeCoord } = network;
      const passing = /* @__PURE__ */ new Map();
      const ending = /* @__PURE__ */ new Map();
      const push = (map, nid, value) => {
        if (!map.has(nid)) map.set(nid, []);
        map.get(nid).push(value);
      };
      for (const stroke of strokes) {
        if (!stroke.owner) continue;
        stroke.list.forEach((item, k) => {
          const edge = edges[item.edge];
          const entryNode = item.reversed ? edge.to : edge.from;
          const exitNode = item.reversed ? edge.from : edge.to;
          if (k === 0) push(ending, entryNode, { stroke });
          if (k === stroke.list.length - 1) push(ending, exitNode, { stroke });
          else push(passing, exitNode, { stroke, before: item, after: stroke.list[k + 1] });
        });
      }
      const nodeIds = /* @__PURE__ */ new Set([...passing.keys(), ...ending.keys()]);
      for (const nid of nodeIds) {
        const pass = passing.get(nid) || [];
        if (pass.length < 2) continue;
        for (let i = 1; i < pass.length; i++) {
          if (pass[i].stroke === pass[0].stroke) continue;
          await batchCross(pass[0].stroke.owner, pass[i].stroke.owner, nodeCoord.get(nid), stats);
        }
      }
      for (const nid of nodeIds) {
        const pass = passing.get(nid) || [];
        const ends = ending.get(nid) || [];
        if (!pass.length || !ends.length) continue;
        for (const e of ends) {
          await batchTee(e.stroke.owner, pass[0].stroke.owner, nodeCoord.get(nid), stats, memo);
        }
      }
      for (const nid of nodeIds) {
        const pass = passing.get(nid) || [];
        if (pass.length !== 1 || (ending.get(nid) || []).length) continue;
        const p = pass[0];
        if (batchEdgeSignature(p.before, network) !== batchEdgeSignature(p.after, network)) {
          await batchSplit(p.stroke.owner, nodeCoord.get(nid), stats);
        }
      }
      const joinedEndNodes = /* @__PURE__ */ new Set();
      for (const nid of nodeIds) {
        const pass = passing.get(nid) || [];
        const ends = ending.get(nid) || [];
        if (pass.length || ends.length < 2) continue;
        if (ends.length === 2 && ends[0].stroke !== ends[1].stroke) {
          if (await batchEndJoin(ends[0].stroke.owner, ends[1].stroke.owner, nodeCoord.get(nid), stats, memo)) {
            joinedEndNodes.add(nid);
          }
        }
      }
      network.selfJoinPoints = [...nodeIds].filter((nid) => !joinedEndNodes.has(nid) && !(passing.get(nid) || []).length && (ending.get(nid) || []).length >= 2).map((nid) => nodeCoord.get(nid));
    }
    function reportUnjoinedPlaces(network, stats) {
      for (const stroke of network.strokes) {
        if (!stroke.owner) continue;
        const seen = /* @__PURE__ */ new Set();
        for (const nid of stroke.nodeSeq.slice(1, -1)) {
          if (seen.has(nid)) {
            stats.warnings.push(
              `A road line crosses itself at ${fmtPoint(network.nodeCoord.get(nid))} and is not joined there. Add that junction by hand.`
            );
          }
          seen.add(nid);
        }
      }
      if (!BATCH.TOUCH_EXISTING_ROADS) {
        for (const point of network.selfJoinPoints || []) {
          stats.warnings.push(
            `Two new road ends meet at ${fmtPoint(point)} and are not joined. Drag one end onto the other.`
          );
        }
      }
    }
    async function rekeyBatchOwners(network) {
      const perWay = /* @__PURE__ */ new Map();
      for (const stroke of network.strokes) {
        if (!stroke.owner) continue;
        for (const raw of stroke.owner.segmentIds) {
          const seg = await liveSegment(raw);
          const c = seg?.geometry?.coordinates;
          if (!c || c.length < 2) continue;
          const mid = lineMidpoint(c);
          let best = null;
          for (const item of stroke.list) {
            const edge = network.edges[item.edge];
            const near = nearestPointOnLine(mid, edge.coords);
            if (near && (!best || near.distance < best.distance)) {
              best = { distance: near.distance, wayIndex: edge.wayIndex };
            }
          }
          if (!best) continue;
          const osmId = network.ways[best.wayIndex].osmId;
          if (!perWay.has(osmId)) perWay.set(osmId, []);
          perWay.get(osmId).push(Number(raw));
        }
        createdWmeSegments.delete(stroke.key);
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      for (const [osmId, ids] of perWay) {
        const way = network.ways.find((w) => w.osmId === osmId);
        createdWmeSegments.set(osmId, {
          segmentId: ids[0],
          segmentIds: [...new Set(ids)],
          osmId,
          name: getOsmStreetName(way?.tags || {}),
          createdAt: now,
          propertiesApplied: false,
          batch: true,
          draftFingerprint: ""
        });
        if (way?.item) way.item.wmeCreatedSegmentId = ids[0];
      }
    }
    async function logOpenEndsNearExisting(network, stats) {
      const all = await allSegments();
      const createdIds = getCreatedSegmentIdSet();
      const existing = all.filter((s) => s?.geometry && !createdIds.has(Number(s.id)));
      let count = 0;
      for (const entry of getCreatedEntries()) {
        if (!entry.value.batch) continue;
        for (const raw of entry.value.segmentIds) {
          const seg = await liveSegment(raw);
          const c = seg?.geometry?.coordinates;
          if (!c || c.length < 2) continue;
          for (const atStart of [true, false]) {
            const nodeId = segmentEndNodeId(seg, atStart);
            if ((await getNodeConnectedSegmentIds(nodeId)).length !== 1) continue;
            const P = asLonLat(atStart ? c[0] : c[c.length - 1]);
            const box = pointBox(P, TOPO.CREATED_SNAP_M + 1);
            let best = null;
            for (const t of existing) {
              if (!boxesOverlap(box, geometryBounds(t.geometry))) continue;
              const near = nearestPointOnLine(P, t.geometry.coordinates);
              if (near && near.distance <= TOPO.CREATED_SNAP_M && (!best || near.distance < best.d)) {
                best = { d: near.distance, id: t.id };
              }
            }
            if (best) {
              count++;
              await runLog.add(`OPEN END WME ${seg.id} at ${fmtPoint(P)} -> existing ${best.id} (${best.d.toFixed(1)} m) \u2014 connect manually`);
            }
          }
        }
      }
      const ours = [];
      for (const id of createdIds) {
        const s = await liveSegment(id);
        if (s?.geometry?.coordinates?.length >= 2) {
          ours.push({
            coords: s.geometry.coordinates,
            box: expandBox(geometryBounds(s.geometry), TOPO.EXISTING_DEAD_END_SNAP_M + 1)
          });
        }
      }
      for (const t of existing) {
        const tc = t.geometry?.coordinates;
        if (!Array.isArray(tc) || tc.length < 2) continue;
        for (const atStart of [true, false]) {
          const nodeId = segmentEndNodeId(t, atStart);
          if (nodeId == null || !await getNodeById(nodeId) || (await getNodeConnectedSegmentIds(nodeId)).length !== 1) continue;
          const P = asLonLat(atStart ? tc[0] : tc[tc.length - 1]);
          if (!P) continue;
          let gap = Infinity;
          for (const o of ours) {
            if (!o.box || P[0] < o.box.minX || P[0] > o.box.maxX || P[1] < o.box.minY || P[1] > o.box.maxY) continue;
            const near = nearestPointOnLine(P, o.coords);
            if (near && near.distance < gap) gap = near.distance;
          }
          if (gap <= TOPO.EXISTING_DEAD_END_SNAP_M) {
            stats.warnings.push(
              `Existing road ${t.id} has a dead end at ${fmtPoint(P)}, ${gap.toFixed(1)} m from a new road, and is not joined to it. Drag that end onto the new road.`
            );
          }
        }
      }
      stats.openEnds = count;
    }
    async function collectDanglingEndpoints(all, createdIds) {
      const result = [];
      const createdBoxes = [];
      for (const entry of getCreatedEntries()) {
        for (const rawId of entry.value.segmentIds) {
          const seg = await liveSegment(rawId);
          if (!seg?.geometry || !await segmentNodesLoaded(seg)) continue;
          createdBoxes.push(expandBox(geometryBounds(seg.geometry), TOPO.EXISTING_DEAD_END_SNAP_M + 1));
          for (const atStart of [true, false]) {
            const nodeId = segmentEndNodeId(seg, atStart);
            if ((await getNodeConnectedSegmentIds(nodeId)).length !== 1) continue;
            result.push({
              segmentId: Number(seg.id),
              nodeId,
              atStart,
              owner: entry.value,
              snapM: TOPO.CREATED_SNAP_M,
              onlyCreatedTargets: false
            });
          }
        }
      }
      if (TOPO.CONNECT_EXISTING_DEAD_ENDS && createdBoxes.length) {
        for (const seg of all) {
          const id = Number(seg?.id);
          if (!Number.isFinite(id) || createdIds.has(id) || !seg.geometry) continue;
          const box = geometryBounds(seg.geometry);
          if (!createdBoxes.some((b) => boxesOverlap(b, box))) continue;
          if (!await segmentNodesLoaded(seg)) continue;
          for (const atStart of [true, false]) {
            const nodeId = segmentEndNodeId(seg, atStart);
            if ((await getNodeConnectedSegmentIds(nodeId)).length !== 1) continue;
            result.push({
              segmentId: id,
              nodeId,
              atStart,
              owner: null,
              snapM: TOPO.EXISTING_DEAD_END_SNAP_M,
              onlyCreatedTargets: true
            });
          }
        }
      }
      return result;
    }
    async function tryConnectEndpoint(ep, all, createdIds, stats, memo) {
      const seg = await liveSegment(ep.segmentId);
      const coords = seg?.geometry?.coordinates;
      if (!coords || coords.length < 2) return false;
      const P = asLonLat(ep.atStart ? coords[0] : coords[coords.length - 1]);
      if (!P) return false;
      const searchBox = pointBox(P, ep.snapM + 1);
      let bestNode = null;
      let bestLine = null;
      for (const target of all) {
        const tid = Number(target?.id);
        if (!Number.isFinite(tid) || tid === ep.segmentId || !target.geometry) continue;
        if (ep.onlyCreatedTargets && !createdIds.has(tid)) continue;
        if (memo.failed.has(`${ep.nodeId}>${tid}`)) continue;
        if (!boxesOverlap(searchBox, geometryBounds(target.geometry))) continue;
        const tc = target.geometry.coordinates;
        const near = nearestPointOnLine(P, tc);
        if (!near || near.distance > ep.snapM) continue;
        if (!await segmentNodesLoaded(target)) {
          memo.unloaded.add(tid);
          continue;
        }
        for (const atStart of [true, false]) {
          const nid = segmentEndNodeId(target, atStart);
          if (nid == null || nid === ep.nodeId || memo.skipNodes.has(nid)) continue;
          const d = distanceM(P, atStart ? tc[0] : tc[tc.length - 1]);
          if (d <= TOPO.NODE_SNAP_M && (!bestNode || d < bestNode.distance)) {
            bestNode = { distance: d, nodeId: nid, targetId: tid };
          }
        }
        if (!bestLine || near.distance < bestLine.near.distance) bestLine = { near, target };
      }
      let mode = null;
      if (bestNode && (!bestLine || bestNode.distance <= bestLine.near.distance + 0.5)) {
        mode = "node";
      } else if (bestLine) {
        const n = bestLine.near;
        if (Math.min(n.distToStart, n.distToEnd) < TOPO.NODE_SNAP_M) {
          const atStart = n.distToStart <= n.distToEnd;
          const nid = segmentEndNodeId(bestLine.target, atStart);
          if (nid != null && nid !== ep.nodeId && !memo.skipNodes.has(nid)) {
            bestNode = { distance: n.distance, nodeId: nid, targetId: Number(bestLine.target.id) };
            mode = "node";
          }
        } else {
          mode = "line";
        }
      }
      if (!mode) return false;
      if (mode === "node") {
        const result2 = await mergeNodesUsingWmeAction(ep.nodeId, bestNode.nodeId);
        if (result2.ok) {
          stats.endpointConnections++;
          return true;
        }
        const target = await liveSegment(bestNode.targetId);
        if (target) {
          const targetAtStart = segmentEndNodeId(target, true) === bestNode.nodeId;
          const joined = await connectEndpointToTargetEnd(ep, P, coords, target, targetAtStart, memo);
          if (joined.ok) {
            stats.endpointConnections++;
            if (joined.warning) stats.warnings.push(joined.warning);
            return true;
          }
          stats.warnings.push(`End-to-end ${ep.segmentId} -> ${bestNode.targetId}: ${joined.reason}`);
        }
        memo.failed.add(`${ep.nodeId}>${bestNode.targetId}`);
        return false;
      }
      const result = await connectEndpointByOvershoot(ep, P, coords, bestLine.target, bestLine.near, memo);
      if (result.ok) {
        stats.endpointConnections++;
        stats.nearMissIntersections++;
        if (result.warning) stats.warnings.push(result.warning);
        return true;
      }
      memo.failed.add(`${ep.nodeId}>${bestLine.target.id}`);
      stats.warnings.push(`T-junction ${ep.segmentId} -> ${bestLine.target.id}: ${result.reason}`);
      return false;
    }
    async function connectToExistingSafely(network, stats, memo) {
      const userInfo = await safeAsyncCall(() => sdk.State.getUserInfo(), null);
      const userRank = userInfo?.rank != null ? Number(userInfo.rank) : NaN;
      const reportedUntracked = /* @__PURE__ */ new Set();
      const existingSplitIds = /* @__PURE__ */ new Set();
      const registerExistingSplits = (oldId, newIds) => {
        existingSplitIds.delete(Number(oldId));
        for (const raw of newIds || []) {
          const n = Number(raw);
          if (Number.isFinite(n)) existingSplitIds.add(n);
        }
      };
      const segmentMidPoint = (s) => {
        const c = s?.geometry?.coordinates;
        if (!Array.isArray(c) || !c.length) return null;
        return asLonLat(c[Math.floor(c.length / 2)]);
      };
      const existingNow = async () => {
        const createdIds = getCreatedSegmentIdSet();
        const all = await allSegments();
        const existing = [];
        for (const s of all) {
          const sid = Number(s?.id);
          if (!Array.isArray(s?.geometry?.coordinates) || s.geometry.coordinates.length < 2) continue;
          if (createdIds.has(sid)) continue;
          const isExisting = sid > 0 || existingSplitIds.has(sid);
          if (!Number.isFinite(sid) || !isExisting) {
            if (Number.isFinite(sid) && !reportedUntracked.has(sid)) {
              reportedUntracked.add(sid);
              const at = segmentMidPoint(s);
              const place = at ? ` at ${fmtPoint(at)}` : "";
              stats.warnings.push(
                `Skipped untracked unsaved segment ${sid}${place} while checking existing roads. Inspect it by hand.`
              );
            }
            continue;
          }
          if (NO_JOIN_TYPES.has(Number(s.roadType))) continue;
          if (segmentElevation(s) !== 0) continue;
          existing.push(s);
        }
        return existing;
      };
      const hasSyncedEndNodes = async (seg) => {
        const sid = Number(seg?.id);
        if (!seg || !Number.isFinite(sid)) return false;
        const from = segmentEndNodeId(seg, true);
        const to = segmentEndNodeId(seg, false);
        if (from == null || to == null) return false;
        const [fromConn, toConn] = await Promise.all([
          getNodeConnectedSegmentIds(from),
          getNodeConnectedSegmentIds(to)
        ]);
        return fromConn.includes(sid) && toConn.includes(sid);
      };
      const angleAt = (lineA, lineB, at) => {
        const direction = (line) => {
          const near = nearestPointOnLine(at, line);
          const p = asLonLat(line[near?.segIndex ?? 0]);
          const q = asLonLat(line[(near?.segIndex ?? 0) + 1]);
          if (!p || !q) return [0, 0];
          const mm = metersPerDegree(p[1]);
          return [(q[0] - p[0]) * mm.x, (q[1] - p[1]) * mm.y];
        };
        const u = direction(lineA);
        const v = direction(lineB);
        const lu = Math.hypot(u[0], u[1]);
        const lv = Math.hypot(v[0], v[1]);
        if (!lu || !lv) return 90;
        return Math.acos(Math.min(1, Math.abs(u[0] * v[0] + u[1] * v[1]) / (lu * lv))) * 180 / Math.PI;
      };
      const refusal = async (t, at, angle) => {
        const tc = t.geometry.coordinates;
        if (!await segmentNodesLoaded(t)) {
          memo.unloaded.add(Number(t.id));
          return "one of its ends is outside the loaded map";
        }
        if (!await hasSyncedEndNodes(t)) {
          return `segment ${t.id} is not listed on one of its end nodes`;
        }
        if (t.junctionId != null) return "it is part of a roundabout";
        if (Number.isFinite(userRank) && Number(t.lockRank ?? 0) > userRank) return "it is locked above your rank";
        if (Math.min(distanceM(at, tc[0]), distanceM(at, tc[tc.length - 1])) < NODE_KEEP_M) {
          return `the meeting point is less than ${NODE_KEEP_M} m from a node that is already there (drag the new road onto that node)`;
        }
        if (angle < MIN_ANGLE_DEG) {
          return `the two roads meet at ${angle.toFixed(0)} degrees, which looks like the same road drawn twice`;
        }
        return "";
      };
      const joinEnd = async (ep) => {
        const seg = await liveSegment(ep.segmentId);
        const coords = seg?.geometry?.coordinates || [];
        const line = coords.map(asLonLat).filter(Boolean);
        if (line.length < 2 || line.length !== coords.length || isGradeSeparated(seg)) return;
        if (!await hasSyncedEndNodes(seg)) {
          const at = segmentMidPoint(seg);
          const place = at ? ` at ${fmtPoint(at)}` : "";
          stats.warnings.push(
            `New road ${ep.segmentId}${place} was not joined: one of its end nodes does not list it. Check it by hand.`
          );
          return;
        }
        if (!await ensureNoClosedLoopSegment(ep.segmentId, stats) || !await liveSegment(ep.segmentId)) return;
        if (!ep.atStart) line.reverse();
        const P = line[0];
        const A = line[1];
        const lastLeg = distanceM(P, A);
        if (lastLeg < 1) return;
        const m = metersPerDegree(P[1]);
        const ux = (P[0] - A[0]) * m.x / lastLeg;
        const uy = (P[1] - A[1]) * m.y / lastLeg;
        const back = Math.min(END_TRIM_M, lastLeg - 1);
        const B = [P[0] - ux * back / m.x, P[1] - uy * back / m.y];
        const F = [P[0] + ux * END_REACH_M / m.x, P[1] + uy * END_REACH_M / m.y];
        const box = expandBox(geometryBounds({ coordinates: [B, F] }), 1);
        let best = null;
        for (const t of await existingNow()) {
          if (!boxesOverlap(box, geometryBounds(t.geometry))) continue;
          const tc2 = t.geometry.coordinates;
          for (let i = 0; i < tc2.length - 1; i++) {
            const hit = findLineIntersectionPoint(B, F, tc2[i], tc2[i + 1]);
            if (!hit) continue;
            const shift = hit.t * (back + END_REACH_M) - back;
            if (!best || Math.abs(shift) < Math.abs(best.shift)) best = { t, at: hit.coordinates, shift };
          }
        }
        if (!best) return;
        const tc = best.t.geometry.coordinates;
        let why = lineLengthM(line) + Math.min(0, best.shift) < MIN_LEFT_M ? `less than ${MIN_LEFT_M} m of the new road would be left` : await refusal(best.t, best.at, angleAt([B, F], tc, best.at));
        if (!why) {
          const otherContacts = strayContacts(coords, tc).filter((c) => distanceM(c, best.at) > JUNCTION_ZONE_M);
          if (otherContacts.length) {
            const other = otherContacts[0];
            const gap = alongGap(coords, best.at, other);
            const cut = gap >= MIN_SEPARATE_GAP_M ? await splitBetween(ep.segmentId, coords, best.at, other) : null;
            if (cut) {
              stats.loopSplits = (stats.loopSplits || 0) + 1;
              await runLog.ok(`Node added at ${fmtPoint(cut)}: new road ${ep.segmentId} meets existing road ${best.t.id} at ${fmtPoint(best.at)} and ${fmtPoint(other)}`);
              tried.delete(ep.nodeId);
              return;
            }
          }
          const near = nearestPointOnLine(best.at, tc);
          const r = near ? await connectEndpointByOvershoot(ep, P, coords, best.t, near, memo, existingSplitIds) : { ok: false, reason: "no point found on the existing road" };
          if (r.ok) {
            registerExistingSplits(best.t.id, r.targetSplits);
            stats.endpointConnections++;
            if (r.warning) stats.warnings.push(r.warning);
            return;
          }
          why = r.reason;
        }
        stats.warnings.push(
          `New road end at ${fmtPoint(P)} was not joined to existing road ${best.t.id}: ${why}. Join it by hand.`
        );
      };
      const tried = /* @__PURE__ */ new Set();
      for (let guard = 0; guard < 1e3; guard++) {
        let ep = null;
        search:
          for (const entry of getCreatedEntries()) {
            if (!entry.value.batch) continue;
            for (const raw of entry.value.segmentIds) {
              const seg = await liveSegment(raw);
              if (!seg?.geometry || !await segmentNodesLoaded(seg)) continue;
              for (const atStart of [true, false]) {
                const nodeId = segmentEndNodeId(seg, atStart);
                if (tried.has(nodeId) || (await getNodeConnectedSegmentIds(nodeId)).length !== 1) continue;
                ep = { segmentId: Number(seg.id), nodeId, atStart, owner: entry.value };
                break search;
              }
            }
          }
        if (!ep) break;
        tried.add(ep.nodeId);
        await joinEnd(ep);
      }
      const triedOld = /* @__PURE__ */ new Set();
      for (let guard = 0; guard < 500; guard++) {
        const ours = [];
        for (const id of getCreatedSegmentIdSet()) {
          const s2 = await liveSegment(id);
          if (s2?.geometry?.coordinates?.length >= 2 && await segmentNodesLoaded(s2) && !isGradeSeparated(s2)) {
            ours.push({ s: s2, box: expandBox(geometryBounds(s2.geometry), EXISTING_END_GAP_M + 1) });
          }
        }
        let job = null;
        lookup:
          for (const t2 of await existingNow()) {
            const tc2 = t2.geometry.coordinates;
            for (const atStart2 of [true, false]) {
              const nodeId2 = segmentEndNodeId(t2, atStart2);
              if (nodeId2 == null || triedOld.has(nodeId2) || !await getNodeById(nodeId2) || (await getNodeConnectedSegmentIds(nodeId2)).length !== 1) continue;
              const P2 = asLonLat(atStart2 ? tc2[0] : tc2[tc2.length - 1]);
              if (!P2) continue;
              for (const o of ours) {
                if (!o.box || P2[0] < o.box.minX || P2[0] > o.box.maxX || P2[1] < o.box.minY || P2[1] > o.box.maxY) continue;
                const near2 = nearestPointOnLine(P2, o.s.geometry.coordinates);
                if (!near2 || near2.distance > EXISTING_END_GAP_M) continue;
                job = { t: t2, tc: tc2, atStart: atStart2, nodeId: nodeId2, P: P2, s: o.s, near: near2 };
                break lookup;
              }
            }
          }
        if (!job) break;
        triedOld.add(job.nodeId);
        const { t, tc, atStart, nodeId, P, s, near } = job;
        const A = asLonLat(atStart ? tc[1] : tc[tc.length - 2]);
        let why = "";
        if (!await segmentNodesLoaded(t)) why = "one of its ends is outside the loaded map";
        else if (!await hasSyncedEndNodes(t)) why = `segment ${t.id} is not listed on one of its end nodes`;
        else if (!await hasSyncedEndNodes(s)) why = `new segment ${s.id} is not listed on one of its end nodes`;
        else if (t.junctionId != null) why = "it is part of a roundabout";
        else if (Number.isFinite(userRank) && Number(t.lockRank ?? 0) > userRank) why = "it is locked above your rank";
        else if (Math.min(near.distToStart, near.distToEnd) < NODE_KEEP_M) {
          why = `it meets the new road less than ${NODE_KEEP_M} m from one of that road's nodes (drag the end onto that node)`;
        } else if (!A || distanceM(A, P) < 1) why = "its last leg is too short to work with";
        else if (angleAt([A, P], s.geometry.coordinates, near.coordinates) < MIN_ANGLE_DEG) {
          why = "the two roads meet at a very flat angle";
        }
        if (!why) {
          const r = await connectEndpointByOvershoot(
            { segmentId: Number(t.id), nodeId, atStart, owner: null },
            P,
            tc,
            s,
            near,
            memo,
            existingSplitIds
          );
          if (r.ok) {
            stats.endpointConnections++;
            if (r.warning) stats.warnings.push(r.warning);
            continue;
          }
          why = r.reason;
        }
        stats.warnings.push(
          `The dead end of existing road ${t.id} at ${fmtPoint(P)} was not joined to the new road beside it: ${why}. Join it by hand.`
        );
      }
      const leftAlone = /* @__PURE__ */ new Set();
      for (let pass = 0; pass < TOPO.MAX_ITERATIONS; pass++) {
        const existing = await existingNow();
        let changed = false;
        outer:
          for (const entry of getCreatedEntries()) {
            if (!entry.value.batch) continue;
            for (const rawId of [...entry.value.segmentIds]) {
              const sid = Number(rawId);
              const s = await liveSegment(sid);
              if (!s?.geometry || !await segmentNodesLoaded(s) || isGradeSeparated(s)) continue;
              const sBox = geometryBounds(s.geometry);
              for (const t of existing) {
                if (!boxesOverlap(sBox, geometryBounds(t.geometry))) continue;
                const cross = findInteriorCrossing(s.geometry, t.geometry, 0.05);
                if (!cross) continue;
                const place = fmtPoint(cross.coordinates);
                if (leftAlone.has(place)) continue;
                if (!await hasSyncedEndNodes(s) || !await hasSyncedEndNodes(t)) {
                  leftAlone.add(place);
                  stats.warnings.push(
                    `A new road crosses existing road ${t.id} at ${place} and was skipped because an end node does not list its segment. Make that junction by hand.`
                  );
                  continue;
                }
                if (!await ensureNoClosedLoopSegment(sid, stats)) {
                  leftAlone.add(place);
                  stats.warnings.push(
                    `A closed-loop new road crosses existing road ${t.id} at ${place} and could not be split first. Make that junction by hand.`
                  );
                  continue;
                }
                if (!await liveSegment(sid)) {
                  changed = true;
                  break outer;
                }
                const [sc, tc] = await Promise.all([segmentCoords(sid), segmentCoords(t.id)]);
                const otherContacts = strayContacts(sc, tc).filter((c) => distanceM(c, cross.coordinates) > JUNCTION_ZONE_M);
                if (otherContacts.length) {
                  const other = otherContacts[0];
                  const gap = alongGap(sc, cross.coordinates, other);
                  const cut = gap >= MIN_SEPARATE_GAP_M ? await splitBetween(sid, sc, cross.coordinates, other) : null;
                  if (cut) {
                    stats.loopSplits = (stats.loopSplits || 0) + 1;
                    await runLog.ok(`Node added at ${fmtPoint(cut)}: new road ${sid} meets existing road ${t.id} at ${place} and ${fmtPoint(other)}`);
                    changed = true;
                    break outer;
                  }
                  leftAlone.add(place);
                  stats.warnings.push(
                    `A new road crosses existing road ${t.id} at ${place} and ${fmtPoint(other)} and could not be separated. Make that junction by hand.`
                  );
                  continue;
                }
                const clear = findInteriorCrossing(s.geometry, t.geometry, NODE_KEEP_M);
                const why = !clear ? `the crossing is less than ${NODE_KEEP_M} m from the end of one of the two roads` : await refusal(t, clear.coordinates, angleAt(s.geometry.coordinates, t.geometry.coordinates, clear.coordinates));
                const r = why ? { ok: false, reason: why } : await addIntersectionPreservingRoadTypes(sid, Number(t.id), Number(s.roadType), Number(t.roadType));
                if (!r.ok) {
                  leftAlone.add(place);
                  stats.warnings.push(
                    `A new road crosses existing road ${t.id} at ${place} and was not joined: ${r.reason}. Make that junction by hand.`
                  );
                  continue;
                }
                replaceCreatedSegmentId(entry.value, sid, r.sourceSplits);
                registerExistingSplits(t.id, r.targetSplits);
                stats.intersections++;
                if (r.restoreFailures?.length) {
                  stats.warnings.push(`Road type restore failed: ${r.restoreFailures.join(" | ")}`);
                }
                changed = true;
                break outer;
              }
            }
          }
        if (!changed) break;
      }
      {
        const createdIds = getCreatedSegmentIdSet();
        const joinsNew = async (nodeId) => {
          const ids = await getNodeConnectedSegmentIds(nodeId);
          return ids.some((id) => createdIds.has(id));
        };
        for (const t of await existingNow()) {
          const tid = Number(t.id);
          const tc = t.geometry.coordinates.map(asLonLat);
          if (tc.length < 3 || tc.some((p) => !p)) continue;
          const from = segmentEndNodeId(t, true);
          const to = segmentEndNodeId(t, false);
          const [fromConn, toConn] = await Promise.all([
            getNodeConnectedSegmentIds(from),
            getNodeConnectedSegmentIds(to)
          ]);
          if (!fromConn.includes(tid) || !toConn.includes(tid)) continue;
          const [atStart, atEnd] = await Promise.all([joinsNew(from), joinsNew(to)]);
          if (!atStart && !atEnd) continue;
          const first = tc[0];
          const last = tc[tc.length - 1];
          const kept = tc.filter(
            (p, i) => i === 0 || i === tc.length - 1 || !(atStart && distanceM(p, first) < OLD_POINT_CLEAR_M || atEnd && distanceM(p, last) < OLD_POINT_CLEAR_M)
          );
          if (kept.length < 2 || kept.length === tc.length) continue;
          const where = fmtPoint(atStart && distanceM(tc[1], first) < OLD_POINT_CLEAR_M ? first : last);
          try {
            await wmeSegments().updateSegment({
              segmentId: tid,
              geometry: { type: "LineString", coordinates: kept }
            });
            await runLog.ok(`Existing road ${tid}: ${tc.length - kept.length} shape point(s) left beside the new junction at ${where} removed`);
          } catch (error) {
            stats.warnings.push(
              `Existing road ${tid}: a shape point right beside the new junction at ${where} could not be removed (${error?.message || error}). Remove it by hand.`
            );
          }
        }
      }
      for (const point of network.selfJoinPoints || []) {
        stats.warnings.push(
          `Two new road ends meet at ${fmtPoint(point)} and are not joined. Drag one end onto the other.`
        );
      }
      await logOpenEndsNearExisting(network, stats);
    }
    async function batchConnectToExisting(network, stats, memo) {
      const selfJoinPoints = network.selfJoinPoints || [];
      for (let pass = 0; pass < TOPO.MAX_ITERATIONS; pass++) {
        const all = await allSegments();
        const createdIds = getCreatedSegmentIdSet();
        const existing = all.filter((s) => s?.geometry && !createdIds.has(Number(s.id)));
        let changed = false;
        outer:
          for (const entry of getCreatedEntries()) {
            if (!entry.value.batch) continue;
            for (const rawId of [...entry.value.segmentIds]) {
              const sid = Number(rawId);
              const s = await liveSegment(sid);
              if (!s?.geometry || !await segmentNodesLoaded(s) || isGradeSeparated(s)) continue;
              const sBox = geometryBounds(s.geometry);
              for (const t of existing) {
                const tid = Number(t.id);
                const key = `${sid}|${tid}`;
                if (memo.failed.has(key)) continue;
                if (!boxesOverlap(sBox, geometryBounds(t.geometry))) continue;
                if (!findInteriorCrossing(s.geometry, t.geometry, TOPO.CROSS_END_MARGIN_M)) continue;
                if (!await segmentNodesLoaded(t)) {
                  memo.unloaded.add(tid);
                  memo.failed.add(key);
                  continue;
                }
                if (isGradeSeparated(t)) {
                  memo.failed.add(key);
                  continue;
                }
                const r = await addIntersectionPreservingRoadTypes(sid, tid, Number(s.roadType), Number(t.roadType));
                if (!r.ok) {
                  memo.failed.add(key);
                  stats.warnings.push(`Crossing new ${sid} / existing ${tid}: ${r.reason}`);
                  continue;
                }
                replaceCreatedSegmentId(entry.value, sid, r.sourceSplits);
                stats.intersections++;
                changed = true;
                break outer;
              }
            }
          }
        if (!changed) break;
      }
      for (let pass = 0; pass < TOPO.MAX_ITERATIONS; pass++) {
        const all = await allSegments();
        const createdIds = getCreatedSegmentIdSet();
        const existing = all.filter((s) => !createdIds.has(Number(s?.id)));
        const created = all.filter((s) => createdIds.has(Number(s?.id)));
        const endpoints = (await collectDanglingEndpoints(all, createdIds)).filter((ep) => !memo.skipNodes.has(ep.nodeId) && (!ep.owner || ep.owner.batch));
        const failedBefore = memo.failed.size;
        let changed = false;
        for (const ep of endpoints) {
          let targets = all;
          if (ep.owner) {
            const seg = await liveSegment(ep.segmentId);
            const c = seg?.geometry?.coordinates || [];
            const P = c.length ? ep.atStart ? c[0] : c[c.length - 1] : null;
            const selfJoin = P && selfJoinPoints.some((pt) => distanceM(pt, P) <= BATCH.POINT_EPS_M);
            targets = selfJoin ? created : existing;
          }
          if (await tryConnectEndpoint(ep, targets, createdIds, stats, memo)) {
            changed = true;
            break;
          }
        }
        if (!changed && memo.failed.size === failedBefore) break;
      }
    }
    const runLog = {
      lines: [],
      startedAt: null,
      async start(title) {
        this.lines = [];
        this.startedAt = Date.now();
        const wmeVer = await safeAsyncCall(() => sdk.getWMEVersion(), "?");
        await this.add(`=== ${title} ===`);
        await this.add(`${SCRIPT_NAME} ${SCRIPT_VERSION} | WME ${wmeVer} | ${(/* @__PURE__ */ new Date()).toISOString()}`);
      },
      async add(text) {
        const t = this.startedAt ? `+${((Date.now() - this.startedAt) / 1e3).toFixed(1)}s` : "";
        this.lines.push(`${t} ${text}`.trim());
        if (this.lines.length === 1) this.seenIssues = /* @__PURE__ */ new Set();
        if (this.auditEachStep !== false && batchRunning && sdk && !this.auditing && /^(OK|FAIL|WARN)\b/.test(text)) {
          this.auditing = true;
          try {
            for (const issue of await auditTopology()) {
              if (this.seenIssues.has(issue)) continue;
              this.seenIssues.add(issue);
              this.lines.push(`      ^ first seen after the step above: ${issue}`);
            }
          } catch (error) {
          } finally {
            this.auditing = false;
          }
        }
      },
      async ok(text) {
        await this.add(`OK   ${text}`);
      },
      async warn(text) {
        await this.add(`WARN ${text}`);
      },
      async fail(text) {
        await this.add(`FAIL ${text}`);
      },
      text() {
        return this.lines.join("\n");
      }
    };
    async function auditTopology() {
      const issues = [];
      const nodes = sdk?.DataModel?.Nodes;
      if (!nodes?.getById) return issues;
      for (const seg of await allSegments()) {
        const sid = Number(seg?.id);
        if (!Number.isFinite(sid)) continue;
        for (const atStart of [true, false]) {
          const nid = segmentEndNodeId(seg, atStart);
          if (nid == null) {
            issues.push(`segment ${sid}: ${atStart ? "from" : "to"} node id is null`);
            continue;
          }
          const node = await getNodeById(nid);
          if (!node) continue;
          const connected = (node.connectedSegmentIds || []).map(Number);
          if (!connected.includes(sid)) {
            issues.push(`node ${nid} does not list segment ${sid} (${atStart ? "from" : "to"})`);
          }
        }
      }
      const allNodes = await safeAsyncCall(() => nodes.getAll(), []) || [];
      for (const node of allNodes) {
        const nid = Number(node?.id);
        for (const raw of node?.connectedSegmentIds || []) {
          const sid = Number(raw);
          const seg = await liveSegment(sid);
          if (!seg) {
            issues.push(`node ${nid} lists missing segment ${sid}`);
            continue;
          }
          if (segmentEndNodeId(seg, true) !== nid && segmentEndNodeId(seg, false) !== nid) {
            issues.push(`node ${nid} lists segment ${sid}, but the segment does not end there`);
          }
        }
      }
      return issues;
    }
    async function logAudit(label, issues, baseline) {
      const base = new Set(baseline || []);
      const fresh = issues.filter((i) => !base.has(i));
      await runLog.add(`Audit ${label}: ${issues.length} inconsistencies${baseline ? ` (${fresh.length} new since start)` : ""}`);
      for (const item of (baseline ? fresh : issues).slice(0, 25)) {
        await runLog.add(`  AUDIT ${item}`);
      }
      return fresh;
    }
    async function repairBrokenNewSegments(freshIssues, stats) {
      const createdIds = getCreatedSegmentIdSet();
      const broken = /* @__PURE__ */ new Set();
      for (const issue of freshIssues) {
        const m = issue.match(/segment (-?\d+)/);
        const sid = m ? Number(m[1]) : NaN;
        if (Number.isFinite(sid) && createdIds.has(sid)) broken.add(sid);
      }
      const allNodes = broken.size ? await safeAsyncCall(() => sdk.DataModel.Nodes.getAll(), []) || [] : [];
      for (const sid of broken) {
        const seg = await liveSegment(sid);
        const c = seg?.geometry?.coordinates || [];
        const where = c.length ? `${fmtPoint(c[0])} -> ${fmtPoint(c[c.length - 1])}` : "?";
        for (const atStart of [true, false]) {
          const nid = segmentEndNodeId(seg, atStart);
          const end = c.length ? asLonLat(atStart ? c[0] : c[c.length - 1]) : null;
          const listed = await getNodeConnectedSegmentIds(nid);
          await runLog.add(`  BROKEN ${sid} ${atStart ? "from" : "to"} node ${nid} at ${fmtPoint(end)} | that node lists: ${listed.join(", ") || "nothing"}`);
          for (const other of listed) {
            const o = await liveSegment(other);
            await runLog.add(`    listed ${other}: nodes ${segmentEndNodeId(o, true)} -> ${segmentEndNodeId(o, false)}, ${lineLengthM(o?.geometry?.coordinates).toFixed(1)} m`);
          }
          for (const node of allNodes) {
            const d = distanceM(node?.geometry?.coordinates, end);
            if (Number(node?.id) === nid || !(d < 3)) continue;
            await runLog.add(`    other node ${node.id}, ${d.toFixed(2)} m away, lists: ${(node.connectedSegmentIds || []).join(", ") || "nothing"}`);
          }
        }
        try {
          await wmeSegments().deleteSegment({ segmentId: sid });
          const owner = findCreatedOwner(sid);
          if (owner) removeCreatedSegmentId(owner.value, sid);
          await runLog.warn(`Broken new segment ${sid} (${where}) was DELETED to keep Save working. Redraw this piece manually.`);
          stats.warnings.push(`Broken new segment ${sid} was deleted (${where}). Redraw it manually.`);
        } catch (error) {
          await runLog.fail(`Broken new segment ${sid} (${where}) could not be deleted: ${error?.message || error}. Delete it manually before Save.`);
          stats.warnings.push(`Broken new segment ${sid} at ${where}: delete it manually before Save.`);
        }
      }
    }
    async function auditCreatedGeometry() {
      const issues = [];
      let closeShapePoints = 0;
      let largestGap = 0;
      for (const sid of getCreatedSegmentIdSet()) {
        const seg = await liveSegment(sid);
        if (!seg) continue;
        const c = seg.geometry?.coordinates || [];
        if (c.length < 2) {
          issues.push(`segment ${sid}: geometry has ${c.length} point(s)`);
          continue;
        }
        const from = segmentEndNodeId(seg, true);
        const to = segmentEndNodeId(seg, false);
        const length = lineLengthM(c);
        if (from != null && from === to) {
          issues.push(`segment ${sid}: both ends use node ${from} (${fmtPoint(c[0])})`);
        }
        if (length < SHORT_SEGMENT_M) {
          issues.push(`segment ${sid}: only ${length.toFixed(2)} m long at ${fmtPoint(c[0])}`);
        }
        for (const atStart of [true, false]) {
          const nid = atStart ? from : to;
          const end = atStart ? c[0] : c[c.length - 1];
          const side = atStart ? "start" : "end";
          if (nid == null) continue;
          const node = await getNodeById(nid);
          if (!node) {
            issues.push(`segment ${sid}: ${side} node ${nid} is not in the data model (${fmtPoint(end)})`);
            continue;
          }
          const gap = distanceM(node.geometry?.coordinates, end);
          if (Number.isFinite(gap) && gap > largestGap) largestGap = gap;
          if (!(gap < NODE_GAP_PROBLEM_M)) {
            issues.push(`segment ${sid}: ${side} is ${Number.isFinite(gap) ? gap.toFixed(2) + " m" : "an unknown distance"} away from its node ${nid} (${fmtPoint(end)})`);
          }
        }
        for (let i = 1; i < c.length; i++) {
          if (distanceM(c[i - 1], c[i]) < 0.01) {
            issues.push(`segment ${sid}: zero-length leg at ${fmtPoint(c[i])}`);
            break;
          }
        }
        if (c.length > 2 && (distanceM(c[0], c[1]) < 0.5 || distanceM(c[c.length - 1], c[c.length - 2]) < 0.5)) {
          closeShapePoints++;
        }
      }
      return { issues, closeShapePoints, largestGap };
    }
    function startEditTracking() {
      const events = sdk?.Events;
      const seen = [];
      let handler = null;
      try {
        handler = (payload) => {
          try {
            const objects = Array.isArray(payload?.affectedObjects) ? payload.affectedObjects : [];
            const existing = objects.filter((o) => Number(o?.objectId) > 0);
            if (existing.length) seen.push(JSON.stringify(existing).slice(0, 300));
          } catch (e) {
          }
        };
        events?.on?.({ eventName: "wme-after-edit", eventHandler: handler });
      } catch (error) {
        void runLog.add(`Edit tracking unavailable: ${error?.message || error}`);
      }
      return {
        async stop() {
          try {
            events?.off?.({ eventName: "wme-after-edit", eventHandler: handler });
          } catch (e) {
          }
          await runLog.add(`Edits that touched existing (positive-id) objects: ${seen.length}`);
          for (const t of seen.slice(0, 15)) {
            await runLog.add(`  EDIT ${t}`);
          }
        }
      };
    }
    async function cleanCreatedGeometry() {
      let cleaned = 0;
      for (const id of getCreatedSegmentIdSet()) {
        const seg = await liveSegment(id);
        const before = await segmentCoords(id);
        if (!seg || before.length < 3) continue;
        const [fromConn, toConn] = await Promise.all([
          getNodeConnectedSegmentIds(segmentEndNodeId(seg, true)),
          getNodeConnectedSegmentIds(segmentEndNodeId(seg, false))
        ]);
        if (!fromConn.includes(Number(id)) || !toConn.includes(Number(id))) continue;
        const tidy = cleanLineCoords(before);
        const first = tidy[0];
        const last = tidy[tidy.length - 1];
        const wanted = tidy.filter(
          (p, i) => i === 0 || i === tidy.length - 1 || distanceM(p, first) >= NODE_CLEAR_M && distanceM(p, last) >= NODE_CLEAR_M
        );
        if (wanted.length < 2 || wanted.length === before.length) continue;
        const onNodes = wanted.map((p) => p.slice());
        const [fromNode, toNode] = await Promise.all([
          getNodeById(segmentEndNodeId(seg, true)),
          getNodeById(segmentEndNodeId(seg, false))
        ]);
        const from = asLonLat(fromNode?.geometry?.coordinates);
        const to = asLonLat(toNode?.geometry?.coordinates);
        if (from) onNodes[0] = from;
        if (to) onNodes[onNodes.length - 1] = to;
        let how = "";
        let error = null;
        for (const [label, coords] of [["as read", wanted], ["end points taken from the nodes", onNodes]]) {
          try {
            await wmeSegments().updateSegment({ segmentId: id, geometry: { type: "LineString", coordinates: coords } });
            const after = await segmentCoords(id);
            if (after.length < before.length) {
              how = label;
              break;
            }
            error = new Error("WME accepted the call but kept the old shape");
          } catch (e) {
            error = e;
          }
        }
        if (how) {
          cleaned++;
          const afterCount = (await segmentCoords(id)).length;
          await runLog.ok(`Cleaned ${id}: ${before.length} -> ${afterCount} points (${how})`);
        } else {
          await runLog.fail(
            `Clean ${id} refused: ${error?.message || error} | ${before.length} points, ${wanted.length} wanted | shape: ${before.slice(0, 12).map((p) => `${p[1].toFixed(7)},${p[0].toFixed(7)}`).join(" ; ")}`
          );
        }
      }
      return cleaned;
    }
    async function buildMissingRoads() {
      if (batchRunning) return;
      if (!sdk || !comparisonData || !selectedBounds || !selectedRing) return;
      const items = getBuildQueue();
      if (!items.length) return;
      ui.buildBlock = "";
      if (!await areaIsOnScreen()) {
        ui.buildBlock = OFF_SCREEN_MESSAGE;
        render();
        return;
      }
      const extent = ui.extentCheck ? await mapExtent() : null;
      const offScreen = extent ? items.filter((item) => roadRunsOffScreen(item.osm, extent)).length : 0;
      if (offScreen && !ui.offScreenAsked) {
        ui.offScreenAsked = true;
        ui.offScreenCount = offScreen;
        ui.offScreenMode = "full";
        render();
        return;
      }
      const offScreenMode = offScreen ? ui.offScreenMode || "full" : "full";
      ui.offScreenAsked = false;
      ui.offScreenCount = 0;
      batchRunning = true;
      ui.result = null;
      updateStatus("Preparing...");
      render();
      const bounds = selectedBounds;
      const ring = selectedRing;
      const startedAt = Date.now();
      const stats = {
        created: 0,
        crossings: 0,
        tees: 0,
        splits: 0,
        loopSplits: 0,
        intersections: 0,
        endpointConnections: 0,
        nearMissIntersections: 0,
        propertiesFailed: 0,
        openEnds: 0,
        cutAtScreen: 0,
        skipped: [],
        saveBlockers: [],
        warnings: []
      };
      const memo = { failed: /* @__PURE__ */ new Set(), unloaded: /* @__PURE__ */ new Set(), skipNodes: /* @__PURE__ */ new Set() };
      const skip = (item, reason) => {
        stats.skipped.push(`${item.osm.osmId} (${reason})`);
        skippedOsmIds.add(String(item.osm.osmId));
      };
      const percent = (share) => `${Math.round(share * 100)}%`;
      const measured = async (pieces) => {
        const out = [];
        for (const piece of pieces) {
          out.push({
            piece,
            length: lineLengthM(piece.coords),
            coverage: await wayCoverageByExisting(piece)
          });
        }
        return out;
      };
      const sumLength = (infos) => infos.reduce((sum, info) => sum + info.length, 0);
      const sumCovered = (infos) => infos.reduce((sum, info) => sum + info.coverage * info.length, 0);
      await runLog.start("Batch build");
      await runLog.add(`Roads to build: ${items.length} | touch existing roads: ${BATCH.TOUCH_EXISTING_ROADS ? "yes" : "NO"}`);
      await runLog.add(ui.scanInfo ? `Scan: OpenStreetMap answered in ${ui.scanInfo.seconds}s from ${ui.scanInfo.host}` : "Scan: no timing recorded");
      await runLog.add(
        `Marked area: S ${bounds.south.toFixed(6)} W ${bounds.west.toFixed(6)} N ${bounds.north.toFixed(6)} E ${bounds.east.toFixed(6)} | ` + (selectedIsBox ? "box" : `free shape, ${ring.length} corners`)
      );
      if (!selectedIsBox) {
        await runLog.add(`Shape corners: ${ring.map((c) => `${c[1].toFixed(6)},${c[0].toFixed(6)}`).join(" | ")}`);
      }
      await runLog.add(extent ? `Screen:      S ${extent.south.toFixed(6)} W ${extent.west.toFixed(6)} N ${extent.north.toFixed(6)} E ${extent.east.toFixed(6)} | roads running off screen: ${offScreen} (mode: ${offScreenMode})` : "Screen: extent not available, roads are not limited to the screen");
      const unsavedBefore = await safeAsyncCall(() => sdk.Editing.getUnsavedChangesCount(), "?");
      const centerStr = await safeAsyncCall(async () => {
        const c = await sdk.Map.getMapCenter();
        return `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`;
      }, "?");
      const zoomStr = await safeAsyncCall(() => sdk.Map.getZoomLevel(), "?");
      await runLog.add(`Unsaved WME edits before run: ${unsavedBefore}`);
      await runLog.add(`Map center: ${centerStr} zoom ${zoomStr}`);
      await runLog.add(`--- scan decisions: ${(comparisonData.report || []).length} OpenStreetMap roads read (footways, paths and steps are never read) ---`);
      for (const line of comparisonData.report || []) {
        await runLog.add(`  SCAN ${line}`);
      }
      const baselineAudit = await auditTopology();
      await logAudit("before run", baselineAudit);
      const tracker = startEditTracking();
      const warnPush = stats.warnings.push.bind(stats.warnings);
      stats.warnings.push = (...args) => {
        args.forEach((w) => {
          void runLog.warn(w);
        });
        return warnPush(...args);
      };
      try {
        existingLegIndexCache = null;
        const ways = [];
        const drawnItems = /* @__PURE__ */ new Set();
        for (const item of items) {
          const road = item.osm;
          const osmId = String(road.osmId);
          const tags = road.tags || {};
          const name = getOsmStreetName(tags) || "-";
          if (!Array.isArray(road.coords) || !Array.isArray(road.nodeIds) || road.coords.length < 2) {
            skip(item, "no geometry");
            await runLog.warn(`Skip OSM ${osmId}: no geometry`);
            continue;
          }
          if (road.nodeIds[0] === road.nodeIds[road.nodeIds.length - 1]) {
            skip(item, "closed loop / roundabout: use the WME roundabout tool");
            await runLog.warn(`Skip OSM ${osmId}: closed loop`);
            continue;
          }
          const area = measureRoadInArea(road, ring);
          if (!area.belongs) {
            skip(item, `only ${area.insideLength.toFixed(0)} m inside the marked area`);
            await runLog.warn(`Skip OSM ${osmId}: only ${area.insideLength.toFixed(0)} m of ${area.fullLength.toFixed(0)} m inside the marked area`);
            continue;
          }
          const insideInfo = await measured(area.pieces);
          const insideCovered = sumCovered(insideInfo);
          const insideShare = area.insideLength > 0 ? insideCovered / area.insideLength : 0;
          if (insideShare >= 0.5) {
            skip(item, `already in WME: ${percent(insideShare)}`);
            await runLog.warn(`Skip OSM ${osmId}: inside part already in WME ${percent(insideShare)}`);
            continue;
          }
          let chosen = insideInfo;
          let note = "";
          if (!area.entire) {
            const offScreenRoad = roadRunsOffScreen(road, extent);
            if (offScreenRoad && offScreenMode === "skip") {
              skip(item, "runs past the edge of the screen");
              await runLog.warn(`Skip OSM ${osmId}: runs past the edge of the screen`);
              continue;
            }
            let reach = [{ nodeIds: road.nodeIds, coords: road.coords }];
            if (offScreenRoad && offScreenMode === "clip") {
              reach = clipWayToBounds(
                { osmId: `${osmId}:screen`, nodeIds: road.nodeIds, coords: road.coords },
                extent
              ).filter((piece) => clipWayToRing(
                { osmId: `${osmId}:in`, nodeIds: piece.nodeIds, coords: piece.coords },
                ring
              ).length > 0);
            }
            const reachInfo = await measured(reach);
            const reachLength = sumLength(reachInfo);
            const outsideLength = reachLength - area.insideLength;
            const outsideCovered = Math.max(0, sumCovered(reachInfo) - insideCovered);
            const outsideShare = outsideLength > 1 ? outsideCovered / outsideLength : 0;
            if (!reachInfo.length) {
              note = ` (cut at the edge of the marked area; whole road is ${area.fullLength.toFixed(0)}m)`;
            } else if (outsideShare >= OUTSIDE_COVERED_SHARE) {
              note = ` (cut at the edge of the marked area; whole road is ${area.fullLength.toFixed(0)}m)`;
              stats.warnings.push(
                `OSM way ${osmId}: its part outside the marked area is already in WME (${percent(outsideShare)}), so it was cut at the edge of the area.`
              );
            } else {
              chosen = reachInfo;
              if (offScreenRoad && offScreenMode === "clip") {
                stats.cutAtScreen++;
                note = ` (drawn up to the edge of the screen; whole road is ${area.fullLength.toFixed(0)}m)`;
                stats.warnings.push(
                  `OSM way ${osmId} runs past the edge of the screen. It was drawn up to the screen edge (${reachLength.toFixed(0)} m of ${area.fullLength.toFixed(0)} m).`
                );
              } else if (offScreenRoad) {
                note = ` (full road past screen edge; ${area.insideLength.toFixed(0)}m of it inside the marked area)`;
              } else {
                note = ` (whole road; ${area.insideLength.toFixed(0)}m of it inside the marked area)`;
              }
            }
          }
          const parts = [];
          for (const info of chosen) {
            if (!area.entire && info.length < CLIP_MIN_PIECE_M) {
              await runLog.warn(`Skip part of OSM ${osmId}: only ${info.length.toFixed(0)} m long`);
              continue;
            }
            if (chosen === insideInfo && !area.entire && info.coverage >= 0.5) {
              await runLog.warn(`Skip part of OSM ${osmId}: already in WME ${percent(info.coverage)}`);
              continue;
            }
            if (info.coverage >= 0.15) {
              stats.warnings.push(
                `OSM way ${osmId} partly overlaps existing WME roads (${percent(info.coverage)}). Check it.`
              );
            }
            parts.push(info.piece);
          }
          if (!parts.length) {
            skip(item, "nothing left to draw");
            await runLog.warn(`Skip OSM ${osmId}: nothing left to draw`);
            continue;
          }
          for (let index = 0; index < parts.length; index++) {
            const part = parts[index];
            const way = {
              osmId: index === 0 ? osmId : `${osmId}~${index + 1}`,
              nodeIds: part.nodeIds,
              coords: part.coords,
              tags,
              item
            };
            ways.push(way);
            await runLog.add(
              `Way OSM ${way.osmId} "${name}" highway=${tags.highway || "-"} nodes=${way.nodeIds.length} len=${lineLengthM(way.coords).toFixed(0)}m${note}`
            );
          }
          drawnItems.add(osmId);
        }
        if (!ways.length) throw new Error("Nothing is left to draw: every road was skipped.");
        const network = buildBatchNetwork(ways, stats.warnings);
        await runLog.add(`Network: ${network.edges.length} edges, ${network.strokes.length} lines`);
        for (const s of network.strokes) {
          await runLog.add(`  line ${s.index + 1}: ${s.list.map((i) => `${network.ways[network.edges[i.edge].wayIndex].osmId}${i.reversed ? "(r)" : ""}`).join(" > ")} | ${s.coords.length} pts`);
        }
        updateStatus(`Drawing <b>${network.strokes.length}</b> road lines for <b>${drawnItems.size}</b> OSM roads...`);
        await sleep(0);
        const stamp = Date.now();
        for (const stroke of network.strokes) {
          try {
            const createdId = await wmeSegments().addSegment({
              geometry: { type: "LineString", coordinates: cleanLineCoords(stroke.coords) },
              roadType: BATCH.BASE_ROAD_TYPE
            });
            const id = Number(createdId);
            if (!Number.isFinite(id)) throw new Error("WME returned no segment id.");
            stroke.key = `batch-${stamp}-${stroke.index}`;
            stroke.owner = {
              segmentId: id,
              segmentIds: [id],
              osmId: null,
              batch: true,
              createdAt: (/* @__PURE__ */ new Date()).toISOString(),
              propertiesApplied: false
            };
            createdWmeSegments.set(stroke.key, stroke.owner);
            stats.created++;
            await runLog.ok(`addSegment line ${stroke.index + 1} -> WME ${id}`);
            for (const item of stroke.list) {
              const way = network.ways[network.edges[item.edge].wayIndex];
              drawnOsmIds.add(String(way.osmId).split("~")[0]);
            }
          } catch (error) {
            stats.warnings.push(`Line ${stroke.index + 1} could not be drawn: ${error?.message || error}`);
          }
        }
        updateStatus("Connecting the new roads to each other...");
        await sleep(0);
        await runLog.add("--- junctions between new roads ---");
        await splitLinesJoinedAtBothEnds(network, stats);
        await runBatchJunctions(network, stats, memo);
        await runLog.add(`Result: X crossings ${stats.crossings}, T junctions ${stats.tees}, property splits ${stats.splits}`);
        reportUnjoinedPlaces(network, stats);
        await rekeyBatchOwners(network);
        await runLog.add("--- loops ---");
        await fixTwoSegmentLoops(stats);
        await runLog.add(`Nodes added to loops: ${stats.loopSplits}`);
        if (BATCH.TOUCH_EXISTING_ROADS) {
          updateStatus("Connecting the new roads to existing WME roads...");
          await sleep(0);
          await runLog.add("--- junctions with existing roads ---");
          await connectToExistingSafely(network, stats, memo);
          await runLog.add(`Result: crossings ${stats.intersections}, end connections ${stats.endpointConnections}`);
        } else {
          await runLog.add("--- existing roads: NOT touched (connect manually) ---");
          await logOpenEndsNearExisting(network, stats);
        }
        await pruneCreatedSegmentIds();
        updateStatus("Applying road properties (type, direction, speed, name, city)...");
        await sleep(0);
        await runLog.add("--- properties ---");
        await applyBatchProperties(network, stats);
        await runLog.add(`Properties applied; failures: ${stats.propertiesFailed}`);
        if (memo.unloaded.size) {
          stats.warnings.push(
            `Not fully loaded: ${[...memo.unloaded].join(", ")}. Zoom out so both ends of these roads are visible.`
          );
        }
        await runLog.add("--- clean-up ---");
        const tidiedCount = await cleanCreatedGeometry();
        await runLog.add(`Segments tidied (duplicate points, points beside a junction): ${tidiedCount}`);
        const seconds = ((Date.now() - startedAt) / 1e3).toFixed(1);
        await tracker.stop();
        const freshIssues = await logAudit("after run", await auditTopology(), baselineAudit);
        if (freshIssues.length) {
          await repairBrokenNewSegments(freshIssues, stats);
          await logAudit("after repair", await auditTopology(), baselineAudit);
        }
        const geometry = await auditCreatedGeometry();
        stats.saveBlockers = geometry.issues;
        await runLog.add(
          `Geometry check on new roads: ${geometry.issues.length} problems | largest gap between a segment end and its node: ${geometry.largestGap.toFixed(2)} m | shape points closer than 0.5 m to a junction: ${geometry.closeShapePoints}`
        );
        for (const issue of geometry.issues.slice(0, 40)) {
          await runLog.add(`  GEOM ${issue}`);
        }
        const unsavedAfter = await safeAsyncCall(() => sdk.Editing.getUnsavedChangesCount(), "?");
        await runLog.add(`=== done in ${seconds}s | unsaved edits now: ${unsavedAfter} ===`);
        ui.result = {
          ok: true,
          seconds,
          wayCount: drawnItems.size,
          touchExisting: BATCH.TOUCH_EXISTING_ROADS,
          stats
        };
        log("Batch build result:", stats);
        log("Run log:\n" + runLog.text());
      } catch (error) {
        console.error(`[${SCRIPT_NAME}] Batch build failed`, error);
        try {
          await tracker.stop();
        } catch (e) {
        }
        await runLog.fail(`Batch build failed: ${error?.message || error}`);
        ui.result = {
          ok: false,
          message: error?.message || String(error),
          stats
        };
      } finally {
        batchRunning = false;
        updateStatus("");
        render();
      }
    }
    let selectionCleanup = null;
    async function startSelection() {
      if (!sdk || batchRunning) return;
      cancelSelection();
      ui.selecting = true;
      ui.areaError = "";
      const rect = await mapRect();
      const overlay = document.createElement("div");
      overlay.id = "wmb-select-overlay";
      Object.assign(overlay.style, {
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`
      });
      overlay.innerHTML = '<div class="wmb-select-hint"></div><div class="wmb-select-box"></div><svg class="wmb-select-svg"><polyline class="wmb-select-line"></polyline><g class="wmb-select-dots"></g></svg>';
      document.body.appendChild(overlay);
      const hint = overlay.querySelector(".wmb-select-hint");
      const box = overlay.querySelector(".wmb-select-box");
      const line = overlay.querySelector(".wmb-select-line");
      const dots = overlay.querySelector(".wmb-select-dots");
      const corners = [];
      let down = null;
      let dragging = false;
      let cursor = null;
      let lastClick = { at: 0, x: 0, y: 0 };
      const clamp = (event) => ({
        x: Math.max(rect.left, Math.min(rect.left + rect.width, event.clientX)),
        y: Math.max(rect.top, Math.min(rect.top + rect.height, event.clientY))
      });
      const redraw = () => {
        const chain = cursor && corners.length ? [...corners, cursor] : corners;
        line.setAttribute("points", chain.map((p) => `${p.x - rect.left},${p.y - rect.top}`).join(" "));
        dots.innerHTML = corners.map(
          (p, i) => `<circle cx="${p.x - rect.left}" cy="${p.y - rect.top}" r="${i === 0 ? 6 : 3.5}"${i === 0 ? ' class="is-first"' : ""}></circle>`
        ).join("");
        hint.textContent = corners.length ? "Click to add corners. Double-click, or click the first corner, to close the shape. Backspace removes the last corner." : "Drag for a box, or click corners for a free shape. Esc cancels.";
      };
      const drawBox = (a, b) => {
        box.style.display = "block";
        box.style.left = `${Math.min(a.x, b.x) - rect.left}px`;
        box.style.top = `${Math.min(a.y, b.y) - rect.top}px`;
        box.style.width = `${Math.abs(b.x - a.x)}px`;
        box.style.height = `${Math.abs(b.y - a.y)}px`;
      };
      const closeShape = () => {
        if (corners.length >= 3) void finishSelection(corners.slice(), false);
      };
      const onDown = (event) => {
        if (event.button !== 0) return;
        down = clamp(event);
        dragging = false;
        event.preventDefault();
      };
      const onMove = (event) => {
        const p = clamp(event);
        if (down && !corners.length) {
          if (dragging || Math.hypot(p.x - down.x, p.y - down.y) > 6) {
            dragging = true;
            drawBox(down, p);
          }
        } else {
          cursor = p;
          redraw();
        }
        if (down) event.preventDefault();
      };
      const onUp = (event) => {
        if (!down || event.button !== 0) return;
        const p = clamp(event);
        const from = down;
        down = null;
        if (dragging) {
          dragging = false;
          void finishSelection([from, { x: p.x, y: from.y }, p, { x: from.x, y: p.y }], true);
          return;
        }
        const now = Date.now();
        const isDouble = now - lastClick.at < 350 && Math.hypot(p.x - lastClick.x, p.y - lastClick.y) < 6;
        lastClick = { at: now, x: p.x, y: p.y };
        const onFirst = corners.length >= 3 && Math.hypot(p.x - corners[0].x, p.y - corners[0].y) <= 10;
        if ((isDouble || onFirst) && corners.length >= 3) {
          closeShape();
          return;
        }
        if (isDouble) return;
        corners.push(p);
        cursor = p;
        redraw();
      };
      const onKey = (event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          event.preventDefault();
          cancelSelection();
        } else if (event.key === "Enter") {
          event.stopPropagation();
          event.preventDefault();
          closeShape();
        } else if (event.key === "Backspace") {
          event.stopPropagation();
          event.preventDefault();
          corners.pop();
          redraw();
        }
      };
      const onContext = (event) => event.preventDefault();
      overlay.addEventListener("mousedown", onDown);
      overlay.addEventListener("contextmenu", onContext);
      window.addEventListener("mousemove", onMove, true);
      window.addEventListener("mouseup", onUp, true);
      window.addEventListener("keydown", onKey, true);
      selectionCleanup = () => {
        window.removeEventListener("mousemove", onMove, true);
        window.removeEventListener("mouseup", onUp, true);
        window.removeEventListener("keydown", onKey, true);
        overlay.remove();
      };
      redraw();
      render();
    }
    function cancelSelection() {
      if (selectionCleanup) {
        selectionCleanup();
        selectionCleanup = null;
      }
      if (ui.selecting) {
        ui.selecting = false;
        render();
      }
    }
    async function finishSelection(screenCorners, isBox) {
      const lonLat = await Promise.all(screenCorners.map((p) => clientToLonLat(p.x, p.y)));
      cancelSelection();
      if (lonLat.some((p) => !p)) {
        ui.areaError = "The map could not read that selection. Mark the area again.";
        render();
        return;
      }
      if (!isBox && shapeCrossesItself(screenCorners)) {
        ui.areaError = "That shape crosses itself. Mark it again without crossing lines.";
        render();
        return;
      }
      const ring = lonLat.map((p) => [p.lon, p.lat]);
      const lons = ring.map((c) => c[0]);
      const lats = ring.map((c) => c[1]);
      const bounds = {
        south: Math.min(...lats),
        north: Math.max(...lats),
        west: Math.min(...lons),
        east: Math.max(...lons)
      };
      if (bounds.north - bounds.south < 1e-5 || bounds.east - bounds.west < 1e-5) {
        ui.areaError = "That area is too small. Mark a bigger one.";
        render();
        return;
      }
      ui.areaError = "";
      selectedRing = ring;
      selectedBounds = bounds;
      selectedIsBox = !!isBox;
      const extent = await mapExtent();
      ui.extentCheck = !!extent && extentContains(extent, selectedBounds);
      await drawAreaOnMap();
      showAreaOutline();
      ui.scanToken++;
      ui.scanning = false;
      ui.scanError = "";
      ui.scanInfo = null;
      ui.buildBlock = "";
      ui.offScreenAsked = false;
      ui.result = null;
      comparisonData = null;
      skippedOsmIds.clear();
      drawnOsmIds.clear();
      updateStatus("");
      render();
    }
    function areaSizeText() {
      const b = selectedBounds;
      const midLat = (b.south + b.north) / 2;
      const width = distanceMeters(midLat, b.west, midLat, b.east);
      const height = distanceMeters(b.south, b.west, b.north, b.west);
      const fmt = (m) => m >= 1e3 ? `${(m / 1e3).toFixed(1)} km` : `${Math.round(m)} m`;
      const size = `${fmt(width)} wide, ${fmt(height)} tall`;
      return selectedIsBox ? size : `Free shape with ${selectedRing.length} corners, ${size}`;
    }
    let areaLayerReady = false;
    async function drawAreaOnMap() {
      if (!sdk || !selectedRing) return;
      try {
        if (!areaLayerReady) {
          await sdk.Map.addLayer({
            layerName: AREA_LAYER,
            styleRules: [{
              style: {
                strokeColor: "#e8a200",
                strokeWidth: 6,
                strokeOpacity: 0.45,
                fillOpacity: 0
              }
            }]
          });
          areaLayerReady = true;
        }
        await sdk.Map.removeAllFeaturesFromLayer({ layerName: AREA_LAYER });
        await sdk.Map.addFeatureToLayer({
          layerName: AREA_LAYER,
          feature: {
            id: "wmb-area",
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: [...selectedRing, selectedRing[0]]
            }
          }
        });
      } catch (error) {
        log("Area map layer unavailable:", error);
      }
    }
    let areaLayer = null;
    let areaShape = null;
    let areaFrame = 0;
    let areaLastCss = "";
    let areaTickBusy = false;
    function showAreaOutline() {
      if (!areaLayer) {
        areaLayer = document.createElement("div");
        areaLayer.id = "wmb-area-layer";
        areaLayer.innerHTML = "<svg><polygon></polygon></svg>";
        areaShape = areaLayer.querySelector("polygon");
        document.body.appendChild(areaLayer);
      }
      areaLastCss = "";
      if (!areaFrame) {
        const tick = () => {
          if (!areaTickBusy) {
            areaTickBusy = true;
            positionAreaOutline().finally(() => {
              areaTickBusy = false;
            });
          }
          areaFrame = requestAnimationFrame(tick);
        };
        areaFrame = requestAnimationFrame(tick);
      }
    }
    async function positionAreaOutline() {
      if (!areaLayer || !areaShape || !selectedRing || !sdk) return;
      try {
        const rect = await mapRect();
        const pixels = await Promise.all(selectedRing.map((corner) => lonLatToMapPixel(corner[0], corner[1])));
        if (pixels.some((p) => !p)) return;
        const points = pixels.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`);
        const frame = [rect.left, rect.top, rect.width, rect.height].map(Math.round);
        const css = `${frame.join(",")}|${points.join(" ")}`;
        if (css === areaLastCss) return;
        areaLastCss = css;
        areaLayer.style.left = `${frame[0]}px`;
        areaLayer.style.top = `${frame[1]}px`;
        areaLayer.style.width = `${frame[2]}px`;
        areaLayer.style.height = `${frame[3]}px`;
        areaShape.setAttribute("points", points.join(" "));
      } catch (error) {
      }
    }
    function updateStatus(html) {
      ui.status = html || "";
      const element = document.getElementById("wmb-status");
      if (element) element.innerHTML = ui.status;
    }
    function progressHtml() {
      return `<div class="wmb-progress" id="wmb-status" role="status">${ui.status || "Working..."}</div>`;
    }
    function buttonHtml(act, label, kind, disabled) {
      return `<button type="button" class="wmb-btn ${kind}" data-act="${act}"${disabled ? " disabled" : ""}>${escapeHtml(label)}</button>`;
    }
    function factsHtml(rows) {
      return '<div class="wmb-facts">' + rows.map(
        ([label, value]) => `<div class="wmb-fact"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`
      ).join("") + "</div>";
    }
    function listHtml(summary, lines, limit) {
      const showButton = (line) => {
        const place = String(line).match(/(-?\d{1,2}\.\d{5,7}),\s*(-?\d{1,3}\.\d{5,7})/);
        if (!place) return "";
        const segment = String(line).match(/segment (-?\d+)/i);
        return ` <button type="button" class="wmb-btn wmb-quiet" data-act="goto" data-lat="${place[1]}" data-lon="${place[2]}"${segment ? ` data-segment="${segment[1]}"` : ""} style="display:inline-block;padding:1px 7px;font-size:11px">Show</button>`;
      };
      const shown = lines.slice(0, limit).map((line) => `<div>${escapeHtml(line)}${showButton(line)}</div>`).join("");
      const more = lines.length > limit ? `<div>${lines.length - limit} more in the run log.</div>` : "";
      return `<details class="wmb-more"><summary>${escapeHtml(summary)}</summary><div class="wmb-more-list">${shown}${more}</div></details>`;
    }
    function setStep(id, state, busy) {
      const element = document.getElementById(id);
      if (!element) return;
      element.classList.toggle("is-done", state === "done");
      element.classList.toggle("is-active", state === "active");
      element.classList.toggle("is-locked", state === "locked");
      element.classList.toggle("is-busy", !!busy);
    }
    function isScanned() {
      return !!comparisonData && !ui.scanning && !ui.scanError;
    }
    function updateSteps() {
      const hasArea = !!selectedBounds;
      const scanned = isScanned();
      const built = !!ui.result?.ok && !getBuildQueue().length;
      setStep("wmb-step-area", hasArea ? "done" : "active", false);
      setStep("wmb-step-scan", !hasArea ? "locked" : scanned ? "done" : "active", ui.scanning);
      setStep("wmb-step-build", !scanned ? "locked" : built ? "done" : "active", batchRunning);
    }
    function renderArea() {
      const element = document.getElementById("wmb-area-content");
      if (!element) return;
      let html = "";
      if (ui.sdkError) {
        html = `<p class="wmb-error">${escapeHtml(ui.sdkError)}</p>`;
      } else if (!sdk) {
        html = '<p class="wmb-muted">Waiting for the editor to finish loading.</p>';
      } else if (ui.selecting) {
        html = "<p>Drag for a box, or click corners for a free shape. Esc cancels.</p>" + buttonHtml("cancel-select", "Cancel", "wmb-quiet", false);
      } else {
        if (ui.areaError) html += `<p class="wmb-error">${escapeHtml(ui.areaError)}</p>`;
        if (!selectedBounds) {
          html += '<p class="wmb-muted">Zoom in until the streets are visible, then mark the part of the map you want filled in: drag for a box, or click corners for a free shape.</p>' + buttonHtml("select", "Mark area", "wmb-primary", false);
        } else {
          html += `<p>${escapeHtml(areaSizeText())}</p>` + buttonHtml("select", "Change area", "wmb-quiet", batchRunning);
        }
      }
      element.innerHTML = html;
    }
    let apiBoxOpen = false;
    let mapBoxOpen = false;
    function customApiHtml() {
      const saved = getCustomOverpassUrl();
      const activeHost = saved ? hostOf(saved) : "";
      const disabled = ui.scanning || batchRunning;
      const openAttr = apiBoxOpen || !!ui.apiError ? " open" : "";
      let html = `<details class="wmb-api-box" data-box="api"${openAttr}><summary class="wmb-api-head"><span>NextGIS / custom Overpass API</span>` + (activeHost ? `<span class="wmb-api-badge" title="${escapeHtml(activeHost)}">Active</span>` : "") + `</summary><div class="wmb-api-body"><div class="wmb-api-row"><input type="password" class="wmb-input" id="wmb-custom-api" placeholder="NextGIS Overpass URL or API key" value="${escapeHtml(saved)}" autocomplete="off" spellcheck="false"${disabled ? " disabled" : ""}>` + buttonHtml("save-api", "Save", "wmb-quiet", disabled) + (saved ? buttonHtml("clear-api", "Clear", "wmb-quiet", disabled) : "") + "</div>";
      if (ui.apiError) {
        html += `<p class="wmb-error" style="font-size:11px;margin-top:4px">${escapeHtml(ui.apiError)}</p>`;
      } else if (activeHost) {
        html += `<p class="wmb-muted" style="font-size:11px;margin-top:4px">Using ${escapeHtml(activeHost)} first.</p>`;
      }
      return html + "</div></details>";
    }
    function roadTypeMappingHtml(counts) {
      if (!counts.size) return "";
      const types = [...counts.keys()].sort((a, b) => a.localeCompare(b));
      const activeCount = types.filter((hw) => roadTypeOverrides.has(hw)).length;
      const openAttr = mapBoxOpen ? " open" : "";
      const rows = types.map((hw) => {
        const currentWmeType = inferWmeRoadType(hw, {});
        const options = WME_DRIVABLE_ROAD_TYPES.map(
          (rt) => `<option value="${rt.id}"${rt.id === currentWmeType ? " selected" : ""}>${escapeHtml(rt.label)}</option>`
        ).join("");
        return `<div class="wmb-map-row"><span class="wmb-map-osm" title="${escapeHtml(hw)}">${escapeHtml(hw.replace(/_/g, " "))}</span><select class="wmb-select" data-map-highway="${escapeHtml(hw)}"${batchRunning ? " disabled" : ""}>${options}</select></div>`;
      }).join("");
      return `<details class="wmb-api-box" data-box="mapping"${openAttr}><summary class="wmb-api-head"><span>Map OSM road types to WME</span>` + (activeCount ? `<span class="wmb-api-badge">${activeCount} custom</span>` : "") + `</summary><div class="wmb-api-body wmb-map-list">${rows}</div></details>`;
    }
    function renderScan() {
      const element = document.getElementById("wmb-scan-content");
      if (!element) return;
      let html = "";
      if (!selectedBounds) {
        html = '<p class="wmb-muted">Compares OpenStreetMap with WME inside the area. Press Start once the area is marked.</p>' + customApiHtml();
      } else if (ui.scanning) {
        html = progressHtml();
      } else if (ui.scanError) {
        html = `<p class="wmb-error">${escapeHtml(ui.scanError)}</p>` + buttonHtml("scan", "Scan again", "wmb-quiet", false) + customApiHtml();
      } else if (!comparisonData) {
        html = buttonHtml("scan", "Start", "wmb-primary", batchRunning) + customApiHtml();
      } else {
        const missing = comparisonData.roads.missing.length;
        const matched = comparisonData.roads.matched.length;
        html += `<p><b>${missing}</b> ${missing === 1 ? "road" : "roads"} inside the area ${missing === 1 ? "is" : "are"} missing from WME.</p>`;
        const rows = [];
        if (matched) rows.push(["Already in WME", matched]);
        if (comparisonData.touching) rows.push(["Outside the area or only touching it", comparisonData.touching]);
        if (comparisonData.loops) rows.push(["Closed loops, left for the roundabout tool", comparisonData.loops]);
        if (rows.length) html += factsHtml(rows);
        if (ui.scanInfo) {
          html += `<p class="wmb-muted">OpenStreetMap answered in ${escapeHtml(ui.scanInfo.seconds)} s from ${escapeHtml(ui.scanInfo.host)}.</p>`;
        }
        if (ui.scanZoom != null && ui.scanZoom < ALL_STREETS_ZOOM) {
          html += `<p class="wmb-warn">The map was at zoom ${ui.scanZoom} for this scan. WME loads every street only from zoom ${ALL_STREETS_ZOOM}, so streets that already exist may be counted as missing. Zoom in and scan again.</p>`;
        }
        const counts = /* @__PURE__ */ new Map();
        for (const item of remainingMissing()) {
          const key = highwayOf(item);
          counts.set(key, (counts.get(key) || 0) + 1);
        }
        if (counts.size) {
          const chips = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key, count]) => {
            const on = !excludedHighways.has(key);
            return `<label class="wmb-chip${on ? "" : " is-off"}"><input type="checkbox" data-highway="${escapeHtml(key)}"${on ? " checked" : ""}${batchRunning ? " disabled" : ""}><span>${escapeHtml(key.replace(/_/g, " "))}</span><b>${count}</b></label>`;
          }).join("");
          html += `<p class="wmb-muted">Untick a type to leave it out.</p><div class="wmb-chips">${chips}</div>` + roadTypeMappingHtml(counts);
        }
        html += buttonHtml("scan", "Scan again", "wmb-quiet", batchRunning) + customApiHtml();
      }
      element.innerHTML = html;
    }
    function resultHtml(result) {
      const stats = result.stats || {};
      const skipped = stats.skipped || [];
      const warnings = stats.warnings || [];
      const blockers = stats.saveBlockers || [];
      const copy = buttonHtml("copy-log", "Copy run log", "wmb-quiet", false);
      let html = '<div class="wmb-result wmb-stack">';
      if (!result.ok) {
        html += `<p class="wmb-error">The build stopped: ${escapeHtml(result.message)}</p>`;
        if (stats.created) {
          html += '<p class="wmb-muted">Roads drawn before it stopped are unsaved edits. Undo them in WME if they look wrong.</p>';
        }
        if (skipped.length) html += listHtml(`${plural(skipped.length, "road")} skipped`, skipped, 60);
        if (warnings.length) html += listHtml(plural(warnings.length, "warning"), warnings, 60);
        return html + copy + "</div>";
      }
      html += `<p><b>Drew ${plural(result.wayCount, "road")}</b> in ${escapeHtml(result.seconds)} s. Nothing is saved yet.</p>`;
      const facts = [
        ["Crossings", stats.crossings],
        ["T-junctions", stats.tees],
        ["Splits where properties change", stats.splits]
      ];
      if (stats.loopSplits) facts.push(["Extra nodes added", stats.loopSplits]);
      if (result.touchExisting) {
        facts.push(["Crossings with existing roads", stats.intersections]);
        facts.push(["Ends joined to existing roads", stats.endpointConnections]);
      } else {
        facts.push(["Open ends beside existing roads", stats.openEnds || 0]);
      }
      if (stats.cutAtScreen) facts.push(["Roads stopped at the edge of the screen", stats.cutAtScreen]);
      if (stats.propertiesFailed) facts.push(["Properties that failed", stats.propertiesFailed]);
      html += factsHtml(facts);
      if (blockers.length) {
        html += `<p class="wmb-warn">${plural(blockers.length, "problem")} found on the new roads. ${blockers.length === 1 ? "It" : "Each one"} will probably stop the save, so fix or delete ${blockers.length === 1 ? "that segment" : "those segments"} first.</p>` + listHtml("Where the problems are", blockers, 60);
      }
      if (!result.touchExisting && stats.openEnds) {
        html += '<p class="wmb-muted">Existing roads are left untouched. Join those ends by hand. The run log gives the spot for each one.</p>';
      }
      if (skipped.length) html += listHtml(`${plural(skipped.length, "road")} skipped`, skipped, 60);
      if (warnings.length) html += listHtml(plural(warnings.length, "warning"), warnings, 60);
      html += copy + '<p class="wmb-muted">Check the map, then press Save in WME, or undo.</p>';
      return html + "</div>";
    }
    function offScreenChoiceHtml() {
      const count = ui.offScreenCount || 0;
      const one = count === 1;
      const mode = ui.offScreenMode || "full";
      const options = [
        ["full", one ? "Draw the full road (past screen edge)" : "Draw the full roads (past screen edge)"],
        ["clip", one ? "Cut it at the edge of the screen" : "Cut them at the edge of the screen"],
        ["skip", one ? "Do not draw that road" : "Do not draw off-screen roads"]
      ];
      const radios = options.map(
        ([val, label]) => `<label style="display:flex;gap:6px;align-items:center;margin-top:5px;cursor:pointer;color:var(--wmb-ink)"><input type="radio" name="wmb-offscreen-mode" data-offscreen-mode="${val}" style="margin:0;accent-color:var(--wmb-sign);cursor:pointer"${mode === val ? " checked" : ""}><span>${escapeHtml(label)}</span></label>`
      ).join("");
      return `<div class="wmb-warn"><div><b>${escapeHtml(plural(count, "road"))}</b> ${one ? "runs" : "run"} past the edge of the screen. Choose how to handle ${one ? "it" : "them"}:</div>` + radios + "</div>";
    }
    function renderBuild() {
      const element = document.getElementById("wmb-build-content");
      if (!element) return;
      let html = "";
      if (batchRunning) {
        html = progressHtml();
      } else {
        const scanned = isScanned();
        const queue = scanned ? getBuildQueue() : [];
        if (ui.result) html += resultHtml(ui.result);
        if (!scanned) {
          if (!ui.result) {
            html += '<p class="wmb-muted">Draws every missing road, joins the new roads to each other, and fills in type, direction, speed, name and city.</p>';
          }
        } else if (queue.length) {
          if (ui.buildBlock) html += `<p class="wmb-warn">${escapeHtml(ui.buildBlock)}</p>`;
          if (ui.offScreenAsked) html += offScreenChoiceHtml();
          const drawCount = ui.offScreenAsked && ui.offScreenMode === "skip" ? Math.max(0, queue.length - (ui.offScreenCount || 0)) : queue.length;
          const label = ui.offScreenAsked ? `Draw ${plural(drawCount, "road")} now` : `Draw ${plural(queue.length, "road")}`;
          html += buttonHtml("build", label, "wmb-primary", drawCount === 0);
          html += `<label class="wmb-muted" style="display:flex;gap:6px;align-items:flex-start;cursor:pointer"><input type="checkbox" data-act="touch-existing" style="margin:2px 0 0;flex:0 0 auto"${BATCH.TOUCH_EXISTING_ROADS ? " checked" : ""}><span>Also join the new roads to existing roads (experimental). An existing road is only split where a new road meets it. It is never retyped or shortened. Two small things can change on it: a dead end that touches a new road is moved onto that road (less than 1 m), and a shape point left right beside a new junction is removed.</span></label>`;
          if (!ui.result && !ui.buildBlock && !ui.offScreenAsked) {
            html += '<p class="wmb-muted">Each road is drawn to its end, also past the edge of the area. Nothing is saved until you press Save in WME.</p>';
          }
        } else if (!ui.result) {
          html += remainingMissing().length ? '<p class="wmb-muted">Every road type is unticked, so there is nothing to draw.</p>' : '<p class="wmb-muted">Nothing to draw. Every OpenStreetMap road inside the area is already in WME.</p>';
        }
      }
      element.innerHTML = html;
    }
    function render() {
      if (!document.getElementById("wmb-panel")) return;
      try {
        renderArea();
        renderScan();
        renderBuild();
        updateSteps();
      } catch (error) {
        console.error(`[${SCRIPT_NAME}] render failed`, error);
      }
    }
    function copyRunLog(button) {
      const text = runLog.text() || "No build has run yet.";
      const done = () => {
        if (!button) return;
        button.textContent = "Copied";
        setTimeout(() => {
          if (document.body.contains(button)) button.textContent = "Copy run log";
        }, 1600);
      };
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(() => showRunLog());
      } else {
        showRunLog();
      }
    }
    function showRunLog() {
      let box = document.getElementById("wmb-log-box");
      if (!box) {
        box = document.createElement("div");
        box.id = "wmb-log-box";
        box.innerHTML = `
                <div class="wmb-log-head">
                    <span>Run log. Select all with Ctrl+A, then copy.</span>
                    <button type="button" id="wmb-log-close" aria-label="Close run log">\xD7</button>
                </div>
                <textarea id="wmb-log-text" readonly></textarea>
            `;
        document.body.appendChild(box);
        document.getElementById("wmb-log-close").addEventListener("click", () => box.remove());
      }
      const textarea = document.getElementById("wmb-log-text");
      textarea.value = runLog.text() || "No build has run yet.";
      textarea.focus();
      textarea.select();
    }
    function stepHtml(id, title, contentId) {
      return `
            <div class="wmb-step" id="${id}">
                <div class="wmb-node"></div>
                <div class="wmb-step-main">
                    <div class="wmb-step-title">${title}</div>
                    <div class="wmb-step-content wmb-stack" id="${contentId}"></div>
                </div>
            </div>
        `;
    }
    function placePanel(panel, left, top) {
      const maxLeft = Math.max(0, window.innerWidth - 60);
      const maxTop = Math.max(0, window.innerHeight - 36);
      panel.style.left = `${Math.min(maxLeft, Math.max(0, left))}px`;
      panel.style.top = `${Math.min(maxTop, Math.max(0, top))}px`;
      panel.style.right = "auto";
    }
    function setMinimized(panel, minimized) {
      panel.classList.toggle("is-min", minimized);
      const button = panel.querySelector("#wmb-min");
      if (button) {
        button.textContent = minimized ? "+" : "\u2013";
        button.title = minimized ? "Open panel" : "Minimize panel";
        button.setAttribute("aria-expanded", String(!minimized));
      }
    }
    function createUI() {
      if (document.getElementById("wmb-panel")) return;
      const panel = document.createElement("div");
      panel.id = "wmb-panel";
      panel.innerHTML = `
            <div class="wmb-head" id="wmb-head">
                <span class="wmb-title">WMEgypt Map Build <span class="wmb-ver">${escapeHtml(SCRIPT_VERSION)}</span></span>
                <button type="button" class="wmb-icon-btn" id="wmb-min" data-act="minimize" title="Minimize panel">\u2013</button>
            </div>
            <div class="wmb-body" id="wmb-body">
                ${stepHtml("wmb-step-area", "Mark the area", "wmb-area-content")}
                ${stepHtml("wmb-step-scan", "Find missing roads", "wmb-scan-content")}
                ${stepHtml("wmb-step-build", "Draw the roads", "wmb-build-content")}
            </div>
        `;
      document.body.appendChild(panel);
      const settings = loadSettings();
      if (Number.isFinite(settings.left) && Number.isFinite(settings.top)) {
        placePanel(panel, settings.left, settings.top);
      }
      setMinimized(panel, !!settings.minimized);
      if (settings.roadTypeOverrides && typeof settings.roadTypeOverrides === "object") {
        for (const [hw, rt] of Object.entries(settings.roadTypeOverrides)) {
          const n = Number(rt);
          if (Number.isFinite(n) && !NOT_DRAWN_ROAD_TYPES.has(n)) {
            roadTypeOverrides.set(String(hw).toLowerCase(), n);
          }
        }
      }
      const commitCustomApiInput = (silentEmpty = false) => {
        const input = panel.querySelector("#wmb-custom-api");
        if (!input) return true;
        const raw = input.value.trim();
        if (!raw && silentEmpty) return true;
        const normalized = normalizeCustomOverpassUrl(raw);
        if (normalized === null) {
          ui.apiError = "Enter a valid NextGIS Overpass URL or API key.";
          renderScan();
          return false;
        }
        const prev = getCustomOverpassUrl();
        ui.apiError = "";
        saveSettings({ customOverpass: normalized });
        if (normalized !== prev) forceFreshOsm = true;
        return true;
      };
      panel.addEventListener("toggle", (event) => {
        const details = event.target;
        if (details?.dataset?.box === "api") apiBoxOpen = details.open;
        else if (details?.dataset?.box === "mapping") mapBoxOpen = details.open;
      }, true);
      panel.addEventListener("click", async (event) => {
        const button = event.target.closest?.("[data-act]");
        if (!button || button.disabled) return;
        switch (button.dataset.act) {
          case "minimize": {
            const minimized = !panel.classList.contains("is-min");
            setMinimized(panel, minimized);
            saveSettings({ minimized });
            break;
          }
          case "select":
            void startSelection();
            break;
          case "cancel-select":
            cancelSelection();
            break;
          case "save-api":
            if (commitCustomApiInput(false)) renderScan();
            break;
          case "clear-api":
            ui.apiError = "";
            saveSettings({ customOverpass: "" });
            renderScan();
            break;
          // 3.9.0: the first scan after marking (state 'ready') may use
          // the cached OpenStreetMap answer; "Scan again" and "Try
          // again" always ask OpenStreetMap.
          // 3.9.1: 3.9.0 tested ui.state here, which this file does not
          // have, so "Scan again" never asked OpenStreetMap again. A
          // scan is a repeat when there is already a result or an error.
          case "scan":
            if (!commitCustomApiInput(true)) break;
            forceFreshOsm = !!comparisonData || !!ui.scanError;
            void scanArea();
            break;
          // 3.9.0: the "also join to existing roads" switch. Its box is
          // not in the panel yet; the value is read by
          // BATCH.TOUCH_EXISTING_ROADS (Section 1).
          // 3.9.1: reads the box that was clicked (there is no ui.panel).
          case "touch-existing":
            try {
              localStorage.setItem("wmb-touch-existing", button.checked ? "1" : "0");
            } catch (error) {
              log("The switch could not be stored:", error);
            }
            break;
          case "build":
            void buildMissingRoads();
            break;
          case "copy-log":
            copyRunLog(button);
            break;
          case "goto": {
            const lat = Number(button.dataset.lat);
            const lon = Number(button.dataset.lon);
            const id = Number(button.dataset.segment);
            let moved = false;
            try {
              await sdk.Map.setMapCenter({ lonLat: { lat, lon }, zoomLevel: 20 });
              moved = true;
            } catch (error) {
              log("setMapCenter failed:", error);
              try {
                const d = 4e-4;
                await sdk.Map.zoomToExtent({ bbox: [lon - d, lat - d, lon + d, lat + d] });
                moved = true;
              } catch (error2) {
                log("zoomToExtent failed:", error2);
              }
            }
            if (button.dataset.segment) {
              setTimeout(async () => {
                if (!await liveSegment(id)) return;
                try {
                  await sdk.Editing.setSelection({ selection: { ids: [id], objectType: "segment" } });
                } catch (error) {
                  log("setSelection failed:", error);
                }
              }, 700);
            }
            button.textContent = moved ? "Shown" : "Could not move the map";
            break;
          }
          default:
            break;
        }
      });
      panel.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && event.target?.id === "wmb-custom-api") {
          event.preventDefault();
          if (commitCustomApiInput(false)) renderScan();
        }
      });
      panel.addEventListener("change", (event) => {
        const target = event.target;
        if (target?.matches?.("input[data-offscreen-mode]")) {
          ui.offScreenMode = target.dataset.offscreenMode || "full";
          renderBuild();
          return;
        }
        if (target?.matches?.("input[data-highway]")) {
          const key = target.dataset.highway;
          if (target.checked) excludedHighways.delete(key);
          else excludedHighways.add(key);
          ui.offScreenAsked = false;
          ui.offScreenCount = 0;
          target.closest(".wmb-chip")?.classList.toggle("is-off", !target.checked);
          renderBuild();
          updateSteps();
          return;
        }
        if (target?.matches?.("select[data-map-highway]")) {
          const hw = String(target.dataset.mapHighway || "").toLowerCase();
          const chosen = Number(target.value);
          if (hw && Number.isFinite(chosen)) {
            roadTypeOverrides.set(hw, chosen);
            saveSettings({ roadTypeOverrides: Object.fromEntries(roadTypeOverrides) });
            renderScan();
          }
        }
      });
      const head = panel.querySelector("#wmb-head");
      let drag = null;
      head.addEventListener("mousedown", (event) => {
        if (event.button !== 0 || event.target.closest("button")) return;
        const rect = panel.getBoundingClientRect();
        drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
        event.preventDefault();
      });
      window.addEventListener("mousemove", (event) => {
        if (!drag) return;
        placePanel(panel, event.clientX - drag.dx, event.clientY - drag.dy);
      }, true);
      window.addEventListener("mouseup", () => {
        if (!drag) return;
        drag = null;
        const rect = panel.getBoundingClientRect();
        saveSettings({ left: Math.round(rect.left), top: Math.round(rect.top) });
      }, true);
    }
    function injectCSS() {
      if (document.getElementById("wmb-style")) return;
      const style = document.createElement("style");
      style.id = "wmb-style";
      style.textContent = `
            #wmb-panel, #wmb-log-box, #wmb-select-overlay, #wmb-area-layer {
                --wmb-sheet: #ffffff;
                --wmb-verge: #f0f4f2;
                --wmb-kerb: #d2dadd;
                --wmb-ink: #17242b;
                --wmb-asphalt: #586770;
                --wmb-sign: #0a6e55;
                --wmb-sign-deep: #075341;
                --wmb-amber: #e8a200;
                --wmb-amber-ink: #7a5200;
                --wmb-stop: #b3261e;
                direction: ltr;
                text-align: left;
                font-family: Rubik, "Segoe UI", system-ui, -apple-system, sans-serif;
            }
            #wmb-panel, #wmb-panel *, #wmb-log-box, #wmb-log-box * { box-sizing: border-box; }

            #wmb-panel {
                position: fixed; top: 64px; right: 16px; z-index: 999990;
                width: 300px; max-height: calc(100vh - 80px);
                display: flex; flex-direction: column;
                background: var(--wmb-sheet); color: var(--wmb-ink);
                border: 1px solid var(--wmb-kerb); border-radius: 10px;
                box-shadow: 0 8px 26px rgba(23, 36, 43, .24);
                font-size: 13px; line-height: 1.45;
            }
            #wmb-panel.is-min { width: auto; }
            #wmb-panel.is-min .wmb-body { display: none; }

            #wmb-panel .wmb-head {
                flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 16px;
                padding: 8px 8px 8px 14px; cursor: move; user-select: none;
                border-bottom: 1px solid var(--wmb-kerb);
            }
            #wmb-panel.is-min .wmb-head { border-bottom: 0; }
            #wmb-panel .wmb-title { font-size: 14px; font-weight: 600; letter-spacing: .01em; }
            #wmb-panel .wmb-ver {
                margin-left: 4px; color: var(--wmb-asphalt); font-size: 11px; font-weight: 400;
                font-variant-numeric: tabular-nums;
            }
            #wmb-panel .wmb-icon-btn {
                appearance: none; margin: 0; padding: 0; width: 26px; height: 26px;
                border: 0; border-radius: 6px; background: transparent; color: var(--wmb-asphalt);
                font: inherit; font-size: 17px; line-height: 1; cursor: pointer;
            }
            #wmb-panel .wmb-icon-btn:hover { background: var(--wmb-verge); color: var(--wmb-ink); }

            #wmb-panel .wmb-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 16px 14px; }

            /* step rail */
            #wmb-panel .wmb-step {
                position: relative; display: grid; grid-template-columns: 14px minmax(0, 1fr);
                column-gap: 12px; padding-bottom: 18px;
            }
            #wmb-panel .wmb-step:last-child { padding-bottom: 0; }
            #wmb-panel .wmb-step::before {
                content: ''; position: absolute; left: 6px; top: 19px; bottom: -1px;
                border-left: 2px dashed var(--wmb-kerb);
            }
            #wmb-panel .wmb-step:last-child::before { display: none; }
            #wmb-panel .wmb-step.is-done::before { border-left: 2px solid var(--wmb-sign); }
            #wmb-panel .wmb-node {
                position: relative; z-index: 1; width: 14px; height: 14px; margin-top: 3px;
                border: 2px solid var(--wmb-kerb); border-radius: 50%; background: var(--wmb-sheet);
            }
            #wmb-panel .wmb-step.is-active .wmb-node { border-color: var(--wmb-sign); }
            #wmb-panel .wmb-step.is-done .wmb-node { border-color: var(--wmb-sign); background: var(--wmb-sign); }
            #wmb-panel .wmb-step.is-busy .wmb-node {
                border-color: var(--wmb-amber); background: var(--wmb-amber);
                animation: wmb-pulse 1.2s ease-out infinite;
            }
            @keyframes wmb-pulse {
                0% { box-shadow: 0 0 0 0 rgba(232, 162, 0, .55); }
                100% { box-shadow: 0 0 0 9px rgba(232, 162, 0, 0); }
            }
            @media (prefers-reduced-motion: reduce) {
                #wmb-panel .wmb-step.is-busy .wmb-node { animation: none; }
            }

            #wmb-panel .wmb-step-title { font-size: 13px; font-weight: 600; line-height: 20px; }
            #wmb-panel .wmb-step.is-locked .wmb-step-title { color: var(--wmb-asphalt); font-weight: 500; }
            #wmb-panel .wmb-step-content { margin-top: 4px; }

            #wmb-panel .wmb-stack > * { margin: 0; }
            #wmb-panel .wmb-stack > * + * { margin-top: 8px; }
            #wmb-panel p { margin: 0; font-size: 13px; }
            #wmb-panel b { font-weight: 600; font-variant-numeric: tabular-nums; }
            #wmb-panel .wmb-muted { color: var(--wmb-asphalt); font-size: 12px; }
            #wmb-panel .wmb-error { color: var(--wmb-stop); overflow-wrap: anywhere; }
            #wmb-panel .wmb-warn {
                padding: 7px 9px; border-left: 3px solid var(--wmb-amber);
                background: #fdf6e3; color: var(--wmb-amber-ink); font-size: 12px; border-radius: 0 6px 6px 0;
            }

            #wmb-panel .wmb-progress { color: var(--wmb-ink); font-size: 12px; overflow-wrap: anywhere; }
            #wmb-panel .wmb-progress small { display: block; color: var(--wmb-asphalt); font-size: 11px; }

            /* buttons */
            #wmb-panel .wmb-btn {
                appearance: none; display: block; margin-left: 0; margin-right: 0;
                border-radius: 7px; font: inherit; font-size: 13px; line-height: 1.2;
                cursor: pointer; text-align: center; text-transform: none; letter-spacing: 0;
            }
            #wmb-panel .wmb-btn.wmb-primary {
                width: 100%; padding: 9px 12px; border: 1px solid var(--wmb-sign);
                background: var(--wmb-sign); color: #fff; font-weight: 600;
            }
            #wmb-panel .wmb-btn.wmb-primary:hover:not(:disabled) { background: var(--wmb-sign-deep); border-color: var(--wmb-sign-deep); }
            #wmb-panel .wmb-btn.wmb-quiet {
                padding: 5px 10px; border: 1px solid var(--wmb-kerb);
                background: var(--wmb-sheet); color: var(--wmb-ink); font-weight: 500;
            }
            #wmb-panel .wmb-btn.wmb-quiet:hover:not(:disabled) { background: var(--wmb-verge); }
            #wmb-panel .wmb-btn:disabled { opacity: .45; cursor: not-allowed; }
            #wmb-panel .wmb-btn:focus-visible,
            #wmb-panel .wmb-icon-btn:focus-visible,
            #wmb-panel .wmb-chip input:focus-visible,
            #wmb-panel .wmb-input:focus-visible,
            #wmb-panel .wmb-select:focus-visible,
            #wmb-panel summary:focus-visible { outline: 2px solid var(--wmb-amber); outline-offset: 2px; }

            /* collapsible boxes (NextGIS API + OSM->WME road type mapping) */
            #wmb-panel .wmb-api-box {
                padding: 6px 8px; border: 1px solid var(--wmb-kerb); border-radius: 7px;
                background: var(--wmb-verge);
            }
            #wmb-panel .wmb-api-head {
                display: flex; align-items: center; justify-content: space-between; gap: 6px;
                font-size: 11px; font-weight: 600; color: var(--wmb-asphalt);
                cursor: pointer; list-style: none; user-select: none;
            }
            #wmb-panel .wmb-api-head::-webkit-details-marker { display: none; }
            #wmb-panel .wmb-api-head::before {
                content: '\u25B8'; font-size: 10px; color: var(--wmb-asphalt); margin-right: 4px;
            }
            #wmb-panel .wmb-api-box[open] > .wmb-api-head::before { content: '\u25BE'; }
            #wmb-panel .wmb-api-head > span:first-child { flex: 1 1 auto; }
            #wmb-panel .wmb-api-body { margin-top: 6px; }
            #wmb-panel .wmb-api-badge {
                padding: 1px 6px; border-radius: 999px; background: var(--wmb-sign);
                color: #fff; font-size: 10px; font-weight: 600;
            }
            #wmb-panel .wmb-api-row { display: flex; align-items: center; gap: 4px; }
            #wmb-panel .wmb-input {
                flex: 1 1 auto; min-width: 0; padding: 5px 7px;
                border: 1px solid var(--wmb-kerb); border-radius: 6px;
                background: var(--wmb-sheet); color: var(--wmb-ink);
                font: inherit; font-size: 11px; line-height: 1.2;
            }
            #wmb-panel .wmb-api-row .wmb-btn.wmb-quiet { padding: 5px 7px; font-size: 11px; flex: 0 0 auto; }

            /* OSM -> WME road type mapping rows */
            #wmb-panel .wmb-map-list { display: flex; flex-direction: column; gap: 5px; }
            #wmb-panel .wmb-map-row {
                display: flex; align-items: center; justify-content: space-between; gap: 6px;
            }
            #wmb-panel .wmb-map-osm {
                flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
                font-size: 11px; font-weight: 500; color: var(--wmb-ink);
            }
            #wmb-panel .wmb-select {
                flex: 0 0 132px; max-width: 132px; padding: 3px 5px;
                border: 1px solid var(--wmb-kerb); border-radius: 6px;
                background: var(--wmb-sheet); color: var(--wmb-ink);
                font: inherit; font-size: 11px; line-height: 1.2; cursor: pointer;
            }

            /* road-type chips */
            #wmb-panel .wmb-chips { display: flex; flex-wrap: wrap; gap: 5px; }
            #wmb-panel .wmb-chip {
                display: inline-flex; align-items: center; gap: 6px; margin: 0; padding: 3px 9px 3px 6px;
                border: 1px solid var(--wmb-kerb); border-radius: 999px; background: var(--wmb-sheet);
                color: var(--wmb-ink); font-size: 12px; font-weight: 400; line-height: 18px; cursor: pointer;
            }
            #wmb-panel .wmb-chip input { margin: 0; width: 13px; height: 13px; accent-color: var(--wmb-sign); cursor: pointer; }
            #wmb-panel .wmb-chip.is-off { background: var(--wmb-verge); color: var(--wmb-asphalt); }
            #wmb-panel .wmb-chip.is-off span { text-decoration: line-through; }

            /* facts and result */
            #wmb-panel .wmb-result { padding-bottom: 2px; }
            #wmb-panel .wmb-fact {
                display: flex; justify-content: space-between; gap: 12px; padding: 4px 0;
                border-bottom: 1px solid var(--wmb-verge); font-size: 12px;
            }
            #wmb-panel .wmb-fact:last-child { border-bottom: 0; }
            #wmb-panel .wmb-fact span { color: var(--wmb-asphalt); }
            #wmb-panel .wmb-more { font-size: 12px; }
            #wmb-panel .wmb-more summary { display: list-item; cursor: pointer; color: var(--wmb-ink); font-weight: 500; }
            #wmb-panel .wmb-more-list {
                max-height: 150px; overflow-y: auto; margin-top: 6px; padding: 7px 9px;
                background: var(--wmb-verge); border-radius: 6px; color: var(--wmb-asphalt); overflow-wrap: anywhere;
            }
            #wmb-panel .wmb-more-list div + div { margin-top: 5px; }

            /* selection overlay */
            #wmb-select-overlay {
                position: fixed; z-index: 999980; cursor: crosshair; background: rgba(23, 36, 43, .12);
            }
            #wmb-select-overlay .wmb-select-hint {
                position: absolute; top: 14px; left: 50%; transform: translateX(-50%);
                max-width: 80%; padding: 7px 14px; border-radius: 7px; background: var(--wmb-ink); color: #fff;
                font-size: 13px; line-height: 1.4; text-align: center; pointer-events: none;
            }
            #wmb-select-overlay .wmb-select-box {
                position: absolute; display: none; box-sizing: border-box; pointer-events: none;
                border: 2px dashed var(--wmb-amber); background: rgba(232, 162, 0, .16);
            }
            #wmb-select-overlay .wmb-select-svg {
                position: absolute; left: 0; top: 0; width: 100%; height: 100%;
                overflow: visible; pointer-events: none;
            }
            #wmb-select-overlay .wmb-select-line {
                fill: rgba(232, 162, 0, .16); stroke: var(--wmb-amber); stroke-width: 2; stroke-dasharray: 7 5;
            }
            #wmb-select-overlay .wmb-select-dots circle { fill: #fff; stroke: var(--wmb-ink); stroke-width: 1.5; }
            #wmb-select-overlay .wmb-select-dots circle.is-first { fill: var(--wmb-amber); }

            /* outline of the marked area */
            #wmb-area-layer { position: fixed; z-index: 999970; overflow: hidden; pointer-events: none; }
            #wmb-area-layer svg { position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; }
            #wmb-area-layer polygon {
                fill: none; stroke: var(--wmb-amber); stroke-width: 2; stroke-dasharray: 7 5;
                filter: drop-shadow(0 0 1px rgba(23, 36, 43, .9));
            }

            /* run log window */
            #wmb-log-box {
                position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 1000020;
                width: 720px; max-width: 95vw; height: 70vh; display: flex; flex-direction: column;
                background: var(--wmb-sheet); color: var(--wmb-ink); border: 1px solid var(--wmb-kerb);
                border-radius: 10px; box-shadow: 0 12px 40px rgba(23, 36, 43, .35); font-size: 13px;
            }
            #wmb-log-box .wmb-log-head {
                display: flex; justify-content: space-between; align-items: center;
                padding: 9px 9px 9px 14px; font-weight: 600; border-bottom: 1px solid var(--wmb-kerb);
            }
            #wmb-log-box .wmb-log-head button {
                appearance: none; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 6px;
                background: transparent; color: var(--wmb-asphalt); font-size: 20px; line-height: 1; cursor: pointer;
            }
            #wmb-log-box .wmb-log-head button:hover { background: var(--wmb-verge); color: var(--wmb-ink); }
            #wmb-log-text {
                flex: 1 1 auto; margin: 10px; padding: 8px; resize: none; white-space: pre;
                background: var(--wmb-verge); color: var(--wmb-ink); border: 1px solid var(--wmb-kerb);
                border-radius: 6px; font-family: Consolas, "Courier New", monospace; font-size: 11px;
            }
        `;
      document.head.appendChild(style);
    }
    async function init2() {
      log(`Starting v${SCRIPT_VERSION}...`);
      restorePreferredOverpassServer();
      injectCSS();
      createUI();
      render();
      try {
        await initSDK();
      } catch (error) {
        console.error(`[${SCRIPT_NAME}] SDK error`, error);
        ui.sdkError = `The editor's script interface did not load: ${error?.message || error} Reload the page.`;
      }
      render();
    }
    init2();
  }
  var init_app = __esm({
    "scripts/map-build/src/app.js"() {
    }
  });

  // scripts/map-build/src/main.js
  var require_main = __commonJS({
    "scripts/map-build/src/main.js"() {
      init_app();
      console.log("[WMEgypt Map Build] Bundle loaded");
      init();
    }
  });
  require_main();
})();
