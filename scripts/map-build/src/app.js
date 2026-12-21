/*
 * What it does: Contains the complete map-build application implementation,
 * preserving the original section order and shared lexical scope.
 * Why it exists: An ES module boundary must initialize the script once while
 * keeping save-critical WME action history and cross-section state unchanged.
 * What problem it solves: Prevents a refactor-only module split from changing
 * coordinate math, pre-validation, junction atomicity, or async SDK behavior.
 */

/* ======================================================================
   GUIDE — READ THIS FIRST
   This block is the architectural map of the whole script. It is written
   for whoever edits the script next: the owner, or an AI assistant in a
   new conversation that has never seen this code before.
   ======================================================================

   WHAT THE SCRIPT DOES
   --------------------
   A Tampermonkey userscript for the Waze Map Editor (WME). The editor
   marks an area on the map and presses Start. The script queries
   OpenStreetMap (OSM v0.6 map.json and/or Overpass mirrors) for the
   roads in that area, compares them with the roads WME already has,
   allows optional per-highway road-type overrides, and draws the missing
   ones as unsaved WME edits: geometry, junctions between the new roads
   (and optionally existing roads), road type, direction, speed, lanes,
   street name, and city. The editor reviews the result and presses Save
   in WME manually.

   HOW IT IS DISTRIBUTED
   ---------------------
   One file in a GitHub Gist. Colleagues install it once from the raw
   link; Tampermonkey then checks @updateURL about once a day and
   installs a newer copy when the @version number in the header above is
   HIGHER than the installed one. So:

     * @version in the header is the ONLY version number in the file.
       SCRIPT_VERSION (Section 1) reads it through GM_info. Never write
       a version number anywhere else.
     * Every published change must raise @version, or nobody gets it.

   THE SECTIONS
   ------------
   The file is ONE function (an IIFE) cut into 12 sections. A section
   starts at its banner line (a line of block characters with the
   section name) and ends on the line before the next banner.

     1  CONFIG     Every number, threshold, switch, and shared state.
     2  CORE       Small helpers and pure geometry (distances, crossings,
                   clipping). Knows nothing about WME, OSM, or the panel.
     3  OSM        Reading roads from OpenStreetMap: servers, cache,
                   query, parsing, reading tags (name, city...).
     4  WME        Talking to the editor via async WME SDK ({ mode: 'async' }):
                   SDK start-up, map view, segments, nodes, upfront
                   pre-validation proxy, and created-segment tracking.
     5  SCAN       Deciding which OSM roads are missing from WME.
     6  PROPS      Turning OSM tags into WME values: road type,
                   direction, speed, lanes, flags, name, city.
     7  JUNCTIONS  Turning roads into WME segments that are joined to
                   each other (and optionally to existing roads).
     8  BUILD      The "Draw" button: what to draw for each road, the
                   order of the steps, the audits, the run log.
     9  SELECT     Marking the area on the map (box or free shape) and
                   showing its outline.
    10  UI         The panel: steps, buttons, texts, result, log window.
    11  STYLE      The CSS: colours and layout of the panel.
    12  START      init(): the only code that runs when the file loads.

   WHERE A REQUEST USUALLY LANDS
   -----------------------------
     "change a number / a limit / a default"        -> 1
     "add or remove an Overpass server"             -> 1 (list), 3 (logic)
     "a road is wrongly counted as missing/present" -> 5
     "wrong road type / speed / name / city"        -> 6
     "roads are not joined / broken segments"       -> 7
     "draw only inside the area / change the steps" -> 8
     "a different way to mark the area"             -> 9
     "add a button / change a message"              -> 10 (and 1 for a
                                                      new switch)
     "change colours / sizes"                       -> 11

   HOW TO CHANGE THIS SCRIPT (rules for the editor / AI assistant)
   ---------------------------------------------------------------
   1. Work out which section(s) the request touches. Read the header of
      each of those sections first: it says what the section does, what
      it uses from other sections, and who uses it.
   2. Hand back ONLY the sections that changed, each one COMPLETE, from
      its banner line to the line before the next banner, ready to paste
      over the old one. Never hand back fragments, and never write
      "rest unchanged" inside a section. Do not reprint sections that
      did not change.
   3. Say which new @version the owner must type in the header (patch
      number for fixes, minor number for features), and add one line to
      "CHANGES TO THIS SECTION" in the header of every section you
      changed. That list travels with the section, so there is no
      separate changelog to maintain.
   4. Do not change the header (@grant, @connect, @match, URLs) unless
      the request needs it; if it does, say so clearly, because the
      owner edits the header by hand.
   5. One scope: every section lives inside the same IIFE, so functions
      and variables are shared directly, with no imports. Function
      declarations are hoisted, so the order of functions does not
      matter. But top-level const/let are only usable after their line
      has run, therefore:
        * no section runs code at load time; only Section 12 does;
        * a new number or switch goes into Section 1;
        * state used by more than one section goes into Section 1,
          state used by one section stays at the top of that section.
   6. Do not monkey-patch (reassign a function from another section).
      Change the function where it lives.
   7. Comments are in English and explain WHY, not only what. Every
      non-trivial block or safeguard must document: what it does, why
      it exists, and what WME/SDK bug or save error it prevents.
   8. Some code paths are switched off by a flag in Section 1 and are
      kept on purpose (see the decisions below). Do not delete them
      unless the owner asks.
   9. After a change the owner tests in WME: the panel shows the new
      version; mark a small area; scan; draw; look at the run log; make
      sure Save is not refused; undo.

   HOW THE OWNER PUBLISHES A CHANGE
   --------------------------------
   Paste each returned section over the old one, raise @version in the
   header, test locally in Tampermonkey, then paste the whole file into
   the Gist and press "Update secret gist".

   THE FLOW, END TO END
   --------------------
     Section 12  init()            injects CSS, builds the panel, awaits
                                   async SDK readiness ('wme-ready').
     Section 9   startSelection()  the editor marks the area ->
                 finishSelection() stores selectedRing / selectedBounds,
                                   clears old results, and waits.
     Section 10  Start button      triggers scanArea() (Section 5).
     Section 5   scanArea()        WME roads + OSM roads -> missing roads
                                   in comparisonData + decision report.
     Section 10  the panel shows the count, highway chips, and optional
                 per-highway WME road-type mapping dropdowns.
     Section 8   buildMissingRoads()
                   a. decide what part of each road to draw
                   b. buildBatchNetwork()          (7) roads -> lines
                   c. addSegment for every line    (SDK)
                   d. splitLinesJoinedAtBothEnds() (7)
                   e. runBatchJunctions()          (7) X's, T's, splits, end-joins
                   f. rekeyBatchOwners()           (7)
                   g. fixTwoSegmentLoops()         (7)
                   h. existing roads: connectToExistingSafely() (7h, opt-in)
                      or logOpenEndsNearExisting()
                   i. applyBatchProperties()       (6)
                   j. audits + run log             (8)

   WORDS USED IN THE CODE
   ----------------------
     way      one OpenStreetMap road (an OSM "way"): tags + node ids +
              coordinates.
     ring     the marked area: a list of [lon, lat] corners. A box is a
              ring with four corners.
     edge     a piece of a way between two junction nodes.
     stroke   (called "line" in the run log) several edges chained
              THROUGH junctions and drawn as one WME segment at first.
     owner    an entry of createdWmeSegments: the list of WME segment
              ids that currently make up one drawn thing. Segments get
              new ids every time WME splits them, so every split must
              update the owner (replaceCreatedSegmentId).
     stub     the tiny helper piece left over after a T-junction is
              made by overshooting; it is deleted right away.
     existing a WME segment the script did not draw in this session.

   WME, SDK & SERVER CONSTRAINTS (DO NOT REGRESS)
   ----------------------------------------------
   Every rule below cost at least one refused save or runtime failure:
     * Async SDK ({ mode: 'async' }): WME deprecated synchronous SDK
       methods. All DataModel, Map, and Editing methods return native
       Promises and must be awaited. Only sdk.Events.on / off / once
       registration remains synchronous.
     * Sequential Action History (W.model.actionManager): WME replays
       and validates every action in order on Save. Creating an invalid
       segment in step 1 and deleting or fixing it in step 2 STILL fails
       the save at step 1. Always validate preconditions upfront via
       wmeSegments() before dispatching mutations.
     * Error 705 ("segment is connected to node, but has a different
       coordinate at edge"): The SDK hands out unsaved segment shapes
       rounded to 6 decimals while nodes keep full precision. Writing a
       read-back shape moves ends off their nodes. wmeSegments() snaps
       both endpoints onto their end nodes in every updateSegment with
       geometry. Never call sdk.DataModel.Segments.updateSegment directly.
     * Disconnected End Node on updateSegment: Calling updateSegment with
       geometry on a segment that one of its end nodes does not list in
       connectedSegmentIds makes WME hang that end on a brand-new node
       at the same spot. wmeSegments() verifies both nodes list the
       segment before updating geometry.
     * Stale Split/Deleted Saved Segments: A saved segment (id > 0)
       split or deleted in the session is still returned by getAll()
       with fromNodeId == null && toNodeId == null until Save.
       allSegments() and liveSegment() filter those ghosts out.
     * Error 745 ("Cannot convert non-WT type 1 to a WT type 5"): New
       lines start as Street (1) (decision D6) and the server refuses
       converting them to pedestrian types (5, 9, 10, 16). Pedestrian
       ways are excluded at parse time (NOT_DRAWN_ROAD_TYPES).
     * Short Segment / Zero-Length Leg Errors: Segments under ~1.1 m or
       with duplicate adjacent points fail Save with "Segment is too
       short (might be a point)". Enforced by SPLIT_CLEAR_M,
       SHORT_SEGMENT_M, cleanCreatedGeometry(), and wmeSegments().
     * Warning 2006 ("Intersecting segments with the same elevation"):
       Crossing on a shared shape point can leave a hidden vertex a few
       centimetres from the new node. Rewriting the four split pieces
       in batchCross() and stripping vertices within NODE_CLEAR_M of a
       junction node prevents this.
     * Save Warnings (editor may press "Save anyway"): 2000 possible
       disconnection; 2003 / 2009 isolated segment (all turns closed);
       2006 intersecting segments with same elevation.
     * Save Size Limit: ~70 roads (~3,000 actions) took ~150 s; 111
       roads (~4,500 actions) hit HTTP 504 after 5 minutes. Keep one
       save under ~70 roads.
     * SDK Node Merge Limit: The SDK cannot merge two nodes. A road end
       that must join a node already joining other roads (e.g. a 5th leg
       at a crossing -> "splitNode is null") or meeting < NODE_KEEP_M
       (3 m) from an existing node is left for manual connection.
     * Companion Tool: "WMEgypt Save Monitor" (external userscript) logs
       save payloads, server errors, and actionManager steps. When a
       save fails, test a small area and inspect both logs from the
       first action onward.

   ACTIVE DIAGNOSTICS
   ------------------
     * runLog.auditEachStep (Section 8): runs auditTopology() after
       every OK / FAIL / WARN line to pinpoint any step that leaves an
       unlisted node-segment link.
     * connectEndpointByOvershoot (Section 7d): T-DEBUG block logs
       split pieces when an end node does not list a piece.
     * repairBrokenNewSegments (Section 8): BROKEN lines log node links
       before deleting any broken new segment (D14).

   CURRENT DESIGN DECISIONS, AND WHY
   ---------------------------------
   These explain why the code looks the way it does. Each one names the
   switch or place that controls it.

   D1  Nothing is saved automatically. Everything the script does is an
       unsaved WME edit; the editor reviews it and saves or undoes.

   D2  Only official async SDK calls are used.
       Switch: USE_INTERNAL_WME_ACTIONS = false (Section 1).
       Why: Internal actions (W.model / MoveAndMergeNode) left node links
       half-updated, failing Save with "Node X is not connected to
       segment Y".

   D3  Roads are drawn as long lines THROUGH junctions, then cut.
       Why: The SDK cannot merge two nodes. Only addIntersection (two
       crossing lines) and splitSegment create shared nodes. Road ends
       are paired at junctions and drawn as one stroke, then cut via
       addIntersection (X) or OVERSHOOT_M + stub deletion (T).

   D4  Existing WME roads are untouched by default, with a per-run
       opt-in checkbox ("Also join to existing roads").
       Switch: BATCH.TOUCH_EXISTING_ROADS getter reading localStorage
       'wmb-touch-existing' (Section 1, off by default).
       Why: When off, open ends beside existing roads are listed in the
       run log (logOpenEndsNearExisting). When ticked on,
       connectToExistingSafely() (Section 7h) splits existing roads at
       clean junctions without moving, shortening, or retyping them.

   D5  The "merge two segments, then cross through the old node" trick
       is off. Switch: BATCH.ALLOW_MERGE_JOIN = false (Section 1).
       Why: Corrupted node links in testing (audit: "node does not list
       segment"). Such junctions are reported for manual connection.

   D6  addIntersection requires both segments to share the same roadType.
       All new lines are drawn with BATCH.BASE_ROAD_TYPE (1) and get
       their real roadType in Section 6 at the end. When types differ
       (e.g. joining to an existing road), the temporary retype is
       applied ONLY to the script-created segment, never the existing one.

   D7  Two segments are handed to addIntersection only when they meet
       in exactly ONE place.
       Why: addIntersection cuts both segments at EVERY meeting point
       but creates only one node, leaving extra pieces pointing at a
       missing node. separateBeforeJunction() (Section 7b) splits one
       segment midway between multiple contacts first.

   D8  A line that ends on other lines at BOTH ends gets a node in its
       middle before any junction is made (splitLinesJoinedAtBothEnds).
       Why: Joining both ends of a single unsplit segment left the first
       junction node without a link to the segment.

   D9  Loops. A line looping back onto itself is cut into three segments
       before joining (WME cannot join a segment to itself). Two new
       segments sharing both end nodes get an extra node in the middle
       (fixTwoSegmentLoops). Closed OSM ways (roundabouts) are skipped
       for the WME roundabout tool.

   D10 The marked area must be fully on screen; roads extending past the
       screen edge follow the editor's off-screen choice (full by
       default, clip at screen edge, or skip).
       Why: WME only holds roads of the visible map.

   D11 From zoom 16 only (ALL_STREETS_ZOOM). Below zoom 16 WME does not
       load every street, so existing streets would appear missing.

   D12 What counts as a road of the area: at least CLIP_MIN_PIECE_M
       (20 m) inside the marked ring. What counts as already present:
       (a) a WME point within CENTER_MATCH_MAX_M (40 m) of the inside
       centre ONLY when WME segments also run along at least
       NEAR_ALONG_SHARE (30%) of the inside piece within NEAR_ALONG_M
       (10 m, or NEAR_ALONG_SERVICE_M = 6 m for highway=service) and
       ~30 degrees (ALONG_ANGLE_COS_MIN = 0.87); OR (b) at least
       INSIDE_COVERED_SHARE (50%) of the inside piece covered within 6 m
       and ~30 degrees.

   D13 A road belonging to the area is drawn WHOLE (including outside the
       ring) so roads are not cut arbitrarily, unless its outside part
       is already in WME (OUTSIDE_COVERED_SHARE) or the editor chooses to
       clip/skip off-screen roads.

   D14 After the build, node/segment links are audited. Any NEW segment
       with a broken node link is deleted and reported so it does not
       block Save for the rest of the batch.

   D15 OpenStreetMap is queried via hedged parallel requests (OSM v0.6
       map.json raced against Overpass mirrors, cached in sessionStorage
       for OSM_CACHE_MAX_AGE_MS). First valid response wins.

   D16 SDK screen pixel conversion (getLonLatFromPixel) uses window
       coordinates (event.clientX / clientY), while map-container pixel
       helpers (getLonLatFromMapPixel / getMapPixelFromLonLat) are
       relative to the map viewport element.

   D17 The marked area is drawn as a LINE layer, not a polygon, so it
       never intercepts mouse clicks meant for map roads.
   ====================================================================== */

export function init() {
    'use strict';

// ████████████████████████  SECTION 1 — CONFIG  ████████████████████████

    /* ================================================================
       SECTION 1 — CONFIG: numbers, switches and shared state

       PURPOSE   The single source of truth for every constant, threshold,
                 endpoint URL, on/off switch, and cross-section state.
       USES      nothing.
       USED BY   every section.
       NOTES     * Lengths are metres unless the name says otherwise.
                 * Top-level const/let declarations are evaluated in order
                   before Section 12 calls init().

       CHANGES TO THIS SECTION
         3.8.0   created by the restructure.
         3.11.0  added fast OSM v0.6 map.json endpoint settings, removed
                 dead Overpass endpoints (z., lz4., kumi.systems), lowered
                 hedge delay to 1000 ms, and moved OSM cache state here.
         3.12.0  added CUSTOM_OVERPASS_HEDGE_MS and ui.apiError for the
                 custom NextGIS / Overpass API endpoint input.
         3.13.0  added WME_DRIVABLE_ROAD_TYPES and roadTypeOverrides for
                 per-highway manual WME road-type mapping after scan.
         3.14.0  added ui.offScreenCount and ui.offScreenMode ('full' default,
                 'clip', or 'skip') for off-screen road handling choices.
         3.14.1  tightened NEAR_ALONG_M to 10 m and added NEAR_ALONG_SERVICE_M
                 (6 m) so parallel parking/service loops are not matched to
                 an adjacent main road.
         3.16.0  consolidated scattered scan thresholds (CENTER_MATCH_MAX_M,
                 ALONG_ANGLE_COS_MIN, INSIDE_COVERED_SHARE) and Section 7h
                 existing-road join limits (END_REACH_M, END_TRIM_M,
                 NODE_KEEP_M, MIN_LEFT_M, MIN_ANGLE_DEG, NO_JOIN_TYPES,
                 EXISTING_END_GAP_M, OLD_POINT_CLEAR_M) into Section 1.
       ================================================================ */

    /* ---------------- identity ---------------- */

    const SCRIPT_NAME = 'WMEgypt Map Build';
    const SCRIPT_ID = 'wme-map-build';         // id given to the WME SDK

    // Read from the @version header so there is only one version number to update.
    const SCRIPT_VERSION =
        (typeof GM_info !== 'undefined' && GM_info?.script?.version) || '0.0.0';

    const SETTINGS_KEY = 'wmb-panel-v3';       // localStorage: panel position, last good server, custom API
    const AREA_LAYER = 'wme-map-build-area';   // name of the map layer that shows the marked area

    /* ---------------- road types (Sections 3, 4, 6, 10) ---------------- */

    // What it does: WME roadType IDs for pedestrian/non-drivable paths.
    // Why it exists: Filters out pedestrian ways during OSM parsing and pre-validation.
    // What problem it solves: New lines start as Street (1) (decision D6) and the WME
    // server rejects converting type 1 to pedestrian types on save with error [745].
    const NOT_DRAWN_ROAD_TYPES = new Set([5, 9, 10, 16]);

    // What it does: Drivable WME road types offered in the post-scan manual mapping dropdown.
    // Why it exists: Lets the editor override inferred WME road types per OSM highway class.
    // What problem it solves: Excludes pedestrian types (5, 9, 10, 16) that trigger save error [745].
    const WME_DRIVABLE_ROAD_TYPES = [
        { id: 1, label: 'Street' },
        { id: 22, label: 'Narrow Street' },
        { id: 2, label: 'Primary Street' },
        { id: 7, label: 'Minor Highway' },
        { id: 6, label: 'Major Highway' },
        { id: 3, label: 'Freeway' },
        { id: 4, label: 'Ramp' },
        { id: 20, label: 'Parking Lot Road' },
        { id: 17, label: 'Private Road' },
        { id: 8, label: 'Off-road / Not maintained' }
    ];

    /* ---------------- scan thresholds (Section 5) ---------------- */

    const ALL_STREETS_ZOOM = 16;             // WME loads every street only from this zoom
    const CLIP_MIN_PIECE_M = 20;             // less than this inside the area = not a road of this area
    const COMPARE_GRID_CELL_DEGREES = 0.005; // spatial grid cell size (~550 m) for fast centre lookup
    const CENTER_MATCH_MAX_M = 40;           // max distance from inside centre to a WME vertex in step 2
    const ALONG_ANGLE_COS_MIN = 0.87;        // cos(30 deg): min direction alignment for "runs along"
    const INSIDE_COVERED_SHARE = 0.5;        // min share (0..1) of inside piece covered to count as present

    // What it does: Lateral corridor thresholds for confirming a step-2 centre match.
    // Why it exists: Ensures a nearby WME vertex only suppresses an OSM road if a WME road
    // actually runs parallel along at least NEAR_ALONG_SHARE of the inside piece.
    // What problem it solves: Prevents short side streets ending at an existing junction from
    // being skipped, and prevents service/parking loops (6 m) from matching an adjacent main road.
    const NEAR_ALONG_M = 10;
    const NEAR_ALONG_SERVICE_M = 6;
    const NEAR_ALONG_SHARE = 0.3;
    const COVERAGE_CELL_DEG = 0.0002;        // spatial grid cell (~19 m) for leg coverage sampling

    /* ---------------- build & geometry thresholds (Section 8) ---------------- */

    const OUTSIDE_COVERED_SHARE = 0.5;       // outside part this much in WME already = cut at area edge
    const NODE_GAP_PROBLEM_M = 0.3;          // segment endpoint farther than this from its node is broken

    /* ---------------- junctions & topology limits (Section 7) ---------------- */

    const MIN_LOOP_M = 15;                   // a loop shorter than this is not cut into three
    const CONTACT_M = 0.1;                   // vertex of one line this close to another line touches it
    const SAME_PLACE_M = 1;                  // contacts this close together are one meeting place
    const JUNCTION_ZONE_M = 2.5;             // contacts this close to a junction belong to that junction

    // What it does: Minimum clearance (m) between an inserted split node and any existing vertex.
    // Why it exists: Prevents splitBetween() from placing a node right beside a bend/junction vertex.
    // What problem it solves: Avoids creating ~1 m stub segments that fail Save with
    // "Segment is too short (might be a point)".
    const SPLIT_CLEAR_M = 5;

    // What it does: Minimum valid segment length (m) checked by geometry audits.
    // Why it exists: Flags sub-2 m segments before Save.
    // What problem it solves: Catches collapsed or ~1.1 m segments refused by the WME server.
    const SHORT_SEGMENT_M = 2;

    // What it does: Radius (m) around an end node within which redundant interior vertices are stripped.
    // Why it exists: Removes helper/residual shape points left right beside new junction nodes.
    // What problem it solves: Prevents distorted turn angles and close-vertex save warnings.
    const NODE_CLEAR_M = 2;
    const MIN_SEPARATE_GAP_M = 6;            // two meeting places closer than this cannot be separated

    const TOPO = {
        CREATED_SNAP_M: 5.0,               // free end of a NEW road -> any road
        EXISTING_DEAD_END_SNAP_M: 3.0,     // free end of an EXISTING road -> a NEW road
        CONNECT_EXISTING_DEAD_ENDS: true,  // only matters when TOUCH_EXISTING_ROADS is on
        NODE_SNAP_M: 2.5,                  // prefer joining a node this close (avoids <2m stubs)
        OVERSHOOT_M: 3.5,                  // how far to push a road end past the target for a T
        CROSS_END_MARGIN_M: 2.5,           // crossings nearer than this to an end = endpoint junction
        MAX_ITERATIONS: 200
    };

    const JOIN = {
        TRIM_M: 2.0                        // end-to-end join: cross the target this far before its end
    };

    // What it does: Safety limits for connectToExistingSafely() (Section 7h) when opt-in is enabled.
    // Why it exists: Constrains how new roads attach to existing WME segments without distorting them.
    // What problem it solves: Avoids creating short slivers near existing nodes (< NODE_KEEP_M),
    // merging parallel duplicates (< MIN_ANGLE_DEG), or touching non-drivable/grade-separated types.
    const END_REACH_M = 10;                  // max extension (m) from a free new road end to an existing road
    const END_TRIM_M = 8;                    // max trim-back (m) when a new road overshoots an existing road
    const NODE_KEEP_M = 3;                   // min clearance (m) from an existing node (SDK cannot merge nodes)
    const MIN_LEFT_M = 5;                    // min remaining length (m) of a trimmed new road
    const MIN_ANGLE_DEG = 25;                // min intersection angle (deg) to treat as a junction
    const NO_JOIN_TYPES = new Set([5, 9, 10, 15, 16, 18, 19]); // existing roadTypes never joined
    const EXISTING_END_GAP_M = 1;            // max gap (m) to snap an existing dead end onto a new road
    const OLD_POINT_CLEAR_M = 1;             // radius (m) to clean residual vertices on split existing roads

    const BATCH = {
        BASE_ROAD_TYPE: 1,                 // temporary type while connecting (decision D6)
        POINT_EPS_M: 0.35,                 // two points this close are the same point
        // Merge-then-split node join is disabled: corrupted node links in testing (decision D5).
        ALLOW_MERGE_JOIN: false,
        // Per-run opt-in switch read from localStorage ('wmb-touch-existing', off by default).
        // When false, existing WME roads are never split, shortened, or retyped (decision D4).
        get TOUCH_EXISTING_ROADS() {
            try {
                return localStorage.getItem('wmb-touch-existing') === '1';
            } catch (error) {
                return false;
            }
        }
    };

    // Internal (non-SDK) WME actions are disabled because they can leave node links
    // half-updated and fail on Save with "Node X is not connected to segment Y" (decision D2).
    const USE_INTERNAL_WME_ACTIONS = false;

    /* ---------------- OpenStreetMap / Overpass (Section 3) ---------------- */

    // Official OSM Editing/Read API v0.6 (cgimap C++ daemon): fast JSON response for small/medium boxes.
    const OSM_MAP_API_URL = 'https://api.openstreetmap.org/api/0.6/map.json';
    const OSM_MAP_API_MAX_AREA_DEG2 = 0.0025; // ~5 km x 5 km at Egypt's latitude
    const OSM_MAP_API_TIMEOUT_MS = 8000;

    // Ordered fastest-first. Every host (plus api.openstreetmap.org and overpass.nextgis.com)
    // requires a matching "// @connect" line in the userscript header.
    const OVERPASS_SERVERS = [
        'https://overpass.private.coffee/api/interpreter',
        'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
        'https://overpass.osm.ch/api/interpreter',
        'https://overpass-api.de/api/interpreter'
    ];

    const OVERPASS_BUILD_TIMEOUT_SECONDS = 25;       // time the server may spend on the query
    const OVERPASS_BUILD_CLIENT_TIMEOUT_MS = 35000;  // time we wait for the whole area
    const OVERPASS_TILE_FALLBACK_TIMEOUT_MS = 25000; // time we wait for one of the four tiles
    const OVERPASS_HEDGE_MS = 1000;                  // no answer after 1 s: ask the next server as well
    const CUSTOM_OVERPASS_HEDGE_MS = 4000;           // give user's custom NextGIS server 4 s before hedging
    const OVERPASS_MAX_PARALLEL = 3;                 // never more than this many servers at once

    const OSM_CACHE_KEY = 'wmb-osm-cache-v1';
    const OSM_CACHE_MAX_AGE_MS = 48 * 60 * 60 * 1000;
    const OSM_CACHE_PAD_DEG = 0.0008;                // about 80 m
    let forceFreshOsm = false;                       // true: the next scan must fetch fresh data
    let osmCacheAgeMin = null;                       // minutes; null when the last scan fetched live

    /* ---------------- texts used in more than one place ---------------- */

    const OFF_SCREEN_MESSAGE =
        'Move the map until the whole marked area is on screen. WME only knows the roads of the visible map, ' +
        'so anything outside it would look missing and be drawn a second time.';

    /* ---------------- shared state ---------------- */

    let sdk = null;                          // the async WME SDK object, set by initSDK() (Section 4)
    let comparisonData = null;               // result of the last scan (Section 5)

    // What this script drew: key -> owner { segmentIds: [...], ... }.
    // During the junction step the key is a temporary "batch-..." id per
    // line; rekeyBatchOwners() (Section 7) then stores one owner per OSM
    // way id ("123", or "123~2" for the second piece of a cut way).
    const createdWmeSegments = new Map();

    let selectedBounds = null;  // box around the marked area { south, north, west, east }
    let selectedRing = null;    // the marked area itself: [[lon, lat], ...], not repeated at the end
    let selectedIsBox = true;   // false when the area is a free shape
    let batchRunning = false;   // true while buildMissingRoads() is working

    // Everything the panel needs to draw itself (Section 10 reads it,
    // Sections 5, 8 and 9 write it and then call render()).
    const ui = {
        sdkError: '',
        selecting: false,
        areaError: '',
        extentCheck: false,     // true once the SDK map extent proved usable
        scanning: false,
        scanToken: 0,           // raised by every scan; an older scan that answers late is ignored
        scanError: '',
        scanZoom: null,
        scanInfo: null,         // { seconds, host } of the last OpenStreetMap answer
        apiError: '',           // validation message for the custom Overpass/NextGIS input
        buildBlock: '',
        offScreenAsked: false,  // true while the off-screen choice box is shown
        offScreenCount: 0,      // number of queued roads extending past the screen edge
        offScreenMode: 'full',  // 'full' (default) | 'clip' | 'skip'
        status: '',
        result: null
    };
    const excludedHighways = new Set();  // OSM highway types the editor unticked
    const roadTypeOverrides = new Map(); // OSM highway -> user-chosen WME roadType id
    const skippedOsmIds = new Set();     // ways the last build refused (already in WME...)
    const drawnOsmIds = new Set();       // ways drawn since the last scan

// ████████████████████████  SECTION 2 — CORE  ████████████████████████

    /* ================================================================
       SECTION 2 — CORE: small helpers and pure geometry

       PURPOSE   Functions that only compute. They know nothing about
                 WME, OpenStreetMap or the panel, so they can be reused
                 anywhere and almost never need to change.
       USES      Section 1 (SCRIPT_NAME, SETTINGS_KEY).
       USED BY   every section.
       NOTES     * A coordinate is [lon, lat] (GeoJSON order) everywhere
                   except distanceMeters() and pointInside(), which take
                   lat, lon as separate arguments.
                 * Geometry is done on a flat approximation: degrees are
                   turned into metres with metersPerDegree(). That is
                   accurate to centimetres over the few hundred metres
                   the script works with.

       CHANGES TO THIS SECTION
         3.8.0   created by the restructure (code unchanged).
         3.16.0  added async safeAsyncCall(fn, fallback = null) alongside
                 safeCall() to await async WME SDK getters and catch
                 asynchronous Promise rejections safely.
       ================================================================ */

    /* ---------------- general helpers ---------------- */

    function log(...args) {
        console.log(`[${SCRIPT_NAME}]`, ...args);
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    // Runs fn and returns its result, or the fallback when it throws.
    // Used around synchronous getters that are not there in every WME version.
    function safeCall(fn, fallback = '?') {
        try {
            return fn();
        } catch (error) {
            return fallback;
        }
    }

    /**
     * What it does:
     *   Awaits an async function or Promise-returning callback and returns its
     *   resolved value, or `fallback` if it throws synchronously or rejects.
     * Why it exists:
     *   Companion to synchronous `safeCall()` for WME SDK `{ mode: 'async' }`
     *   methods (Map, DataModel, Editing, State) that return native Promises.
     * What problem it solves:
     *   Synchronous `safeCall()` returns an unresolved/rejected Promise object
     *   instead of catching async rejections or yielding the resolved value,
     *   which caused NaN/truthy bugs (e.g., `Number(Promise)` -> NaN) and
     *   uncaught Promise rejections across Sections 5, 7, 8, and 9.
     */
    async function safeAsyncCall(fn, fallback = null) {
        try {
            return await fn();
        } catch (error) {
            return fallback;
        }
    }

    // Every text that goes into innerHTML passes through this.
    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function plural(count, word) {
        return `${count} ${word}${count === 1 ? '' : 's'}`;
    }

    // Lower case, single spaces, no punctuation (Latin and Arabic comma).
    function normalizeName(name) {
        return String(name || '')
            .trim()
            .toLowerCase()
            .replace(/\s+/g, ' ')
            .replace(/[،,.;:()[\]{}"'`]/g, '');
    }

    function hostOf(url) {
        return safeCall(() => new URL(url).host, String(url || ''));
    }

    /* ---------------- settings kept between page loads ---------------- */

    function loadSettings() {
        try {
            return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {};
        } catch (error) {
            return {};
        }
    }

    function saveSettings(patch) {
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...loadSettings(), ...patch }));
        } catch (error) { /* storage unavailable */ }
    }

    /* ---------------- distances ---------------- */

    // Great-circle distance. Arguments are lat, lon (not [lon, lat]).
    function distanceMeters(lat1, lon1, lat2, lon2) {
        const R = 6371000;
        const p1 = lat1 * Math.PI / 180;
        const p2 = lat2 * Math.PI / 180;
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a =
            Math.sin(dLat / 2) ** 2 +
            Math.cos(p1) * Math.cos(p2) * Math.sin(dLon / 2) ** 2;
        return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    // Distance from a point to a GeoJSON LineString geometry.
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

        const toXY = point => {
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

    /* ---------------- points, boxes, lengths ---------------- */

    // How many metres one degree is at this latitude.
    function metersPerDegree(lat) {
        const r = Number(lat) * Math.PI / 180;
        return { x: 111320 * Math.max(0.1, Math.cos(r)), y: 110540 };
    }

    // A clean [lon, lat] pair of numbers, or null.
    function asLonLat(point) {
        if (!Array.isArray(point) || point.length < 2) return null;
        const lon = Number(point[0]);
        const lat = Number(point[1]);
        return Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null;
    }

    // Distance between two [lon, lat] points (flat approximation).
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

    // Bounding box of a LineString geometry, in degrees.
    function geometryBounds(geometry) {
        const coordinates = Array.isArray(geometry?.coordinates) ? geometry.coordinates : [];
        if (coordinates.length < 2) return null;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const point of coordinates) {
            if (!Array.isArray(point) || point.length < 2) continue;
            const x = Number(point[0]);
            const y = Number(point[1]);
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            minX = Math.min(minX, x); minY = Math.min(minY, y);
            maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        }
        return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
    }

    function boxesOverlap(a, b, epsilon = 0.000001) {
        return !!a && !!b &&
            a.minX <= b.maxX + epsilon &&
            a.maxX + epsilon >= b.minX &&
            a.minY <= b.maxY + epsilon &&
            a.maxY + epsilon >= b.minY;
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

    // bounds is { south, north, west, east }. Arguments are lat, lon.
    function pointInside(lat, lon, bounds) {
        return (
            lat >= bounds.south &&
            lat <= bounds.north &&
            lon >= bounds.west &&
            lon <= bounds.east
        );
    }

    // "lat, lon" with six decimals, for messages and the run log
    // (the order people paste into a map search).
    function fmtPoint(p) {
        const q = asLonLat(p);
        return q ? `${q[1].toFixed(6)}, ${q[0].toFixed(6)}` : '?';
    }

    /* ---------------- nearest points and crossings ---------------- */

    function closestPointOnLineSegmentMeters(point, a, b) {
        if (!Array.isArray(point) || !Array.isArray(a) || !Array.isArray(b)) return null;
        const lat = ((Number(point[1]) + Number(a[1]) + Number(b[1])) / 3) * Math.PI / 180;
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

    // Nearest point of a line to a point: { coordinates, distance,
    // segIndex (which leg), distToStart, distToEnd }.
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

    // Where leg a->b crosses leg c->d: { coordinates, t, u } (t and u
    // are the shares 0..1 along each leg), or null. Parallel legs give null.
    function findLineIntersectionPoint(a, b, c, d) {
        if (![a, b, c, d].every(p => Array.isArray(p) && p.length >= 2)) return null;
        const lat = ((Number(a[1]) + Number(b[1]) + Number(c[1]) + Number(d[1])) / 4) * Math.PI / 180;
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

    // A real X-crossing that is not near any endpoint of either line.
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

    /* ---------------- positions along a line ---------------- */

    // The point distM metres from the start (or from the end) of a line:
    // { coordinates, segIndex }, or null when the line is shorter.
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

    // How far along the line (metres from its start) the point lies.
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

    /* ---------------- cleaning a line ---------------- */

    // Remove near-duplicate vertices (< 0.2 m) and 180 degree spikes. WME
    // can fail inside addIntersection ("coordinates must contain numbers")
    // when a segment has a zero-length leg.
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

    /* ---------------- cutting a road to a rectangle (the screen) ---------------- */

    // Liang-Barsky: the part of leg a->b that lies inside the bounds,
    // as [t0, t1] along the leg, or null when the leg misses the bounds.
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

    // Splits an OSM way into the pieces that lie inside the bounds. Real
    // OSM nodes keep their ids (junctions with other roads still work);
    // points created on the edge get ids of their own ("clip:...").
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
        pieces.forEach(piece => { piece.clipped = !whole; });
        return pieces;
    }

    /* ---------------- shape maths: the marked area as a closed ring ----------------
       A ring is a list of [lon, lat] corners, not repeated at the end.
       A box is simply a ring with four corners, so one code path serves
       both.                                                              */

    function pointInRing(lon, lat, ring) {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][0], yi = ring[i][1];
            const xj = ring[j][0], yj = ring[j][1];
            if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) {
                inside = !inside;
            }
        }
        return inside;
    }

    // Where leg a->b meets leg c->d, as a share 0..1 along a->b, or null.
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

    // The stretches of leg a->b that lie inside the ring, as [from, to]
    // shares along the leg. Works for shapes with dents as well.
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

    // Splits an OSM way into the pieces that lie inside the ring. Real OSM
    // nodes keep their ids (junctions with other roads still work); points
    // created on the edge of the shape get ids of their own.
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
        pieces.forEach(piece => { piece.clipped = !whole; });
        return pieces;
    }

    // True when two sides of the shape cross (a figure-eight). Points are
    // screen positions { x, y }.
    function shapeCrossesItself(points) {
        const n = points.length;
        const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

        for (let i = 0; i < n; i++) {
            const a = points[i];
            const b = points[(i + 1) % n];
            for (let j = i + 1; j < n; j++) {
                if ((j + 1) % n === i || (i + 1) % n === j) continue; // neighbours share a corner
                const c = points[j];
                const d = points[(j + 1) % n];
                if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
            }
        }
        return false;
    }

// ████████████████████████  SECTION 3 — OSM  ████████████████████████

    /* ================================================================
       SECTION 3 — OSM: reading roads from OpenStreetMap

       PURPOSE   Fetch every road ("highway" way) in a box from OSM
                 as fast as possible, and turn the answer into plain
                 road objects. Also the readers for OSM tags.
       USES      Section 1 (OSM_MAP_API_*, OVERPASS_*, CUSTOM_OVERPASS_HEDGE_MS,
                 OSM_CACHE_*), Section 2 (helpers, loadSettings/saveSettings),
                 Section 10 (updateStatus, to show which server is asked).
       USED BY   Section 5 (queryOverpassRoads, preferredOverpassServer),
                 Section 6 and 7 (tag readers), Section 10 (custom URL helpers).
       NOTES     * Requests go through GM_xmlhttpRequest because the
                   page itself may not call other sites. Every server
                   host needs a "// @connect" line in the header.
- When a custom NextGIS / Overpass endpoint is configured,
                   it is queried first with a longer hedge window before
                   falling back to public mirrors.
- For small/medium areas (<= OSM_MAP_API_MAX_AREA_DEG2) without
                   a custom endpoint, the official OSM v0.6 /api/0.6/map.json
                   (cgimap) is raced in parallel against hedged Overpass
                   mirrors; whichever responds first wins and aborts the rest.
- A road object: { id, osmId, name, highway, tags,
                   nodeIds: [string], coords: [[lon, lat]], lat, lon }.
- Arabic names are preferred (name:ar) because the
                   script is used for Egypt.

       CHANGES TO THIS SECTION
         3.8.0   created by the restructure.
         3.11.0  raced OSM v0.6 /api/0.6/map.json (cgimap) with hedged
                 Overpass mirrors, filtered non-drivable highway types
                 server-side in Overpass QL, switched to "out geom qt;",
                 and supported node-table resolution in parseOsmRoads().
         3.12.0  added normalizeCustomOverpassUrl() and getCustomOverpassUrl(),
                 and prioritized user's custom NextGIS / Overpass endpoint.
         3.15.0  stopped excluding highway=construction in Overpass QL and
                 parseOsmRoads() so construction roads can be mapped and drawn.
       ================================================================ */

    let preferredOverpassServer = null; // the last server that answered; asked first next time

    // Called once from init(): start with the server that worked last time,
    // ignoring deprecated servers removed in 3.11.0.
    function restorePreferredOverpassServer() {
        const saved = loadSettings().overpass;
        if (OVERPASS_SERVERS.includes(saved)) preferredOverpassServer = saved;
    }

    // Accepts a full NextGIS / custom Overpass URL (e.g.
    // https://overpass.nextgis.com/KEY/api/interpreter or .../KEY/) or a bare
    // NextGIS API key, and returns a normalized https/http interpreter URL,
    // '' when empty, or null when invalid.
    function normalizeCustomOverpassUrl(raw) {
        const text = String(raw ?? '').trim();
        if (!text) return '';

        if (!text.includes('://')) {
            if (/\s|\//.test(text)) return null;
            return `https://overpass.nextgis.com/${encodeURIComponent(text)}/api/interpreter`;
        }

        let parsed = null;
        try {
            parsed = new URL(text);
        } catch (error) {
            return null;
        }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;

        if (parsed.hostname === 'overpass.nextgis.com') {
            const parts = parsed.pathname.split('/').filter(Boolean);
            if (!parts.length) return null;
            if (parts.length === 1) {
                return `https://overpass.nextgis.com/${parts[0]}/api/interpreter`;
            }
        }

        return parsed.toString();
    }

    function getCustomOverpassUrl() {
        return normalizeCustomOverpassUrl(loadSettings().customOverpass) || '';
    }

    // Fast path for zoom-16+ editing areas: OSM's C++ cgimap daemon returns
    // full node+way JSON in ~150-400 ms with zero Overpass query-planner lag.
    function queryOsmMapApi(bounds, signal) {
        const areaDeg2 = (Number(bounds.north) - Number(bounds.south)) * (Number(bounds.east) - Number(bounds.west));
        if (!(areaDeg2 > 0 && areaDeg2 <= OSM_MAP_API_MAX_AREA_DEG2)) {
            return Promise.reject(new Error('Area exceeds fast OSM v0.6 map.json threshold.'));
        }

        const bbox = `${bounds.west.toFixed(6)},${bounds.south.toFixed(6)},${bounds.east.toFixed(6)},${bounds.north.toFixed(6)}`;
        const url = `${OSM_MAP_API_URL}?bbox=${bbox}`;

        return new Promise((resolve, reject) => {
            if (signal?.aborted) {
                reject(new Error('Aborted'));
                return;
            }

            const request = GM_xmlhttpRequest({
                method: 'GET',
                url,
                headers: {
                    'Accept': 'application/json',
                    'User-Agent': `WME-Map-Build/${SCRIPT_VERSION} (OpenStreetMap editor helper)`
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
                        reject(new Error('Invalid JSON from OSM v0.6 API.'));
                        return;
                    }
                    if (!Array.isArray(json?.elements)) {
                        reject(new Error('OSM v0.6 API returned no elements.'));
                        return;
                    }
                    resolve({ data: json, server: OSM_MAP_API_URL });
                },
                onerror() {
                    if (!signal?.aborted) reject(new Error('Network error contacting OSM v0.6 API.'));
                },
                ontimeout() {
                    if (!signal?.aborted) reject(new Error('OSM v0.6 API timed out.'));
                }
            });

            if (signal?.onAbort) {
                signal.onAbort.push(() => safeCall(() => request.abort(), null));
            }
        });
    }

    // Sends the Overpass query and resolves with { data, server }.
    // Does not wait for one server to time out before trying the next:
    // ask the first server (custom NextGIS endpoint if set); if it has not
    // answered after the hedge delay, ask the next one as well (at most
    // OVERPASS_MAX_PARALLEL at once). The first good answer wins, the other
    // requests are cancelled, and the winner goes first next time.
    function queryOverpassWithFallback(query, label, timeoutMs, signal) {
        const customUrl = getCustomOverpassUrl();
        const preferred = OVERPASS_SERVERS.includes(preferredOverpassServer) ? preferredOverpassServer : null;
        const servers = [...new Set([customUrl, preferred, ...OVERPASS_SERVERS].filter(Boolean))];

        return new Promise((resolve, reject) => {
            if (signal?.aborted) {
                reject(new Error('Aborted'));
                return;
            }

            const live = new Map(); // server -> running request
            let next = 0;
            let settled = false;
            let lastError = null;
            let timer = null;

            const abortAll = keepServer => {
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
                    `${escapeHtml(label)}<small>${escapeHtml([...new Set(hosts)].join(', '))}</small>`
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
                        `${label} failed on all Overpass servers. ` + (lastError?.message || 'No Overpass response.')
                    ));
                } else {
                    showStatus();
                }
            };

            const launch = () => {
                if (settled || signal?.aborted || next >= servers.length) return;
                const server = servers[next++];

                const request = GM_xmlhttpRequest({
                    method: 'POST',
                    url: server,
                    data: 'data=' + encodeURIComponent(query),
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
                        'Accept': 'application/json,text/plain,*/*',
                        'User-Agent': `WME-Map-Build/${SCRIPT_VERSION} (OpenStreetMap/Overpass client)`,
                        'Referer': 'https://www.waze.com/editor/'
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
                            fail(server, new Error('Invalid JSON returned by Overpass.'));
                            return;
                        }
                        if (!Array.isArray(json?.elements)) {
                            fail(server, new Error('Overpass answered without any data.'));
                            return;
                        }
                        // a server that ran out of time or memory answers 200 with a remark
                        if (/error|timed out|out of memory/i.test(String(json.remark || ''))) {
                            fail(server, new Error(`Overpass: ${json.remark}`));
                            return;
                        }
                        finish(server, json);
                    },
                    onerror() {
                        fail(server, new Error('Network error while contacting Overpass.'));
                    },
                    ontimeout() {
                        fail(server, new Error('Overpass request timed out.'));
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

    // 3.11.0 / 3.15.0: Filter out pedestrian/non-drivable highway classes directly in
    // Overpass QL (matching NOT_DRAWN_ROAD_TYPES, while allowing highway=construction)
    // and sort with "qt" (quadtile index order) to cut server CPU time and payload size.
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
                const cached = JSON.parse(sessionStorage.getItem(OSM_CACHE_KEY) || 'null');
                const b = cached?.bounds;
                const age = Date.now() - Number(cached?.at);
                if (b && Array.isArray(cached.roads) && age >= 0 && age < OSM_CACHE_MAX_AGE_MS &&
                    b.south <= bounds.south && b.north >= bounds.north &&
                    b.west <= bounds.west && b.east >= bounds.east) {
                    osmCacheAgeMin = Math.round(age / 60000);
                    log(`OSM roads taken from the cache: ${cached.roads.length} ways, ${osmCacheAgeMin} min old`);
                    return cached.roads;
                }
            } catch (error) {
                log('OSM cache could not be read:', error);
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
            log('OSM cache could not be stored:', error); // storage full: the scan still works
        }
        return roads;
    }

    // Race the official OSM v0.6 map.json API (when no custom Overpass server
    // is configured and area fits) against the hedged Overpass servers.
    // Whichever answers first wins and aborts the slower requests; if the
    // full-box query fails, fall back to 4 tiles.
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
                    'Reading OpenStreetMap roads...',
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
            const fullAreaError = Array.isArray(aggError?.errors)
                ? aggError.errors[aggError.errors.length - 1]
                : aggError;
            // Area too large or all servers failed: retry as four smaller tiles.
            log('Full-area OSM road query failed; switching to 4 tiles:', fullAreaError);

            const tiles = splitBoundsIntoTiles(bounds);
            const roadMap = new Map();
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
                'Unable to load OSM roads. Full-area query failed and the 4-tile fallback also failed. ' +
                (lastTileError?.message || '')
            );
        }
    }

    // Overpass JSON ("out geom") OR OSM v0.6 map.json (separate node + way
    // elements) -> road objects (see NOTES in the section header).
    function parseOsmRoads(data) {
        const elements = Array.isArray(data?.elements) ? data.elements : [];
        const roads = [];

        // OSM v0.6 /api/0.6/map.json returns nodes separately from ways.
        const nodeCoords = new Map();
        for (const element of elements) {
            if (element?.type !== 'node' || element.id == null) continue;
            const lon = Number(element.lon);
            const lat = Number(element.lat);
            if (Number.isFinite(lon) && Number.isFinite(lat)) {
                nodeCoords.set(String(element.id), [lon, lat]);
            }
        }

        for (const element of elements) {
            const tags = element?.tags || {};
            if (element?.type !== 'way' || !tags.highway) continue;
            const hw = String(tags.highway).trim().toLowerCase();
            if (hw === 'proposed') continue;
            // 3.8.5: pedestrian paths are left out (see NOT_DRAWN_ROAD_TYPES, Section 1)
            if (NOT_DRAWN_ROAD_TYPES.has(inferWmeRoadType(tags.highway, tags))) continue;
            if (!Array.isArray(element.nodes) || element.nodes.length < 2) continue;

            const nodeIds = element.nodes.map(String);
            let coords = null;

            if (Array.isArray(element.geometry) && element.geometry.length === nodeIds.length) {
                coords = element.geometry.map(point => [Number(point?.lon), Number(point?.lat)]);
            } else if (nodeCoords.size > 0) {
                coords = nodeIds.map(nid => nodeCoords.get(nid) || null);
            }

            if (!coords || coords.length < 2) continue;
            if (!coords.every(c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))) continue;

            roads.push({
                id: `osm-way-${element.id}`,
                osmId: element.id,
                name: getOsmStreetName(tags),
                streetName: getOsmStreetName(tags),
                cityName: getOsmCityName(tags),
                countryName: getOsmCountryName(tags),
                stateName: getOsmStateName(tags),
                highway: tags.highway || '',
                ref: tags.ref || '',
                lat: null, // set by placeRoadsInArea: centre of the part inside the area
                lon: null,
                nodeIds,
                coords,
                tags
            });
        }

        return roads;
    }

    /* ---------------- reading OSM tags ---------------- */

    function firstNonEmpty(candidates) {
        for (const value of candidates) {
            const text = String(value ?? '').trim();
            if (text) return text;
        }
        return '';
    }

    // Arabic name first, then the default name, English, then the road number.
    function getOsmStreetName(tags) {
        const s = tags || {};
        return firstNonEmpty([s['name:ar'], s.name, s['name:en'], s.ref]);
    }

    function getOsmCityName(tags) {
        const s = tags || {};
        return firstNonEmpty([
            s['addr:city:ar'], s['addr:town:ar'], s['addr:municipality:ar'],
            s['addr:city'], s['addr:town'], s['addr:municipality'],
            s['is_in:city:ar'], s['is_in:town:ar'], s['is_in:city'], s['is_in:town'],
            s.city, s.town, s.municipality
        ]);
    }

    function getOsmCountryName(tags) {
        const s = tags || {};
        return firstNonEmpty([s['addr:country'], s['is_in:country'], s.country]);
    }

    function getOsmStateName(tags) {
        const s = tags || {};
        return firstNonEmpty([s['addr:state'], s['is_in:state'], s.state]);
    }

// ████████████████████████  SECTION 4 — WME  ████████████████████████

    /* ================================================================
       SECTION 4 — WME: talking to the editor

       PURPOSE   Everything that reads from or writes to the WME SDK in
                 modern async mode ({ mode: 'async' }), plus the
                 bookkeeping of what this script drew:
                   - starting the SDK safely and awaiting 'wme-ready'
                   - the map view (viewport rect, pixel <-> lon/lat,
                     visible extent)
                   - reading live segments and nodes (filtering split/deleted
                     ghosts)
                   - pre-validated segment mutations via wmeSegments()
                     so invalid actions never enter W.model.actionManager
                   - "created" bookkeeping: which segment ids belong to
                     which drawn road
       USES      Section 1 (SCRIPT_ID, SCRIPT_NAME, NOT_DRAWN_ROAD_TYPES,
                 SHORT_SEGMENT_M, sdk, createdWmeSegments, comparisonData,
                 ui, selectedBounds), Section 2 (log, sleep, safeCall,
                 safeAsyncCall, asLonLat, distanceM, lineLengthM,
                 cleanLineCoords).
       USED BY   Sections 5 to 12.
       NOTES     * All SDK DataModel, Map, and Editing methods return native
                   Promises in async mode and must be awaited by callers.
                 * WME gives a segment new ids whenever it is split. The
                   only reliable way to know what a road is made of now
                   is the owner's segmentIds list, so every split goes
                   through replaceCreatedSegmentId().
                 * New (unsaved) objects have negative ids; saved ones
                   have positive ids.

       CHANGES TO THIS SECTION
         3.8.0   created by the restructure.
         3.16.0  migrated SDK initialization and all DataModel/Map helpers
                 to { mode: 'async' }, awaited 'wme-ready', added upfront
                 pre-validation gates in wmeSegments() to block invalid
                 actions before W.model.actionManager, used the direct
                 [id1, id2] return value of splitSegment(), and routed
                 async SDK getters through safeAsyncCall().
       ================================================================ */

    /* ---------------- starting the SDK ---------------- */

    /**
     * What it does:
     *   Waits for DOM readiness, resolves the host window (unsafeWindow or window),
     *   polls for SDK_INITIALIZED, initializes getWmeSdk with { mode: 'async' },
     *   and waits until WME dispatches 'wme-ready' (or confirms initial map data
     *   is already loaded).
     * Why it exists:
     *   Single async entry point for obtaining a fully ready WME SDK instance.
     * What problem it solves:
     *   Avoids legacy sync-mode deprecation warnings, prevents ReferenceError when
     *   @grant is none, prevents "Cannot read properties of undefined (reading 'then')"
     *   before DOMContentLoaded, and prevents scanning an empty map before
     *   'wme-logged-in' and 'wme-map-initial-data-loaded' have completed.
     */
    async function initSDK() {
        if (document.readyState === 'loading') {
            await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
        }

        // What it does: resolves WME from the userscript host window and remembers userscript readiness.
        // Why it exists: unsafeWindow and window expose readiness and SDK APIs in different startup scopes.
        // What problem it solves: avoids relying on a missing window.W value and supports both injection environments.
        const w = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
        const W = w?.W || (typeof window !== 'undefined' ? window.W : undefined);
        const userscriptReady = W?.userscripts?.state?.isReady === true;

        // What it does: waits for both the userscript bootstrap API and SDK initialization.
        // Why it exists: WME can expose SDK_INITIALIZED late or inject this userscript after it has settled.
        // What problem it solves: a hard SDK_INITIALIZED check otherwise leaves the panel permanently uninitialized.
        for (let i = 0; i < 120; i++) {
            const currentlyReady = (w?.W || W)?.userscripts?.state?.isReady === true;
            const sdkInitialized = !!w.SDK_INITIALIZED;
            if (typeof w.getWmeSdk === 'function' && (currentlyReady || userscriptReady || sdkInitialized)) break;
            await sleep(500);
        }
        if (typeof w.getWmeSdk !== 'function') throw new Error('getWmeSdk() was not found.');
        if (w.SDK_INITIALIZED) await w.SDK_INITIALIZED;

        if (typeof w.getWmeSdk !== 'function') throw new Error('getWmeSdk() was not found.');

        sdk = w.getWmeSdk({
            scriptId: SCRIPT_ID,
            scriptName: SCRIPT_NAME,
            mode: 'async'
        });

        // What it does: skips waiting for wme-ready when userscript readiness is already true.
        // Why it exists: document-idle injection can occur after wme-ready has already fired.
        // What problem it solves: prevents initialization from waiting forever for a one-shot event that is lost.
        const wmeNowReady = (w?.W || W)?.userscripts?.state?.isReady === true;
        if (!wmeNowReady && typeof sdk.Events?.once === 'function') {
            await Promise.race([
                sdk.Events.once({ eventName: 'wme-ready' }),
                (async () => {
                    for (let i = 0; i < 40; i++) {
                        await sleep(250);
                        const ready = await safeAsyncCall(async () => {
                            const initialized = typeof sdk.State?.isInitialized === 'function'
                                ? await sdk.State.isInitialized()
                                : true;
                            const extent = await sdk.Map.getMapExtent();
                            return !!initialized && Array.isArray(extent) && extent.length >= 4;
                        }, false);
                        if (ready) return;
                    }
                })()
            ]);
        }

        const sdkVer = await safeAsyncCall(async () => sdk.getSDKVersion(), 'unknown');
        log('WME SDK (async):', sdkVer);
        return sdk;
    }

    /* ---------------- the map view ---------------- */

    /**
     * What it does:
     *   Retrieves the DOM element of the WME map viewport asynchronously.
     * Why it exists:
     *   Isolates viewport element lookup for overlay positioning in Section 9.
     * What problem it solves:
     *   Handles async sdk.Map.getMapViewportElement() and catches MissingElementError
     *   gracefully when the map pane is not yet mounted.
     */
    async function mapViewportElement() {
        try {
            return typeof sdk?.Map?.getMapViewportElement === 'function'
                ? await sdk.Map.getMapViewportElement()
                : null;
        } catch (error) {
            return null;
        }
    }

    /**
     * What it does:
     *   Returns the screen bounding box { left, top, width, height } of the map.
     * Why it exists:
     *   Used to position the selection overlay and clip the area outline.
     * What problem it solves:
     *   Provides a safe fallback to full window dimensions if the viewport element
     *   is temporarily unavailable.
     */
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

    /**
     * What it does:
     *   Converts window/screen pixel coordinates (event.clientX, event.clientY)
     *   into WGS84 { lat, lon } via async sdk.Map.getLonLatFromPixel.
     * Why it exists:
     *   Translates mouse selection corners on the screen overlay into map coordinates.
     * What problem it solves:
     *   Uses getLonLatFromPixel (screen-relative) rather than getLonLatFromMapPixel
     *   (map-container-relative) so sidebar/topbar offsets do not shift coordinates (D16).
     */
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
            log('clientToLonLat error:', error);
            return null;
        }
    }

    /**
     * What it does:
     *   Converts map-container-relative pixel coordinates { x, y } into WGS84 { lat, lon }.
     * Why it exists:
     *   Provides an explicit map-component conversion helper alongside screen conversion.
     * What problem it solves:
     *   Prevents mixing screen pixels with map-viewport pixels when handling map events.
     */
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

    /**
     * What it does:
     *   Converts WGS84 { lon, lat } into map-container-relative pixel coordinates { x, y }.
     * Why it exists:
     *   Supports SVG outline rendering inside #wmb-area-layer without manual screen offset math.
     * What problem it solves:
     *   Avoids sidebar/topbar drift when positioning map-aligned overlays.
     */
    async function lonLatToMapPixel(lon, lat) {
        if (!sdk) return null;
        try {
            const pixel = await sdk.Map.getMapPixelFromLonLat({ lonLat: { lon: Number(lon), lat: Number(lat) } });
            return pixel && Number.isFinite(pixel.x) && Number.isFinite(pixel.y)
                ? { x: Number(pixel.x), y: Number(pixel.y) }
                : null;
        } catch (error) {
            return null;
        }
    }

    /**
     * What it does:
     *   Fetches the currently visible map bounding box { west, south, east, north }.
     * Why it exists:
     *   Ensures the marked selection and drawn roads stay within WME's loaded viewport.
     * What problem it solves:
     *   Awaits async sdk.Map.getMapExtent() via safeAsyncCall() and rejects malformed
     *   or out-of-range bounds.
     */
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
        const pad = 0.00002;
        return extent.west <= b.west + pad &&
            extent.east >= b.east - pad &&
            extent.south <= b.south + pad &&
            extent.north >= b.north - pad;
    }

    /**
     * What it does:
     *   Checks whether selectedBounds fits completely inside the current visible map extent.
     * Why it exists:
     *   Prevents scanning or drawing roads outside the loaded WME area (decision D10).
     * What problem it solves:
     *   Avoids duplicate road creation where WME has not loaded existing segments yet.
     */
    async function areaIsOnScreen() {
        if (!ui.extentCheck || !selectedBounds) return true;
        const extent = await mapExtent();
        return !extent || extentContains(extent, selectedBounds);
    }

    /* ---------------- reading segments and nodes ---------------- */

    /**
     * What it does:
     *   Validates that a segment's fromNode and toNode are loaded and list this
     *   segment in their connectedSegmentIds, and snaps both endpoints onto the
     *   exact node coordinates when within 0.5 m.
     * Why it exists:
     *   Pre-validation gate executed before any updateSegment({ geometry }) call.
     * What problem it solves:
     *   1) Prevents server save error [705] ("segment is connected to node, but has
     *      a different coordinate at edge") caused by the SDK rounding unsaved
     *      segment coordinates to 6 decimals while nodes keep full precision.
     *   2) Prevents WME from detaching an endpoint onto a duplicate node when
     *      updateSegment({ geometry }) runs on a segment whose node link is stale.
     */
    async function validateNodeConnectionsForSegment(realSegments, segmentId, coords) {
        const seg = await safeAsyncCall(async () => realSegments.getById({ segmentId: Number(segmentId) }), null);
        if (!seg) {
            return { ok: false, reason: `Segment ${segmentId} not found in WME data model.` };
        }
        if (!Array.isArray(coords) || coords.length < 2 || coords.some(p => !p)) {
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

    /**
     * What it does:
     *   Returns a guarded Proxy around sdk.DataModel.Segments that validates geometry,
     *   minimum length, road type, and node connections BEFORE dispatching actions
     *   to W.model.actionManager.
     * Why it exists:
     *   WME replays every recorded action in W.model.actionManager sequentially on Save;
     *   creating a broken object and deleting it later still fails the save.
     * What problem it solves:
     *   Blocks invalid addSegment, updateSegment, splitSegment, and addIntersection
     *   calls up front so broken steps (error 705, error 745, sub-meter segments,
     *   or mismatched intersection roadTypes) never enter the save stack.
     */
    function wmeSegments() {
        const real = sdk?.DataModel?.Segments || null;
        if (!real) return null;
        if (wmeSegments.cache?.real === real) return wmeSegments.cache.proxy;

        const proxy = new Proxy({}, {
            get(unused, prop) {
                if (prop === 'addSegment') {
                    return async args => {
                        const cleaned = cleanLineCoords(args?.geometry?.coordinates || []);
                        if (cleaned.length < 2) {
                            throw new Error('Pre-validation blocked addSegment: fewer than 2 valid coordinates.');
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
                            geometry: { type: 'LineString', coordinates: cleaned }
                        });
                    };
                }

                if (prop === 'updateSegment') {
                    return async args => {
                        if (args?.roadType != null && NOT_DRAWN_ROAD_TYPES.has(Number(args.roadType))) {
                            throw new Error(
                                `Pre-validation blocked updateSegment(${args.segmentId}): pedestrian roadType ${args.roadType} causes save error [745].`
                            );
                        }
                        if (args?.geometry) {
                            const rawCoords = Array.isArray(args.geometry.coordinates)
                                ? args.geometry.coordinates.map(asLonLat)
                                : [];
                            if (rawCoords.length < 2 || rawCoords.some(p => !p)) {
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
                                geometry: { type: 'LineString', coordinates: check.coords }
                            });
                        }
                        return await real.updateSegment(args);
                    };
                }

                if (prop === 'splitSegment') {
                    return async args => {
                        const segId = Number(args?.segmentId);
                        const seg = await liveSegment(segId);
                        if (!seg) {
                            throw new Error(`Pre-validation blocked splitSegment(${segId}): segment does not exist.`);
                        }
                        if (!(await segmentNodesLoaded(seg))) {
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

                if (prop === 'addIntersection') {
                    return async args => {
                        const ids = Array.isArray(args?.segmentIds) ? args.segmentIds.map(Number) : [];
                        if (ids.length !== 2 || ids[0] === ids[1]) {
                            throw new Error('Pre-validation blocked addIntersection: requires two distinct segmentIds.');
                        }
                        const segA = await liveSegment(ids[0]);
                        const segB = await liveSegment(ids[1]);
                        if (!segA || !segB) {
                            throw new Error(`Pre-validation blocked addIntersection(${ids.join(', ')}): missing segment.`);
                        }
                        if (!(await segmentNodesLoaded(segA)) || !(await segmentNodesLoaded(segB))) {
                            throw new Error(`Pre-validation blocked addIntersection(${ids.join(', ')}): unloaded end nodes.`);
                        }
                        if (Number(segA.roadType) !== Number(segB.roadType)) {
                            throw new Error(
                                `Pre-validation blocked addIntersection(${ids.join(', ')}): mismatched roadTypes (${segA.roadType} vs ${segB.roadType}).`
                            );
                        }
                        return await real.addIntersection(args);
                    };
                }

                const value = real[prop];
                return typeof value === 'function' ? value.bind(real) : value;
            }
        });
        wmeSegments.cache = { real, proxy };
        return proxy;
    }

    /**
     * What it does:
     *   Fetches a segment by ID asynchronously and returns null if it does not exist
     *   or is a saved segment that was already split/deleted in this session.
     * Why it exists:
     *   Provides a single trustworthy check for whether a segment is still live.
     * What problem it solves:
     *   Avoids operating on stale pre-split saved segments whose fromNodeId and
     *   toNodeId have been cleared to null by WME prior to Save.
     */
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

    /**
     * What it does:
     *   Fetches all live segments from the WME data model asynchronously, filtering
     *   out saved segments that were split or deleted during the current session.
     * Why it exists:
     *   Supplies scan and junction builders with only active map segments.
     * What problem it solves:
     *   Prevents joining new roads to pre-split leftover segments (id > 0 with null
     *   fromNodeId and toNodeId), which previously failed with "one of its ends is
     *   outside the loaded map".
     */
    async function allSegments() {
        try {
            const list = (await wmeSegments()?.getAll?.()) || [];
            return list.filter(s => !(Number(s?.id) > 0 && s.fromNodeId == null && s.toNodeId == null));
        } catch (error) {
            return [];
        }
    }

    /**
     * What it does:
     *   Returns the current [lon, lat] coordinate array of a live segment.
     * Why it exists:
     *   Convenient async geometry accessor used throughout Section 7 and Section 8.
     * What problem it solves:
     *   Eliminates repeated null-checking and coordinate normalization boilerplate.
     */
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
        return Array.isArray(node.connectedSegmentIds)
            ? node.connectedSegmentIds.map(Number).filter(Number.isFinite)
            : [];
    }

    function segmentEndNodeId(segment, atStart) {
        const value = atStart ? segment?.fromNodeId : segment?.toNodeId;
        return value == null || !Number.isFinite(Number(value)) ? null : Number(value);
    }

    /**
     * What it does:
     *   Verifies asynchronously that both endpoint nodes of a segment exist in the
     *   loaded WME data model.
     * Why it exists:
     *   Guards split and intersection operations near the edge of the loaded map.
     * What problem it solves:
     *   Prevents "node null does not exist" errors when editing segments extending
     *   beyond the loaded tile boundary.
     */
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

    /* ---------------- bookkeeping: what this script drew ---------------- */

    // WME replaced segment oldId by newIds (a split): update the owner.
    function replaceCreatedSegmentId(owner, oldId, newIds) {
        if (!owner) return;
        const current = Array.isArray(owner.segmentIds)
            ? owner.segmentIds.map(Number).filter(Number.isFinite)
            : [];
        const replacement = (newIds || []).map(Number).filter(Number.isFinite);
        owner.segmentIds = [...new Set(current.flatMap(id => id === Number(oldId) ? replacement : [id]))];
        owner.segmentId = owner.segmentIds[0] || null;
    }

    function removeCreatedSegmentId(owner, segmentId) {
        if (!owner) return;
        owner.segmentIds = (owner.segmentIds || [])
            .map(Number)
            .filter(id => Number.isFinite(id) && id !== Number(segmentId));
        owner.segmentId = owner.segmentIds[0] || null;
    }

    function getCreatedEntries() {
        return Array.from(createdWmeSegments.entries())
            .map(([key, value]) => ({ key, value }))
            .filter(entry => Array.isArray(entry.value?.segmentIds) && entry.value.segmentIds.length);
    }

    // Ids of every segment this script drew. "Is this one of ours?" is
    // asked before anything is changed, so existing roads stay untouched.
    function getCreatedSegmentIdSet() {
        const result = new Set();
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

    // Forget ids of segments that are gone (undone or deleted by hand).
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
        const osmId = String(key).split('~')[0];
        const items = comparisonData?.roads?.missing || [];
        const item = items.find(x => String(x?.osm?.osmId) === osmId);
        return item?.osm?.tags || {};
    }

    // Bridge, tunnel or another level: never make a junction in the
    // middle of such a segment.
    function isGradeSeparated(segment) {
        if (segmentElevation(segment) !== 0) return true;
        const owner = findCreatedOwner(segment?.id);
        if (!owner) return false;
        const tags = getOsmTagsForCreatedKey(owner.key);
        const truthy = value => {
            const s = String(value || '').trim().toLowerCase();
            return !!s && s !== 'no' && s !== '0' && s !== 'false';
        };
        if (truthy(tags.bridge) || truthy(tags.tunnel)) return true;
        const layer = Number(tags.layer);
        return Number.isFinite(layer) && layer !== 0;
    }

    /* ---------------- two edits that keep the bookkeeping right ---------------- */

    /**
     * What it does:
     *   Removes near-duplicate vertices (< 0.2 m) and 180-degree spikes on a
     *   newly drawn segment and updates it through wmeSegments().updateSegment().
     * Why it exists:
     *   Keeps script-created segment geometries clean while respecting node links.
     * What problem it solves:
     *   Prevents zero-length legs from causing addIntersection errors while the
     *   wmeSegments() pre-validation gate guarantees endpoints stay on their nodes.
     */
    async function sanitizeSegmentGeometry(segmentId) {
        const id = Number(segmentId);
        if (!getCreatedSegmentIdSet().has(id)) return false; // never touch existing roads
        const seg = await liveSegment(id);
        const c = seg?.geometry?.coordinates;
        if (!c || c.length < 3) return false;

        const cleaned = cleanLineCoords(c);
        if (cleaned.length < 2 || cleaned.length === c.length) return false;

        try {
            await wmeSegments().updateSegment({
                segmentId: id,
                geometry: { type: 'LineString', coordinates: cleaned }
            });
            log('Cleaned segment geometry:', id, `${c.length} -> ${cleaned.length} points`);
            return true;
        } catch (error) {
            log('Segment geometry clean failed:', id, error);
            return false;
        }
    }

    /**
     * What it does:
     *   Splits a segment drawn by this script at `point`, captures the [id1, id2]
     *   pair returned directly by sdk.DataModel.Segments.splitSegment, and updates
     *   createdWmeSegments ownership.
     * Why it exists:
     *   Tracks segment ID replacements across every split during junction building.
     * What problem it solves:
     *   Replaces expensive full-map allSegments() diffing with the official SDK
     *   [number, number] return value while pre-validating splitPoint distance.
     */
    async function splitCreatedSegment(segmentId, point) {
        const segments = wmeSegments();
        const id = Number(segmentId);
        if (typeof segments?.splitSegment !== 'function' || !(await liveSegment(id))) return null;

        const owner = findCreatedOwner(id);

        try {
            const splitResult = await segments.splitSegment({
                segmentId: id,
                splitPoint: { type: 'Point', coordinates: point }
            });
            const pieces = Array.isArray(splitResult)
                ? splitResult.map(Number).filter(Number.isFinite)
                : [];
            if (pieces.length < 2) return null;

            if (owner) replaceCreatedSegmentId(owner.value, id, pieces);
            return pieces;
        } catch (error) {
            log('splitSegment refused:', id, error);
            return null;
        }
    }

// ████████████████████████  SECTION 5 — SCAN  ████████████████████████

    /* ================================================================
       SECTION 5 — SCAN: which OSM roads are missing from WME

       PURPOSE   Compare the OSM roads of the marked area with the WME
                 roads, and keep the list of missing ones.
       USES      Sections 1 to 4, Section 10 (updateStatus, render).
       USED BY   Section 8 (the same rules are applied again just
                 before drawing), Section 9 (starts a scan when the
                 area is marked), Section 10 (shows the counts).
       THE RULES, IN ORDER (decision D12)
         1. The road must belong to the area: all of it inside, or at
            least CLIP_MIN_PIECE_M of it inside (measureRoadInArea).
            Otherwise it is counted as "outside or only touching".
         2. Closed OSM ways (roundabouts, rings) are set aside for the
            WME roundabout tool.
         3. "Already in WME" test A (compareRoads): a WME road has a
            shape point within CENTER_MATCH_MAX_M (40 m) of the centre
            of the inside part.
         4. "Already in WME" test B (insideCoverage): at least
            INSIDE_COVERED_SHARE (50%) of the inside part runs along
            existing WME roads, within 6 m and about 30 degrees
            (ALONG_ANGLE_COS_MIN = 0.87, wayCoverageByExisting).
         5. Whatever is left is missing.
       RESULT    comparisonData = {
                   roads: { missing: [{ osm, nearestWME, distance }],
                            matched: [{ osm, wme, distance, sameName }] },
                   touching, loops }
       NOTES     * Test A is rough on purpose (fast, and good enough for
                   most roads); test B is the precise one and catches
                   what A misses. A long road whose centre is far from
                   any WME shape point passes A and is caught by B.
                 * The coverage index is rebuilt at most every 5 s
                   (existingLegIndexCache). Scan and build set it to
                   null first so that they see the roads as they are now.

       CHANGES TO THIS SECTION
         3.8.0   created by the restructure (code unchanged).
         3.14.1  used NEAR_ALONG_SERVICE_M (6 m) for OSM highway=service in
                 step 2b so parallel parking loops are not matched against
                 an adjacent main road.
         3.16.0  migrated getExistingLegIndex(), wayCoverageByExisting(),
                 insideCoverage(), extractWmeRoads(), and scanArea() to
                 async/await using safeAsyncCall(), allSegments(), and
                 sdk.DataModel.Streets.getAll(), and wired Section 1
                 constants (CENTER_MATCH_MAX_M, ALONG_ANGLE_COS_MIN,
                 INSIDE_COVERED_SHARE).
       ================================================================ */

    /* ---------------- which part of a road counts ---------------- */

    // What part of a road lies inside the marked area.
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
        return !!extent && !road.coords.every(c => pointInside(c[1], c[0], extent));
    }

    /* ---------------- "runs along an existing WME road" ----------------
       How much of an OSM way is already covered by WME segments running
       in the same direction (within 6 m / 30 degrees). Used to avoid
       drawing roads on top of roads that already exist, including roads
       drawn by an earlier, unsaved run.                                  */

    let existingLegIndexCache = null; // { at, index }: every leg of every WME segment, by grid cell

    /**
     * What it does:
     *   Builds and caches (for 5 s) a spatial grid index of all live WME
     *   segment legs for fast corridor/coverage sampling.
     * Why it exists:
     *   Avoids scanning every WME segment repeatedly per sample point.
     * What problem it solves:
     *   Awaits async allSegments() (filtering pre-split saved ghosts) so
     *   iterable geometry legs are populated cleanly under { mode: 'async' }.
     */
    async function getExistingLegIndex() {
        const now = Date.now();
        if (existingLegIndexCache && now - existingLegIndexCache.at < 5000) {
            return existingLegIndexCache.index;
        }

        const index = new Map();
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

    /**
     * What it does:
     *   Computes the share (0..1) of an OSM way that runs along existing WME
     *   segments within 6 m (36 m^2) and ~30 degrees (ALONG_ANGLE_COS_MIN).
     * Why it exists:
     *   Prevents duplicating roads already mapped in WME or drawn in a prior
     *   unsaved batch run.
     * What problem it solves:
     *   Awaits async getExistingLegIndex() and uses Section 1's centralized
     *   ALONG_ANGLE_COS_MIN constant.
     */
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

    /**
     * What it does:
     *   Computes the length-weighted share (0..1) of the inside pieces of an
     *   OSM road already present in WME.
     * Why it exists:
     *   Evaluates rule 4 (decision D12) across all clipped pieces inside the ring.
     * What problem it solves:
     *   Awaits async wayCoverageByExisting() per clipped piece.
     */
    async function insideCoverage(pieces) {
        let covered = 0;
        let total = 0;
        for (const piece of pieces) {
            const length = lineLengthM(piece.coords);
            covered += (await wayCoverageByExisting(piece)) * length;
            total += length;
        }
        return total > 0 ? covered / total : 0;
    }

    /* ---------------- reading the WME roads of the area ---------------- */

    function geometryInside(geometry, bounds) {
        if (!geometry || geometry.type !== 'LineString') return false;
        const coords = geometry.coordinates || [];
        return coords.some(point => {
            if (!Array.isArray(point) || point.length < 2) return false;
            return pointInside(Number(point[1]), Number(point[0]), bounds);
        });
    }

    /**
     * What it does:
     *   Reads all live WME segments with at least one shape point inside `bounds`
     *   and resolves their primary street names asynchronously.
     * Why it exists:
     *   Provides the existing WME road baseline for scan comparison.
     * What problem it solves:
     *   Awaits allSegments() and sdk.DataModel.Streets.getAll() via safeAsyncCall()
     *   under WME SDK async mode while ignoring stale pre-split ghost segments.
     */
    async function extractWmeRoads(bounds) {
        if (!sdk) throw new Error('WME SDK is not initialized.');

        const [segments, streets] = await Promise.all([
            allSegments(),
            safeAsyncCall(() => sdk.DataModel.Streets.getAll(), [])
        ]);

        const streetMap = new Map();
        for (const street of streets || []) {
            if (street && street.id != null) {
                streetMap.set(Number(street.id), street.name || '');
            }
        }

        const roads = [];
        for (const segment of segments) {
            if (!segment) continue;
            const geometry = segment.geometry;
            if (!geometryInside(geometry, bounds)) continue;

            let name = '';
            if (segment.primaryStreetId != null) {
                name = streetMap.get(Number(segment.primaryStreetId)) || '';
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

    /* ---------------- comparing ---------------- */

    // Rules 1 and 2. Keeps the roads that belong to the area and gives
    // each one the centre of its inside part (used by rule 3).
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
                    minLon = Math.min(minLon, c[0]); maxLon = Math.max(maxLon, c[0]);
                    minLat = Math.min(minLat, c[1]); maxLat = Math.max(maxLat, c[1]);
                }
            }
            road.lon = (minLon + maxLon) / 2;
            road.lat = (minLat + maxLat) / 2;
            road.area = area;
            inside.push(road);
        }

        return { inside, touching, loops };
    }

    // Distance from the OSM road's centre to the nearest shape point of
    // a WME road. Stops early once it is within stopAtMeters.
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
        const candidates = new Set();

        for (let dLat = -1; dLat <= 1; dLat++) {
            for (let dLon = -1; dLon <= 1; dLon++) {
                const bucket = index.get(`${baseLat + dLat}:${baseLon + dLon}`);
                if (!bucket) continue;
                for (const itemIndex of bucket) candidates.add(itemIndex);
            }
        }
        return candidates;
    }

    // Rule 3: a WME road within CENTER_MATCH_MAX_M (40 m) of the centre = matched.
    function compareRoads(wmeRoads, osmRoads) {
        const missing = [];
        const matched = [];
        const index = new Map();

        for (let i = 0; i < wmeRoads.length; i++) {
            const coordinates = wmeRoads[i]?.geometry?.coordinates;
            if (!Array.isArray(coordinates)) continue;

            const seenKeys = new Set();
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

    /* ---------------- the scan itself ---------------- */

    /**
     * What it does:
     *   Orchestrates the area scan: verifies zoom and on-screen bounds, loads
     *   WME and OSM roads, classifies each OSM way using rules 1-5 (D12),
     *   and records `comparisonData` plus the per-road decision report.
     * Why it exists:
     *   Entry point triggered when the editor presses Start / Scan again.
     * What problem it solves:
     *   Awaits all async WME SDK methods (`sdk.Map.getZoomLevel()`,
     *   `areaIsOnScreen()`, `pruneCreatedSegmentIds()`, `extractWmeRoads()`,
     *   `getExistingLegIndex()`, `insideCoverage()`) and enforces Section 1
     *   thresholds (`CENTER_MATCH_MAX_M`, `ALONG_ANGLE_COS_MIN`,
     *   `INSIDE_COVERED_SHARE`).
     */
    async function scanArea() {
        if (!sdk || !selectedBounds || !selectedRing || batchRunning) return;

        const token = ++ui.scanToken;
        const bounds = selectedBounds;
        const ring = selectedRing;
        const zoom = await safeAsyncCall(async () => Number(await sdk.Map.getZoomLevel()), null);

        ui.scanning = false;
        ui.scanError = '';
        ui.scanInfo = null;
        ui.buildBlock = '';
        ui.offScreenAsked = false;
        ui.scanZoom = Number.isFinite(zoom) ? zoom : null;
        ui.result = null;
        comparisonData = null;
        skippedOsmIds.clear();
        drawnOsmIds.clear();

        if (!(await areaIsOnScreen())) {
            ui.scanError = OFF_SCREEN_MESSAGE;
            render();
            return;
        }

        // Forget roads whose segments are gone (undone or deleted by hand),
        // so they are offered again.
        await pruneCreatedSegmentIds();

        ui.scanning = true;
        updateStatus('Reading WME roads...');
        render();

        try {
            const wmeRoads = await extractWmeRoads(bounds);
            if (token !== ui.scanToken) return;

            const askedAt = Date.now();
            const osmRoads = await queryOverpassRoads(bounds);
            if (token !== ui.scanToken) return;
            ui.scanInfo = {
                seconds: ((Date.now() - askedAt) / 1000).toFixed(1),
                // 3.8.8: say so when the answer came from the cache (Section 3)
                host: osmCacheAgeMin != null
                    ? `the cache (${osmCacheAgeMin} min old)`
                    : hostOf(preferredOverpassServer)
            };

            updateStatus('Comparing OpenStreetMap with WME...');

            // 1) which OSM roads belong to the area at all
            const placed = placeRoadsInArea(osmRoads, ring);

            // 2) a WME road within CENTER_MATCH_MAX_M (40 m) of the inside part's centre = already there
            const compared = compareRoads(wmeRoads, placed.inside);

            // 3) the inside part runs along an existing WME road = already there
            existingLegIndexCache = null;
            const missing = [];

            // 2b) 3.9.2 / 3.14.1: check the matches of step 2 again. A WME point
            // near the centre is only proof when a WME road also runs ALONG
            // the OSM road (NEAR_ALONG_M, or NEAR_ALONG_SERVICE_M for service
            // roads, Section 1). A road that fails goes on to step 3 like any
            // other road. It is marked nearOnly so that a later version can
            // ask the editor to look at it.
            // (The sampling is the same as wayCoverageByExisting, with a
            // wider corridor; fold the two into one at the next full pass.)
            const alongLimitFor = road =>
                String(road?.highway || '').trim().toLowerCase() === 'service'
                    ? NEAR_ALONG_SERVICE_M
                    : NEAR_ALONG_M;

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
                if ((await runsAlong(match.osm.area.pieces, alongLimitFor(match.osm))) >= NEAR_ALONG_SHARE) {
                    confirmed.push(match);
                } else {
                    candidates.push({ osm: match.osm, nearestWME: match.wme, distance: match.distance, nearOnly: true });
                }
            }
            log(`Scan: ${compared.matched.length - confirmed.length} of ${compared.matched.length} roads had a WME point near their centre but no WME road along them; they are checked again as missing.`);
            compared.matched = confirmed;

            for (const item of candidates) {
                if ((await insideCoverage(item.osm.area.pieces)) >= INSIDE_COVERED_SHARE) {
                    compared.matched.push({ osm: item.osm, wme: null, distance: null, sameName: true });
                } else {
                    missing.push(item);
                }
            }

            // 3.10.2: what was decided for every OpenStreetMap road that
            // was read, and why. Printed at the top of the run log
            // (Section 8), so that "why was this road not offered?" can
            // be answered from the log. Footways, paths and steps are
            // not in it: they are dropped when the answer is read
            // (NOT_DRAWN_ROAD_TYPES).
            const missingIds = new Set(missing.map(item => String(item.osm.osmId)));
            const matchById = new Map(compared.matched.map(match => [String(match.osm.osmId), match]));
            const percent = share => `${Math.round(share * 100)}%`;
            const report = [];
            for (const road of osmRoads) {
                const id = String(road.osmId);
                const head = `OSM ${id} "${road.name || '-'}" ${road.highway || '-'}`;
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
                        `${head}: in WME already: a point of WME ${match.wme.id} is ${Number(match.distance).toFixed(0)} m ` +
                        `from its centre and WME roads run along ${percent(alongShare)} of it`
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

            log('Scan:', {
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
                updateStatus('');
                render();
            }
        }
    }

    /* ---------------- what is still left to draw ---------------- */

    // OSM ways that currently have at least one drawn segment. A way cut
    // into several pieces is stored as "id", "id~2", "id~3"...
    function builtOsmIdSet() {
        const result = new Set();
        for (const [key, value] of createdWmeSegments.entries()) {
            if (value?.segmentIds?.length) result.add(String(key).split('~')[0]);
        }
        return result;
    }

    // Missing roads that are neither drawn yet nor refused by the last build.
    // A short road drawn inside a longer line has no segment of its own, so
    // "drawn since the last scan" is remembered separately (drawnOsmIds).
    function remainingMissing() {
        if (!comparisonData) return [];
        const built = builtOsmIdSet();
        return comparisonData.roads.missing.filter(item => {
            const id = String(item.osm.osmId);
            return !built.has(id) && !skippedOsmIds.has(id) && !drawnOsmIds.has(id);
        });
    }

    function highwayOf(item) {
        return String(item?.osm?.highway || 'other');
    }

    // The roads the Draw button will work on: still missing, and of a
    // road type the editor left ticked.
    function getBuildQueue() {
        return remainingMissing().filter(item => !excludedHighways.has(highwayOf(item)));
    }

// ████████████████████████  SECTION 6 — PROPS  ████████████████████████

    /* ================================================================
       SECTION 6 — PROPS: OSM tags -> WME road properties

       PURPOSE   Decide and apply, for every new segment: road type,
                 direction, speed limits, lane counts, flags (unpaved,
                 tunnel), toll, elevation level, street name and city.
       USES      Sections 1 to 4, Section 10 (updateStatus).
       USED BY   Section 8 (applyBatchProperties is the last build
                 step), Section 7 (batchEdgeSignature, to split a line
                 where the properties change; inferWmeRoadType).
       NOTES     * WME road type numbers used here:
                     1 Street            2 Primary Street
                     3 Freeway           4 Ramp
                     5 Walking Trail     6 Major Highway
                     7 Minor Highway     8 Off-road / Not maintained
                     9 Walkway          15 Ferry
                    16 Stairway         17 Private Road
                    18 Railroad         19 Runway / Taxiway
                    20 Parking Lot Road 22 Narrow Street (alley)
                 * Direction is relative to the way the SEGMENT was
                   drawn (A -> B), which can be the reverse of the OSM
                   way: lines are built through junctions in either
                   direction. isSegmentReversedAgainstWay() finds out,
                   and everything directional is swapped when it is.
                 * Properties are applied in one updateSegment call; if
                   WME refuses it, they are applied one by one so that
                   only the bad one is lost and reported.
                 * City: taken from the nearest WME segment that has a
                   city (so new streets get the same city as their
                   neighbours); OSM address tags are only a fallback.

       CHANGES TO THIS SECTION
         3.8.0   created by the restructure (code unchanged).
         3.12.6  mapped OSM highway=service to WME Parking Lot Road (20).
         3.13.0  checked roadTypeOverrides first in inferWmeRoadType() so
                 manual post-scan mappings apply to splits and properties.
         3.15.0  mapped OSM highway=construction by default to WME Off-road /
                 Not maintained (8), editable via the post-scan dropdown.
         3.16.0  migrated applySegmentUpdateSafely(), findNearestWmeAddress(),
                 resolveWmeAddressIds(), resolveBatchAddress(), and
                 applyBatchProperties() to async/await using allSegments(),
                 liveSegment(), safeAsyncCall(), and guarded wmeSegments()
                 updateSegment/updateAddress calls.
       ================================================================ */

    /* ---------------- single values ---------------- */

    // OSM highway=* -> WME road type number. Checks user overrides from the
    // post-scan mapping dropdown first, then falls back to the default table.
    function inferWmeRoadType(highway, tags) {
        const value = String(highway || '').trim().toLowerCase();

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

    // "50", "30 mph", "5 knots" -> km/h, or null.
    function parseSpeedLimitKmH(value) {
        if (value == null || String(value).trim() === '') return null;

        const text = String(value).trim().toLowerCase();
        const match = text.match(/(-?\d+(?:[.,]\d+)?)/);
        if (!match) return null;

        const number = Number(match[1].replace(',', '.'));
        if (!Number.isFinite(number)) return null;

        if (text.includes('mph')) return Math.round(number * 1.609344);
        if (text.includes('kn')) return Math.round(number * 1.852);
        return Math.round(number);
    }

    function parseLaneCount(value) {
        if (value == null || String(value).trim() === '') return null;

        const match = String(value).match(/\d+(?:[.,]\d+)?/);
        if (!match) return null;

        const number = Number(match[0].replace(',', '.'));
        if (!Number.isFinite(number) || number <= 0) return null;

        return Math.max(1, Math.round(number));
    }

    // OSM oneway=* -> 'A_TO_B' | 'B_TO_A' | 'TWO_WAY' (along the OSM way).
    function getPreparedDirection(oneway) {
        const value = String(oneway ?? '').trim().toLowerCase();
        if (value === 'yes' || value === 'true' || value === '1') return 'A_TO_B';
        if (value === '-1') return 'B_TO_A';
        return 'TWO_WAY';
    }

    function buildLaneInfo(lanes) {
        const n = Number(lanes);
        if (!Number.isFinite(n) || n < 1 || n > 32) return null;
        return { lanesCount: Math.round(n) };
    }

    /* ---------------- all properties of one segment ---------------- */

    // A text that is equal for two neighbouring pieces of a line when
    // they would get the same properties. Section 7 splits the line
    // where it changes.
    function batchEdgeSignature(item, network) {
        const edge = network.edges[item.edge];
        const tags = network.ways[edge.wayIndex].tags || {};
        let dir = getPreparedDirection(tags.oneway);
        if (item.reversed && dir !== 'TWO_WAY') dir = dir === 'A_TO_B' ? 'B_TO_A' : 'A_TO_B';
        return JSON.stringify([
            inferWmeRoadType(tags.highway, tags), dir, getOsmStreetName(tags),
            tags.maxspeed || '', tags.lanes || '', tags.surface || '',
            tags.bridge || '', tags.tunnel || '', tags.layer || '', tags.toll || ''
        ]);
    }

    // True when the segment runs against the direction of its OSM way.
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

    // The object handed to Segments.updateSegment for one segment.
    function buildBatchSegmentUpdate(tags, reversed) {
        const yes = v => ['yes', 'true', '1'].includes(String(v || '').toLowerCase());
        const update = { roadType: inferWmeRoadType(tags.highway, tags) };

        let direction = getPreparedDirection(tags.oneway);
        if (reversed && direction !== 'TWO_WAY') direction = direction === 'A_TO_B' ? 'B_TO_A' : 'A_TO_B';
        update.direction = direction;

        const base = parseSpeedLimitKmH(tags.maxspeed);
        const fwd = parseSpeedLimitKmH(reversed ? tags['maxspeed:backward'] : tags['maxspeed:forward']) ?? base;
        const rev = parseSpeedLimitKmH(reversed ? tags['maxspeed:forward'] : tags['maxspeed:backward']) ?? base;
        if (fwd != null && direction !== 'B_TO_A') update.fwdSpeedLimit = fwd;
        if (rev != null && direction !== 'A_TO_B') update.revSpeedLimit = rev;

        let fwdLanes = parseLaneCount(reversed ? tags['lanes:backward'] : tags['lanes:forward']);
        let revLanes = parseLaneCount(reversed ? tags['lanes:forward'] : tags['lanes:backward']);
        const total = parseLaneCount(tags.lanes);
        if (direction === 'A_TO_B' && fwdLanes == null) fwdLanes = total;
        if (direction === 'B_TO_A' && revLanes == null) revLanes = total;
        const fwdInfo = direction !== 'B_TO_A' ? buildLaneInfo(fwdLanes) : null;
        const revInfo = direction !== 'A_TO_B' ? buildLaneInfo(revLanes) : null;
        if (fwdInfo) update.fromLanesInfo = fwdInfo;
        if (revInfo) update.toLanesInfo = revInfo;

        const unpaved = ['unpaved', 'dirt', 'gravel', 'ground', 'fine_gravel', 'compacted', 'sand', 'earth']
            .includes(String(tags.surface || '').toLowerCase());
        const tunnel = yes(tags.tunnel);
        if (unpaved || tunnel) {
            update.flagAttributes = {
                ...(unpaved ? { unpaved: true } : {}),
                ...(tunnel ? { tunnel: true } : {})
            };
        }

        if (yes(tags.toll)) update.hasToll = true;

        const hasLayer = tags.layer != null && String(tags.layer).trim() !== '' && Number.isFinite(Number(tags.layer));
        const elevation = hasLayer
            ? Math.max(-5, Math.min(9, Math.round(Number(tags.layer))))
            : (yes(tags.bridge) ? 1 : (tunnel ? -1 : 0));
        if (elevation !== 0) update.elevationLevel = elevation;

        return update;
    }

    /**
     * What it does:
     *   Applies road attributes (roadType, direction, speed limits, lanes, flags,
     *   toll, elevationLevel) to a newly created segment via wmeSegments().updateSegment().
     *   If the combined update fails, falls back to updating each attribute individually.
     * Why it exists:
     *   Isolates any attribute rejected by WME so valid properties are still saved.
     * What problem it solves:
     *   Awaits liveSegment() and wmeSegments().updateSegment() under async SDK mode,
     *   skipping redundant direction/roadType writes and pre-validating types before
     *   entering W.model.actionManager.
     */
    async function applySegmentUpdateSafely(id, update, stats) {
        const segments = wmeSegments();
        if (typeof segments?.updateSegment !== 'function') return;

        const current = await liveSegment(id);
        if (!current) return;

        const currentDirection = current.isTwoWay ? 'TWO_WAY'
            : current.isAtoB ? 'A_TO_B'
                : current.isBtoA ? 'B_TO_A' : null;

        if (update.direction && update.direction === currentDirection) delete update.direction;
        if (update.roadType != null && Number(update.roadType) === Number(current.roadType)) delete update.roadType;
        if (!Object.keys(update).length) return;

        try {
            await segments.updateSegment({ segmentId: id, ...update });
            return;
        } catch (error) {
            // isolate the failing attribute below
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

    /* ---------------- address: city, state, country ---------------- */

    const wmeNearbyAddressCache = new Map();    // "lat,lon" -> { city, country }
    const wmeNearbyAddressPromises = new Map(); // lookups that are still running

    /**
     * What it does:
     *   Finds the nearest live WME segments around (lat, lon) and reads their city
     *   and country metadata via async sdk.DataModel.Segments.getAddress().
     * Why it exists:
     *   Inherits accurate local WME city/country IDs from neighboring roads.
     * What problem it solves:
     *   Uses async allSegments() (filtering stale split/deleted ghost segments)
     *   and awaits getAddress() under WME SDK async mode.
     */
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
                if (!segmentModule || typeof segmentModule.getAddress !== 'function') return null;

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
                log('Nearest WME address lookup failed:', error);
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

    // normalizeName() plus folding of Arabic letter variants (the forms
    // of alef, ta marbuta / ha, alef maqsura / ya), so that two
    // spellings of the same place name compare equal.
    function normalizeLookupName(value) {
        return normalizeName(String(value || ''))
            .replace(/أ/g, 'ا')
            .replace(/إ/g, 'ا')
            .replace(/آ/g, 'ا')
            .replace(/ة/g, 'ه')
            .replace(/ى/g, 'ي');
    }

    /**
     * What it does:
     *   Resolves WME countryId, stateId, and city metadata from Countries, States,
     *   and Cities data models when the nearest-segment lookup is incomplete.
     * Why it exists:
     *   Provides a reliable administrative ID fallback using OSM tags and coordinates.
     * What problem it solves:
     *   Awaits async DataModel methods (Countries, States, Cities getById/getAll/
     *   getTopCountry) via safeAsyncCall() instead of treating Promises as objects.
     */
    async function resolveWmeAddressIds(draft) {
        const result = {
            countryId: Number.isFinite(Number(draft.countryId)) && draft.countryId != null ? Number(draft.countryId) : null,
            stateId: Number.isFinite(Number(draft.stateId)) && draft.stateId != null ? Number(draft.stateId) : null,
            countryName: draft.countryName || '',
            stateName: draft.stateName || '',
            wmeCityId: null,
            wmeCityName: '',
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
                if (typeof countryModule?.getById === 'function') {
                    const country = await safeAsyncCall(() => countryModule.getById({ countryId: result.countryId }), null);
                    if (country?.name) result.countryName = country.name;
                }
            }

            if (typeof cityModule?.getById === 'function' &&
                draft.wmeCityId != null && Number.isFinite(Number(draft.wmeCityId))) {
                const knownCity = await safeAsyncCall(() => cityModule.getById({ cityId: Number(draft.wmeCityId) }), null);
                if (knownCity) {
                    result.wmeCityId = Number(knownCity.id);
                    result.wmeCityName = String(knownCity.name || '').trim();
                    result.wmeCityCountryId = knownCity.countryId != null ? Number(knownCity.countryId) : null;
                    result.wmeCityStateId = knownCity.stateId != null ? Number(knownCity.stateId) : null;
                    if (!result.countryId && result.wmeCityCountryId != null) result.countryId = result.wmeCityCountryId;
                    if (!result.stateId && result.wmeCityStateId != null) result.stateId = result.wmeCityStateId;
                }
            }

            if (!result.countryId && countryModule) {
                const countries = typeof countryModule.getAll === 'function'
                    ? (await safeAsyncCall(() => countryModule.getAll(), [])) || []
                    : [];
                const target = normalizeLookupName(draft.countryName);
                const match = countries.find(country => {
                    const names = [country?.name, country?.englishName, country?.abbr]
                        .filter(Boolean)
                        .map(normalizeLookupName);
                    return target && names.includes(target);
                });
                const topCountry = typeof countryModule.getTopCountry === 'function'
                    ? await safeAsyncCall(() => countryModule.getTopCountry(), null)
                    : null;
                const chosen = match || topCountry;
                if (chosen?.id != null) {
                    result.countryId = Number(chosen.id);
                    result.countryName = chosen.name || chosen.englishName || result.countryName;
                }
            }

            const cities = typeof cityModule?.getAll === 'function'
                ? (await safeAsyncCall(() => cityModule.getAll(), [])) || []
                : [];
            const targetCity = normalizeLookupName(draft.cityName);
            const addressLat = Number(draft._addressLat);
            const addressLon = Number(draft._addressLon);

            let bestCity = null;
            let bestDistance = Infinity;

            const cityDistance = city => {
                const point = city.geometry?.coordinates;
                const lon = Array.isArray(point) ? Number(point[0]) : NaN;
                const lat = Array.isArray(point) ? Number(point[1]) : NaN;
                return Number.isFinite(lat) && Number.isFinite(lon) &&
                    Number.isFinite(addressLat) && Number.isFinite(addressLon)
                    ? distanceMeters(addressLat, addressLon, lat, lon)
                    : null;
            };

            const cityAllowed = city => {
                if (result.countryId && city.countryId != null && Number(city.countryId) !== Number(result.countryId)) return false;
                if (result.stateId && city.stateId != null && Number(city.stateId) !== Number(result.stateId)) return false;
                return true;
            };

            // 1) exact name match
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

            // 2) nearest WME city (OSM name may be spelled differently)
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
                if (bestCity && bestDistance > 50000) bestCity = null;
            }

            if (bestCity) {
                result.wmeCityId = bestCity.id != null ? Number(bestCity.id) : null;
                result.wmeCityName = String(bestCity.name || '').trim();
                result.wmeCityCountryId = bestCity.countryId != null ? Number(bestCity.countryId) : null;
                result.wmeCityStateId = bestCity.stateId != null ? Number(bestCity.stateId) : null;
                if (!result.countryId && result.wmeCityCountryId != null) result.countryId = result.wmeCityCountryId;
                if (!result.stateId && result.wmeCityStateId != null) result.stateId = result.wmeCityStateId;
            }

            if (!result.stateId && typeof stateModule?.getAll === 'function') {
                const targetState = normalizeLookupName(draft.stateName);
                const states = (await safeAsyncCall(() => stateModule.getAll(), [])) || [];
                const stateMatch = states.find(state => {
                    const stateName = normalizeLookupName(state?.name);
                    return targetState && stateName && stateName === targetState;
                });
                if (stateMatch?.id != null) {
                    result.stateId = Number(stateMatch.id);
                    result.stateName = stateMatch.name || result.stateName;
                }
            }

            if (!result.countryId && typeof countryModule?.getTopCountry === 'function') {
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
            log('WME address ID resolution failed:', error);
        }

        return result;
    }

    /**
     * What it does:
     *   Computes { cityName, countryId, stateId? } for one OSM way by checking
     *   nearest WME segments first and falling back to resolveWmeAddressIds().
     * Why it exists:
     *   Supplies valid addressData required by Segments.updateAddress().
     * What problem it solves:
     *   Awaits async resolveWmeAddressIds() and States.getTopState() so countryId
     *   and stateId are resolved numbers rather than unresolved Promises.
     */
    async function resolveBatchAddress(way) {
        const P = asLonLat(way.coords[Math.floor(way.coords.length / 2)]);
        if (!P) return null;

        let near = null;
        try {
            near = await findNearestWmeAddress(P[1], P[0]);
        } catch (e) { /* ignore */ }

        let cityName = near?.city?.name || '';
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
            if (!cityName) cityName = ids.wmeCityName || '';
        }

        if (stateId == null && typeof sdk?.DataModel?.States?.getTopState === 'function') {
            const top = await safeAsyncCall(() => sdk.DataModel.States.getTopState(), null);
            if (top?.id != null) stateId = Number(top.id);
        }

        if (!countryId) return null;

        const address = { cityName, countryId: Number(countryId) };
        if (stateId != null) address.stateId = Number(stateId);
        return address;
    }

    /* ---------------- the build step ---------------- */

    /**
     * What it does:
     *   Final step of buildMissingRoads(): applies real roadType, traffic direction,
     *   speed limits, lanes, flags, elevation, streetName, and city to every segment
     *   created in this batch run.
     * Why it exists:
     *   All new lines start as Street (1) during junction construction (decision D6)
     *   and receive their final attributes once topology is complete.
     * What problem it solves:
     *   Awaits liveSegment(), applySegmentUpdateSafely(), and
     *   wmeSegments().updateAddress() sequentially so every action completes cleanly
     *   and errors are isolated per segment without poisoning the save stack.
     */
    async function applyBatchProperties(network, stats) {
        const segments = wmeSegments();
        const edgesByWay = new Map();
        network.edges.forEach(edge => {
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

                if (address && typeof segments?.updateAddress === 'function') {
                    try {
                        await segments.updateAddress({
                            segmentId: id,
                            addressData: { ...address, streetName: getOsmStreetName(tags) || '' }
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

// ████████████████████████  SECTION 7 — JUNCTIONS  ████████████████████████

    /* ================================================================
       SECTION 7 — JUNCTIONS: roads -> joined WME segments
       PURPOSE   Turn a set of OSM ways into WME segments that share
                 nodes where the roads meet.
       USES      Sections 1 to 4, Section 6 (batchEdgeSignature,
                 getOsmStreetName via Section 3), Section 8 (runLog).
       USED BY   Section 8 (calls the steps in order).
       THE PROBLEM THIS SECTION SOLVES (decisions D3, D7, D8, D9)
         The WME SDK cannot merge two nodes. If two roads were drawn
         separately, each ending at the junction, there would be two
         nodes on top of each other and no way to make them one.
         The only SDK calls that create a SHARED node are:
           addIntersection  two segments that really CROSS -> both are
                            cut and one node is created at the crossing
           splitSegment     one segment is cut -> a node in its middle
         and addIntersection has two limits:
           - "Segments does not have a split point" when one segment
             only TOUCHES the other (ends exactly on it);
           - it cannot cut a segment exactly at one of its own shape
             points ("splitNode is null").
       THE METHOD
         1. buildBatchNetwork: cut the ways into edges at shared OSM
            nodes, then pair the road ends at every junction (opposite
            ends go together) and chain the edges into long "strokes"
            that pass THROUGH the junctions. Each stroke is drawn as
            one segment.
         2. A junction where two strokes pass through is a real X:
            addIntersection makes the node (batchCross).
         3. A junction where a stroke ENDS on another is a T: push the
            end OVERSHOOT_M past the other road so that it crosses,
            addIntersection, then delete the little stub that sticks
            out (batchTee -> connectEndpointByOvershoot).
         4. Where the properties change along a stroke (two OSM ways
            chained together), cut it there (batchSplit).
         Around that: rules that keep addIntersection away from the
         cases it breaks on (7b, 7f).
       LAYOUT OF THIS SECTION
         7a  network: ways -> edges -> strokes
         7b  two segments that meet in more than one place
         7c  the one gateway to addIntersection
         7d  T-junctions by overshoot
         7e  end-to-end joins (mostly switched off)
         7f  loops and lines joined at both ends
         7g  the junction pass (cross, tee, split) and re-keying
         7h  existing WME roads (list open ends; connecting is opt-in)
       CHANGES TO THIS SECTION
         3.8.0   created by the restructure. The rules that used to wrap
                 addIntersectionPreservingRoadTypes, batchTee and
                 batchCross from outside are now their first lines.
         3.15.1  fixed sliceEdgeList() checking e.nodes instead of e.nodeIds
                 (which emptied stroke.list on split loop strokes, dropping
                 their way ownership and properties) and added batchEndJoin()
                 so split loop halves join end-to-end automatically.
         3.16.1  strayContacts() no longer ignores places where both lines
                 end, so such a second meeting place is separated before
                 addIntersection (fixes Save error 600).
         3.16.0  migrated all WME SDK DataModel/State interactions and
                 junction builders to async/await for { mode: 'async' },
                 and wired Section 1's consolidated existing-road join
                 constants into connectToExistingSafely().
       ================================================================ */

/* ---------------- 7a. network: ways -> edges -> strokes ---------------- */

    // Returns { ways, edges, strokes, nodeCoord, selfJoinPoints }.
    //   edge   = { index, wayIndex, nodeIds, coords, from, to }
    //   stroke = { index, list: [{ edge, reversed }], coords, nodeSeq }
    //            (key and owner are added when it is drawn, Section 8)
    function buildBatchNetwork(ways, warnings) {
        const nodeCoord = new Map();
        const usage = new Map();

        for (const way of ways) {
            way.nodeIds.forEach((nid, k) => {
                nodeCoord.set(nid, way.coords[k]);
                usage.set(nid, (usage.get(nid) || 0) + 1);
            });
        }

        // Split every way at nodes it shares with another selected way (or itself).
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
                            coords: part1.map(n => nodeCoord.get(n)),
                            from: part1[0],
                            to: part1[part1.length - 1]
                        });
                        edges.push({
                            index: edges.length,
                            wayIndex,
                            nodeIds: part2,
                            coords: part2.map(n => nodeCoord.get(n)),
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
                    coords: nodeIds.map(n => nodeCoord.get(n)),
                    from: nodeIds[0],
                    to: nodeIds[nodeIds.length - 1]
                });
            }
        });

        const endKey = (edge, atStart) => `${edge}:${atStart ? 1 : 0}`;
        const incidence = new Map();
        const addEnd = (nid, end) => {
            if (!incidence.has(nid)) incidence.set(nid, []);
            incidence.get(nid).push(end);
        };
        for (const edge of edges) {
            addEnd(edge.from, { edge: edge.index, atStart: true });
            addEnd(edge.to, { edge: edge.index, atStart: false });
        }

        const leaving = end => {
            const c = edges[end.edge].coords;
            const a = end.atStart ? c[0] : c[c.length - 1];
            const b = end.atStart ? c[1] : c[c.length - 2];
            const m = metersPerDegree(a[1]);
            const v = [(b[0] - a[0]) * m.x, (b[1] - a[1]) * m.y];
            const l = Math.hypot(v[0], v[1]) || 1;
            return [v[0] / l, v[1] / l];
        };
        const angleDeg = (u, v) =>
            Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) * 180 / Math.PI;

        const pairOf = new Map();
        for (const ends of incidence.values()) {
            if (ends.length < 2) continue;

            const items = ends
                .map(end => {
                    const v = leaving(end);
                    return { ...end, v, theta: Math.atan2(v[1], v[0]) };
                })
                .sort((a, b) => a.theta - b.theta);

            const link = (a, b) => {
                if (a.edge === b.edge) return;
                pairOf.set(endKey(a.edge, a.atStart), { edge: b.edge, atStart: b.atStart });
                pairOf.set(endKey(b.edge, b.atStart), { edge: a.edge, atStart: a.atStart });
            };

            const pairOpposite = list => {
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

        const used = new Set();
        const strokes = [];

        const walkForward = entry => {
            const list = [];
            const seen = new Set();
            let cur = entry;
            while (cur && !used.has(cur.edge) && !seen.has(cur.edge)) {
                seen.add(cur.edge);
                const reversed = !cur.atStart;
                list.push({ edge: cur.edge, reversed });
                cur = pairOf.get(endKey(cur.edge, reversed)) || null;
            }
            return list;
        };

        const makeStroke = list => {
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

        const strokeLengthM = coords => {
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
                const subCoords = subIds.map(nid => nodeCoord.get(nid));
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

            const seenAt = new Map();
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

        const pushStroke = list => {
            if (!list.length) return;
            const s = makeStroke(list);
            emitOpenStroke(list, s.coords, s.nodeSeq);
        };

        const initialEdges = [...edges];
        for (const edge of initialEdges) {
            if (used.has(edge.index)) continue;

            let entry = { edge: edge.index, atStart: true };
            const visited = new Set([edge.index]);
            let cycle = false;

            for (;;) {
                const partner = pairOf.get(endKey(entry.edge, entry.atStart));
                if (!partner) break;
                if (partner.edge === edge.index) { cycle = true; break; }
                if (visited.has(partner.edge) || used.has(partner.edge)) break;
                visited.add(partner.edge);
                entry = { edge: partner.edge, atStart: !partner.atStart };
            }

            if (cycle) entry = { edge: edge.index, atStart: true };

            const list = walkForward(entry);
            list.forEach(item => used.add(item.edge));
            pushStroke(list);
        }

        return { ways, edges, strokes, nodeCoord, selfJoinPoints: [] };
    }

    /**
     * What it does:
     *   Finds the live segment belonging to `owner` that passes through `point`
     *   as an interior vertex: { id, segment, vertexIndex }.
     * Why it exists:
     *   Locates the through-segment at X-crossings, T-junctions, and property splits.
     * What problem it solves:
     *   Awaits async liveSegment() under WME SDK { mode: 'async' }.
     */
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

    /**
     * What it does:
     *   Finds the live segment belonging to `owner` that terminates at `point`:
     *   { id, segment, atStart }.
     * Why it exists:
     *   Locates the terminating segment at T-junctions and end-to-end joins.
     * What problem it solves:
     *   Awaits async liveSegment() under WME SDK { mode: 'async' }.
     */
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

    /* ---------------- 7b. two segments that meet in more than one place ----------------
       WME's addIntersection() cuts two segments at EVERY place they meet,
       but it makes only one node, and gives that node to all the cut ends.
       The pieces at the second place then point at a node that is not
       there: broken segments, and every later junction on those roads
       fails. It happens when a U-shaped road has both ends on the same
       road, or when two roads end on each other.
       So: before two segments are joined at one place, they must not meet
       anywhere else. If they do, one of them gets a node between the two
       places first. That also gives the loop the three segments it needs.
       (decision D7)                                                       */

    // Every place where two lines meet: real crossings, and ends or shape
    // points of one line that lie on the other.
    function contactPoints(a, b) {
        const points = [];
        if (a.length < 2 || b.length < 2) return points;

        const boxA = expandBox(geometryBounds({ coordinates: a }), 1);
        const boxB = expandBox(geometryBounds({ coordinates: b }), 1);
        if (!boxesOverlap(boxA, boxB)) return points;

        const PAD = 0.000002; // about 0.2 m
        for (let i = 0; i < a.length - 1; i++) {
            const p = a[i];
            const q = a[i + 1];
            const minX = Math.min(p[0], q[0]) - PAD, maxX = Math.max(p[0], q[0]) + PAD;
            const minY = Math.min(p[1], q[1]) - PAD, maxY = Math.max(p[1], q[1]) + PAD;
            for (let j = 0; j < b.length - 1; j++) {
                const r = b[j];
                const s = b[j + 1];
                if (Math.max(r[0], s[0]) < minX || Math.min(r[0], s[0]) > maxX ||
                    Math.max(r[1], s[1]) < minY || Math.min(r[1], s[1]) > maxY) continue;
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

    // The contacts WME would cut at: EVERY place the two lines meet, also a
    // place where both of them end. 3.16.1: two ends side by side that do not
    // share a node yet were ignored here; addIntersection then gave its one
    // new node to that second place too, leaving a segment with the same
    // node at both ends (Save error 600 "Node is not connected to segment").
    // The junction being made is itself in this list: callers that look for
    // OTHER meeting places drop the ones within JUNCTION_ZONE_M of it.
    function strayContacts(a, b) {
        return contactPoints(a, b);
    }

    // Contacts grouped into separate meeting places.
    function contactPlaces(points) {
        const places = [];
        for (const p of points) {
            if (!places.some(q => distanceM(p, q) <= SAME_PLACE_M)) places.push(p);
        }
        return places;
    }

    function alongGap(coords, p, q) {
        return Math.abs(alongPositionM(p, coords) - alongPositionM(q, coords));
    }

    /**
     * What it does:
     *   Inserts a split node on a script-created segment halfway between two
     *   contact points `p` and `q`, staying clear of shape vertices by SPLIT_CLEAR_M.
     * Why it exists:
     *   Separates multi-contact segments into single-contact pieces before
     *   calling addIntersection() (decision D7).
     * What problem it solves:
     *   Awaits async splitCreatedSegment() and avoids creating ~1 m stub segments
     *   that fail Save with "Segment is too short (might be a point)".
     */
    async function splitBetween(segmentId, coords, p, q) {
        if (!getCreatedSegmentIdSet().has(Number(segmentId))) return null; // never an existing road

        const from = alongPositionM(p, coords);
        const to = alongPositionM(q, coords);
        const middle = (from + to) / 2;

        // 3.8.3: first look for a spot that is at least SPLIT_CLEAR_M away
        // from every shape point of the line and from the two places,
        // starting at the middle and moving outwards one metre at a time.
        // (See SPLIT_CLEAR_M in Section 1 for the save error this avoids.)
        const reach = Math.abs(to - from) / 2 - 1.5;
        const avoid = [...coords, p, q];
        let tries = 0;
        for (let step = 0; step <= reach && tries < 6; step++) {
            for (const nudge of step === 0 ? [0] : [step, -step]) {
                const at = pointAlongLineFromEnd(coords, true, middle + nudge)?.coordinates;
                if (!at || avoid.some(vertex => distanceM(vertex, at) < SPLIT_CLEAR_M)) continue;
                tries++;
                if (await splitCreatedSegment(segmentId, at)) return at;
            }
        }

        // No roomy spot (a short or very bendy line), or WME refused them
        // all: fall back to the old rule, 0.5 m from shape points.
        for (const nudge of [0, 1, -1, 2, -2]) {
            if (Math.abs(nudge) > Math.abs(to - from) / 2 - 1.5) continue; // stay well between the two places
            const at = pointAlongLineFromEnd(coords, true, middle + nudge)?.coordinates;
            if (!at || coords.some(vertex => distanceM(vertex, at) < 0.5)) continue;
            if (await splitCreatedSegment(segmentId, at)) return at;
        }
        return null;
    }

    /**
     * What it does:
     *   Re-resolves `findA()` and `findB()` after every split and ensures the
     *   two segments about to join at `point` have no stray secondary contacts.
     * Why it exists:
     *   Prevents addIntersection() from cutting two segments at multiple places
     *   while creating only a single node (decision D7).
     * What problem it solves:
     *   Awaits async findA, findB, segmentCoords, and splitBetween under async mode.
     */
    async function separateBeforeJunction(findA, findB, point, stats) {
        let other = null;

        for (let round = 0; round < 8; round++) {
            const a = await findA();
            const b = await findB();
            if (!a || !b || a.id === b.id) return true; // nothing this step can help with

            const [ac, bc] = await Promise.all([segmentCoords(a.id), segmentCoords(b.id)]);
            const stray = strayContacts(ac, bc).filter(c => distanceM(c, point) > JUNCTION_ZONE_M);
            if (!stray.length) return true;

            other = stray[0];
            // cut the road that is longer between the two places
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
            `Junction at ${fmtPoint(point)} was left open: the same two roads also meet at ${fmtPoint(other)} ` +
            'and could not be separated. Join it by hand.'
        );
        return false;
    }

    /* ---------------- 7c. the one gateway to addIntersection ---------------- */

    /**
     * What it does:
     *   Single validated gateway for every `addIntersection` call in the script.
     *   Checks preconditions up front, cleans geometry on new segments, ensures
     *   loaded end nodes, temporarily matches roadType on the script-created
     *   segment when types differ, runs `addIntersection`, and restores roadType.
     * Why it exists:
     *   Prevents invalid intersection calls from ever entering W.model.actionManager.
     * What problem it solves:
     *   Avoids self-intersections, closed-loop intersections, multi-contact splits,
     *   and mismatched roadType errors while keeping existing roads un-retyped (D6).
     */
    async function addIntersectionPreservingRoadTypes(sourceSegmentId, targetSegmentId, sourceRoadType, targetRoadType) {
        if (Number(sourceSegmentId) === Number(targetSegmentId)) {
            return { ok: false, reason: 'a segment cannot be joined to itself' };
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
                reason: `the two segments meet in ${places.length} places (${places.map(fmtPoint).join(' and ')}); WME can only join them at one`
            };
        }

        await sanitizeSegmentGeometry(sourceSegmentId);
        await sanitizeSegmentGeometry(targetSegmentId);
        const segments = wmeSegments();
        if (!segments?.addIntersection || typeof segments.updateSegment !== 'function') {
            return { ok: false, reason: 'WME SDK does not expose addIntersection/updateSegment.' };
        }

        const sourceId = Number(sourceSegmentId);
        const targetId = Number(targetSegmentId);
        const sourceType = Number(sourceRoadType);
        const targetType = Number(targetRoadType);

        if (!Number.isFinite(sourceId) || !Number.isFinite(targetId)) {
            return { ok: false, reason: 'Invalid segment IDs.' };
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
                reason: created
                    ? `new segment ${bad} has an end node missing from the data model`
                    : `segment ${bad}: an end node is outside the loaded map area`
            };
        }

        // The temporary road-type change below is applied to the TARGET.
        // Make sure the target is a segment created by this script, so an
        // existing WME road is never retyped, not even temporarily.
        if (sourceType !== targetType) {
            const createdIds = getCreatedSegmentIdSet();
            if (!createdIds.has(targetId) && createdIds.has(sourceId)) {
                const swapped = await addIntersectionPreservingRoadTypes(targetId, sourceId, targetType, sourceType);
                return swapped.ok
                    ? { ...swapped, sourceSplits: swapped.targetSplits, targetSplits: swapped.sourceSplits }
                    : swapped;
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
                log('addIntersection failed:', sourceId, targetId, error);
                return { ok: false, reason: error?.message || String(error) };
            }
        }

        // addIntersection needs equal road types: temporarily give the target
        // the source type, then restore the original type on its splits.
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
            if (targetTemporarilyChanged && (await liveSegment(targetId))) {
                try {
                    await segments.updateSegment({ segmentId: targetId, roadType: targetType });
                } catch (restoreError) {
                    log('Failed restoring target road type:', restoreError);
                }
            }
            log('addIntersection (different road types) failed:', sourceId, targetId, error);
            return { ok: false, reason: error?.message || String(error) };
        }
    }

    /* ---------------- 7d. T-junctions by overshoot ----------------
       A road that ends exactly ON another road only touches it, so WME
       reports "Segments does not have a split point". For a T we push
       the free end OVERSHOOT_M metres past the target, let
       addIntersection() create a real junction node, then delete the
       tiny stub that sticks out.                                       */

    // End point for a T-junction whose junction lies on (or within 1 m of)
    // a shape point of the target road. WME addIntersection cannot split a
    // segment exactly at one of its shape points ("Segments does not have a
    // split point" / "splitNode is null"), so cross the target 0.3 m NEXT
    // to that point, continuing the road's own direction, and only accept a
    // candidate that crosses the target exactly once, away from its points.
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
        if (vi < 0 || vd > 1.0) return null; // Q is inside a leg: normal method is fine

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

    /**
     * What it does:
     *   Identifies the shortest helper stub segment terminating at `endPoint`
     *   among `candidateIds`.
     * Why it exists:
     *   Locates the OVERSHOOT_M stub left after a T-junction addIntersection().
     * What problem it solves:
     *   Awaits async allSegments() and liveSegment() under WME SDK async mode.
     */
    async function findStubSegment(candidateIds, endPoint) {
        const ids = Array.isArray(candidateIds) && candidateIds.length
            ? candidateIds
            : (await allSegments()).map(s => s?.id);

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

    /**
     * What it does:
     *   Creates a T-junction by moving road end `ep` OVERSHOOT_M past `target`,
     *   calling `addIntersectionPreservingRoadTypes()`, and deleting the helper stub.
     *   Restores `ep` back to `P` if the intersection fails.
     * Why it exists:
     *   SDK `addIntersection` requires two segments to genuinely cross rather than
     *   touch at an endpoint (decision D3).
     * What problem it solves:
     *   Awaits async `Nodes.moveNode()`, `addIntersectionPreservingRoadTypes()`,
     *   `findStubSegment()`, and `deleteSegment()` sequentially so node links remain
     *   consistent in W.model.actionManager.
     */

/**
     * What it does:
     *   Resolves WME's live `W.model.actionManager` from either sandbox or page scope.
     * Why it exists:
     *   Provides safe read/undo access for rolling back partial or desynced
     *   SDK `addIntersection` mutations.
     * What problem it solves:
     *   Prevents broken intermediate actions from staying in action history
     *   when WME throws React error #185 or leaves a split segment unlisted.
     */
    function getActionManagerHandle() {
        const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
        return page?.W?.model?.actionManager || null;
    }

    /**
     * What it does:
     *   Returns the current number of recorded actions in `W.model.actionManager`,
     *   or `null` if unavailable.
     * Why it exists:
     *   Snapshots the exact action-stack depth before mutating a T-junction.
     * What problem it solves:
     *   Ensures rollback only reverts actions pushed by the current attempt
     *   and never touches earlier user edits.
     */
    function getActionStackLength(actionManager) {
        if (!actionManager) return null;
        try {
            if (typeof actionManager.getActions === 'function') {
                const actions = actionManager.getActions();
                if (Array.isArray(actions)) return actions.length;
            }
            if (Array.isArray(actionManager._actions)) return actionManager._actions.length;
        } catch (error) {
            log('getActionStackLength failed:', error);
        }
        return null;
    }

    /**
     * What it does:
     *   Reverts `W.model.actionManager` step-by-step back to `targetLength`
     *   using `undo()`, bounded by `maxUndos`, then yields briefly for WME/React.
     * Why it exists:
     *   Removes failed or partially applied `addIntersection` actions from
     *   history instead of trying to repair them with follow-up mutations.
     * What problem it solves:
     *   Eliminates leftover untracked split segments (e.g. React error #185)
     *   and desynced junction nodes (`NOT LISTED`) that break Save replay.
     */
    async function rollbackActionsTo(actionManager, targetLength, maxUndos = 10) {
        if (!actionManager || typeof actionManager.undo !== 'function' || !Number.isFinite(targetLength)) {
            return { ok: false, undone: 0, remaining: null };
        }
        let cur = getActionStackLength(actionManager);
        let undone = 0;
        while (cur != null && cur > targetLength && undone < maxUndos) {
            try {
                actionManager.undo();
            } catch (error) {
                log('rollbackActionsTo undo failed:', error);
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

    /**
     * What it does:
     *   Creates a T-junction by moving road end `ep` OVERSHOOT_M past `target`,
     *   calling `addIntersectionPreservingRoadTypes()`, verifying bidirectional
     *   node<->segment links on all resulting splits, and deleting the helper stub.
     *   Rolls back via `W.model.actionManager.undo()` if WME throws after
     *   mutating the model or leaves any split segment unlisted on its node.
     * Why it exists:
     *   SDK `addIntersection` requires two segments to genuinely cross rather than
     *   touch at an endpoint (decision D3), and occasionally leaves desynced nodes
     *   or aborts with React error #185 after partially splitting segments.
     * What problem it solves:
     *   Keeps `W.model.actionManager` free of broken partial splits and `NOT LISTED`
     *   nodes, allows one clean retry after a full rollback, and keeps valid split
     *   halves of real existing roads eligible via `allowedNegativeTargetIds`.
     */
    async function connectEndpointByOvershoot(ep, P, coords, target, near, memo, allowedNegativeTargetIds = null) {
        const nodes = sdk?.DataModel?.Nodes;
        const segments = wmeSegments();
        if (typeof nodes?.moveNode !== 'function') return { ok: false, reason: 'Nodes.moveNode() is unavailable.' };

        const tc = target.geometry.coordinates;
        const b0 = asLonLat(tc[near.segIndex]);
        const b1 = asLonLat(tc[near.segIndex + 1]);
        const A = asLonLat(ep.atStart ? coords[1] : coords[coords.length - 2]);
        const Q = near.coordinates;
        if (!b0 || !b1 || !A || !Q) return { ok: false, reason: 'Missing geometry.' };

        const m = metersPerDegree(Q[1]);
        const dx = (b1[0] - b0[0]) * m.x;
        const dy = (b1[1] - b0[1]) * m.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.05) return { ok: false, reason: 'Degenerate target geometry.' };

        const nx = -dy / len;
        const ny = dx / len;
        const sideOf = pt => (pt[0] - Q[0]) * m.x * nx + (pt[1] - Q[1]) * m.y * ny;

        // Push the end to the side opposite the rest of the road so the last
        // leg really crosses the target.
        let outward;
        const sideA = sideOf(A);
        if (Math.abs(sideA) >= 0.2) {
            outward = -Math.sign(sideA);
        } else {
            const travel = (P[0] - A[0]) * m.x * nx + (P[1] - A[1]) * m.y * ny;
            if (Math.abs(travel) < 0.05) return { ok: false, reason: 'Road runs parallel to the target at its end.' };
            outward = Math.sign(travel);
        }

        // If the junction point is on (or within 1 m of) a bend vertex of
        // the target, cross NEXT to that vertex (offsetCrossingPoint). A
        // plain perpendicular push can hit the wrong leg of the bend and
        // leave a second node right next to the junction.
        const Pout = offsetCrossingPoint(tc, Q, A, TOPO.OVERSHOOT_M) || [
            Q[0] + outward * nx * TOPO.OVERSHOOT_M / m.x,
            Q[1] + outward * ny * TOPO.OVERSHOOT_M / m.y
        ];

        /*
         * What it does:
         *   Checks ownership before moving the endpoint node when the target
         *   segment has a negative (unsaved) WME ID, allowing split halves of
         *   real existing roads tracked in `allowedNegativeTargetIds`.
         * Why it exists:
         *   Distinguishes valid unsaved halves of real existing roads from
         *   orphaned or untracked temporary segments before mutating topology.
         * What problem it solves:
         *   Restores full connections to split existing roads while still
         *   blocking cascading desyncs and HTTP 406 code 603 save failures.
         */
        const targetOwner = findCreatedOwner(target.id);
        const isKnownExistingSplit =
            allowedNegativeTargetIds instanceof Set &&
            allowedNegativeTargetIds.has(Number(target.id));
        if (Number(target.id) < 0 && !targetOwner && !isKnownExistingSplit) {
            return {
                ok: false,
                reason: `target segment ${target.id} at ${fmtPoint(Q)} is an untracked unsaved segment`
            };
        }

        const actionManager = getActionManagerHandle();
        const moveTo = async pt => await nodes.moveNode({ id: ep.nodeId, geometry: { type: 'Point', coordinates: pt } });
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
                    try { await moveTo(P); } catch (e) { /* ignore */ }
                }
                return { ok: false, reason: 'Segments disappeared after moving the endpoint.' };
            }

            // Give WME/React a short flush window before addIntersection to reduce
            // cascading render errors (#185) during consecutive batch junctions.
            await sleep(80);

            result = await addIntersectionPreservingRoadTypes(
                ep.segmentId, Number(target.id), Number(movedSeg.roadType), Number(liveTarget.roadType)
            );

            if (!result.ok) {
                const actionsAfter = getActionStackLength(actionManager);
                const [srcNow, tgtNow] = await Promise.all([
                    liveSegment(ep.segmentId),
                    liveSegment(target.id)
                ]);
                const modelMutated =
                    (actionsBefore != null && actionsAfter != null && actionsAfter > actionsBefore) ||
                    !srcNow ||
                    !tgtNow;

                if (modelMutated) {
                    const rb = await rollbackActionsTo(actionManager, actionsBefore);
                    await runLog.add(
                        `  T-ROLLBACK ${ep.segmentId} x ${target.id} at ${fmtPoint(Q)} after error (${result.reason}): ` +
                        `${rb.ok ? `undid ${rb.undone} action(s)` : `incomplete (undid ${rb.undone})`}`
                    );
                    if (rb.ok && attempt + 1 < MAX_ATTEMPTS) {
                        await sleep(120);
                        continue;
                    }
                    return {
                        ok: false,
                        reason: `${result.reason} (${rb.ok ? 'rolled back cleanly' : 'rollback incomplete'})`
                    };
                }

                const rb = await rollbackActionsTo(actionManager, actionsBefore);
                if (!rb.ok) {
                    try { await moveTo(P); } catch (e) { /* ignore */ }
                }
                return { ok: false, reason: result.reason };
            }

            // Check bidirectional node<->segment links straight after addIntersection
            // and BEFORE deleting the stub or recording split ownership.
            const pieces = [...(result.sourceSplits || []), ...(result.targetSplits || [])].map(Number);
            const facts = [];
            for (const pid of pieces) {
                const s = await liveSegment(pid);
                const ends = [];
                for (const atStart of [true, false]) {
                    const nid = segmentEndNodeId(s, atStart);
                    const connected = await getNodeConnectedSegmentIds(nid);
                    ends.push(`${nid}${connected.includes(pid) ? '' : '(NOT LISTED)'}`);
                }
                facts.push(`${pid}[${ends.join(' -> ')}, ${lineLengthM(s?.geometry?.coordinates).toFixed(1)}m]`);
            }

            if (facts.some(fact => fact.includes('NOT LISTED'))) {
                const fmt = list => (list || []).map(asLonLat).filter(Boolean).slice(0, 8)
                    .map(p => `${p[1].toFixed(7)},${p[0].toFixed(7)}`).join(' ; ');
                await runLog.add(`  T-DEBUG source ${ep.segmentId} (${ep.atStart ? 'start' : 'end'} moved) x target ${target.id} (attempt ${attempt + 1}/${MAX_ATTEMPTS})`);
                await runLog.add(`    source splits: ${(result.sourceSplits || []).join(', ')} | target splits: ${(result.targetSplits || []).join(', ')}`);
                await runLog.add(`    pieces: ${facts.join(' | ')}`);
                await runLog.add(`    end was at ${fmtPoint(P)}, pushed to ${Pout[1].toFixed(7)},${Pout[0].toFixed(7)}, previous point ${fmtPoint(A)}, nearest on target ${fmtPoint(Q)}`);
                await runLog.add(`    source shape before: ${fmt(coords)}`);
                await runLog.add(`    target shape before: ${fmt(tc)}`);
                const nodesSeen = new Set();
                for (const pid of pieces) {
                    const s = await liveSegment(pid);
                    for (const atStart of [true, false]) nodesSeen.add(segmentEndNodeId(s, atStart));
                }
                for (const nid of nodesSeen) {
                    const listed = await getNodeConnectedSegmentIds(nid);
                    await runLog.add(`    node ${nid} lists: ${listed.join(', ') || 'nothing'}`);
                }

                const rb = await rollbackActionsTo(actionManager, actionsBefore);
                await runLog.add(
                    `  T-ROLLBACK ${ep.segmentId} x ${target.id} at ${fmtPoint(Q)} after NOT LISTED node: ` +
                    `${rb.ok ? `undid ${rb.undone} action(s)` : `incomplete (undid ${rb.undone})`}`
                );
                if (rb.ok && attempt + 1 < MAX_ATTEMPTS) {
                    await sleep(120);
                    continue;
                }
                return {
                    ok: false,
                    reason: `WME left a split segment unlisted on its node at ${fmtPoint(Q)} (${rb.ok ? 'rolled back cleanly' : 'rollback incomplete'})`
                };
            }

            // All split pieces are bidirectionally synced on their end nodes.
            break;
        }

        if (targetOwner) replaceCreatedSegmentId(targetOwner.value, Number(target.id), result.targetSplits);

        let warning = result.restoreFailures?.length
            ? `Road type restore failed: ${result.restoreFailures.join(' | ')}`
            : null;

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
            const kept = (result.sourceSplits || []).map(Number).filter(id => id !== stubId);
            replaceCreatedSegmentId(ep.owner, ep.segmentId, kept);
        }

        log('T-junction created:', { segment: ep.segmentId, target: target.id, stubId });
        return { ok: true, warning, targetSplits: result.targetSplits || [] };
    }
   
    /* ---------------- 7e. end-to-end joins ----------------
       Two road ENDS that must share a node. The SDK has no method that
       merges two nodes, so when the target end is a dead end we:
         1. bend the free end so its last leg crosses the target road
            JOIN.TRIM_M metres before the target's end;
         2. addIntersection -> one real junction node;
         3. delete the small helper stub and the target's old end piece;
         4. remove the helper bend.
       This is needed rarely, because 7a draws roads THROUGH junctions.
       It is used as a retry by batchTee, and by the existing-roads code
       in 7h (off by default).                                          */

    function getInternalMergeNodeActions() {
        const page = unsafeWindow || window;
        const W = page?.W;
        const actionManager = W?.model?.actionManager;
        if (!actionManager || typeof actionManager.add !== 'function') return null;

        let MoveAndMergeNode = W?.Action?.MoveAndMergeNode;
        let MergeNode = W?.Action?.MergeNode;

        if (typeof MoveAndMergeNode !== 'function' && typeof page?.require === 'function') {
            try { MoveAndMergeNode = page.require('Waze/Action/MoveAndMergeNode'); } catch (e) { /* n/a */ }
        }
        if (typeof MergeNode !== 'function' && typeof page?.require === 'function') {
            try { MergeNode = page.require('Waze/Action/MergeNode'); } catch (e) { /* n/a */ }
        }

        const wmeNodes = W?.model?.nodes;
        if (!wmeNodes || typeof wmeNodes.get !== 'function') return null;

        return { actionManager, MoveAndMergeNode, MergeNode, wmeNodes };
    }

    // Same as dragging one node onto another in WME. Target node stays put.
    // OFF by default (USE_INTERNAL_WME_ACTIONS, decision D2): with the
    // switch off this always answers "not merged" and the callers fall
    // back to the SDK-only method below.
    async function mergeNodesUsingWmeAction(sourceNodeId, targetNodeId) {
        if (Number(sourceNodeId) === Number(targetNodeId)) return { ok: true, merged: false };
        if (!USE_INTERNAL_WME_ACTIONS) {
            return { ok: false, reason: 'Internal WME node merge is disabled (SDK-only mode).' };
        }

        const actions = getInternalMergeNodeActions();
        if (!actions) return { ok: false, reason: 'WME node merge actions are unavailable.' };

        const source = actions.wmeNodes.get(Number(sourceNodeId));
        const target = actions.wmeNodes.get(Number(targetNodeId));
        if (!source || !target) return { ok: false, reason: 'Could not resolve internal WME nodes for merge.' };

        if (typeof actions.MoveAndMergeNode === 'function') {
            try {
                actions.actionManager.add(new actions.MoveAndMergeNode(source, target));
                if (!actions.wmeNodes.get(Number(sourceNodeId))) {
                    return { ok: true, merged: true, method: 'MOVE_AND_MERGE_NODE' };
                }
                const targetAfter = actions.wmeNodes.get(Number(targetNodeId));
                const targetSegIds = (targetAfter?.segIDs || targetAfter?.connectedSegmentIds || [])
                    .map(Number).filter(Number.isFinite);
                const sourceSegIds = (source?.segIDs || []).map(Number).filter(Number.isFinite);
                if (targetSegIds.length && sourceSegIds.every(id => targetSegIds.includes(id))) {
                    return { ok: true, merged: true, method: 'MOVE_AND_MERGE_NODE' };
                }
            } catch (error) {
                log('MOVE_AND_MERGE_NODE failed:', error);
            }
        }

        if (typeof actions.MergeNode === 'function') {
            try {
                const targetPoint = (await getNodeById(targetNodeId))?.geometry;
                if (targetPoint && typeof sdk?.DataModel?.Nodes?.moveNode === 'function') {
                    await sdk.DataModel.Nodes.moveNode({ id: Number(sourceNodeId), geometry: targetPoint });
                }
                actions.actionManager.add(new actions.MergeNode(source, target));
                if (!actions.wmeNodes.get(Number(sourceNodeId))) {
                    return { ok: true, merged: true, method: 'MERGE_NODE' };
                }
            } catch (error) {
                log('MERGE_NODE fallback failed:', error);
            }
        }

        return { ok: false, reason: 'WME MoveAndMergeNode/MergeNode did not merge the nodes.' };
    }

    /**
     * What it does:
     *   Joins road end `ep` to the endpoint of `target` using official SDK calls
     *   (bend -> addIntersection -> delete helper stubs -> remove helper bend).
     * Why it exists:
     *   Provides an SDK-only end-to-end join without internal MoveAndMergeNode.
     * What problem it solves:
     *   Awaits all async liveSegment, getNodeConnectedSegmentIds, moveNode,
     *   updateSegment, addIntersectionPreservingRoadTypes, and deleteSegment calls.
     */
    async function connectEndpointToTargetEnd(ep, P, coords, target, targetAtStart, memo) {
        const nodes = sdk?.DataModel?.Nodes;
        const segments = wmeSegments();
        if (typeof nodes?.moveNode !== 'function' || typeof segments?.updateSegment !== 'function') {
            return { ok: false, reason: 'Nodes.moveNode()/updateSegment() unavailable.' };
        }

        const liveTarget = await liveSegment(target?.id);
        const tc = liveTarget?.geometry?.coordinates || [];
        if (tc.length < 2) return { ok: false, reason: 'Target geometry missing.' };

        const targetLength = lineLengthM(tc);
        if (targetLength < JOIN.TRIM_M + 1.5) {
            return { ok: false, reason: `Target segment is only ${targetLength.toFixed(1)} m long.` };
        }

        const targetEndNode = segmentEndNodeId(liveTarget, targetAtStart);
        const endDegree = (await getNodeConnectedSegmentIds(targetEndNode)).length;

        // The target end is not a dead end: it is a node shared with other
        // roads. Cutting 2 m off would leave a tiny segment next to it, so
        // use the "merge the two pieces, then cross through the old node"
        // method instead (or report it for manual connection).
        if (endDegree >= 2) {
            return await joinThroughPassNode(ep, P, coords, targetEndNode, memo);
        }
        const targetEndPoint = asLonLat(targetAtStart ? tc[0] : tc[tc.length - 1]);

        const cut = pointAlongLineFromEnd(tc, targetAtStart, JOIN.TRIM_M);
        if (!cut) return { ok: false, reason: 'Could not find a cut point on the target.' };

        const Q = cut.coordinates;
        const b0 = asLonLat(tc[cut.segIndex]);
        const b1 = asLonLat(tc[cut.segIndex + 1]);
        const A = asLonLat(ep.atStart ? coords[1] : coords[coords.length - 2]);
        if (!b0 || !b1 || !A || !P) return { ok: false, reason: 'Missing geometry.' };

        const m = metersPerDegree(Q[1]);
        const dx = (b1[0] - b0[0]) * m.x;
        const dy = (b1[1] - b0[1]) * m.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.05) return { ok: false, reason: 'Degenerate target geometry.' };
        const nx = -dy / len;
        const ny = dx / len;

        // K = helper bend on the same side as the rest of the road,
        // X = new end on the other side, so K -> X crosses the target at Q.
        const sideA = (A[0] - Q[0]) * m.x * nx + (A[1] - Q[1]) * m.y * ny;
        const sign = Math.abs(sideA) >= 0.2 ? Math.sign(sideA) : 1;
        const offset = TOPO.OVERSHOOT_M;
        const K = [Q[0] + sign * nx * offset / m.x, Q[1] + sign * ny * offset / m.y];
        const X = [Q[0] - sign * nx * offset / m.x, Q[1] - sign * ny * offset / m.y];

        const original = coords.map(c => [Number(c[0]), Number(c[1])]);
        const moveTo = async pt => await nodes.moveNode({ id: ep.nodeId, geometry: { type: 'Point', coordinates: pt } });
        const restore = async () => {
            try { await moveTo(P); } catch (e) { /* ignore */ }
            try {
                await segments.updateSegment({
                    segmentId: ep.segmentId,
                    geometry: { type: 'LineString', coordinates: original }
                });
            } catch (e) { /* ignore */ }
        };

        try {
            await moveTo(X);
            const movedSeg = await liveSegment(ep.segmentId);
            const moved = (movedSeg?.geometry?.coordinates || [])
                .map(c => [Number(c[0]), Number(c[1])]);
            if (moved.length < 2) throw new Error('Segment geometry missing after move.');
            if (ep.atStart) moved.splice(1, 0, K);
            else moved.splice(moved.length - 1, 0, K);
            await segments.updateSegment({
                segmentId: ep.segmentId,
                geometry: { type: 'LineString', coordinates: moved }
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
            notes.push(`Road type restore failed: ${result.restoreFailures.join(' | ')}`);
        }

        // 1) helper stub of the source road beyond the junction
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

        const kept = (result.sourceSplits || []).map(Number).filter(id => id !== stubId);
        if (ep.owner) replaceCreatedSegmentId(ep.owner, ep.segmentId, kept);

        // 2) the target's old end piece (junction -> old end node)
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
                const others = (await getNodeConnectedSegmentIds(targetEndNode)).filter(id => id !== endPiece);
                let merged = false;
                if (others.length === 1 && typeof segments.mergeSegments === 'function') {
                    try {
                        await segments.mergeSegments({ segmentIds: [endPiece, others[0]] });
                        merged = true;
                    } catch (e) { /* keep the short piece */ }
                }
                if (!merged) {
                    notes.push(`A ${JOIN.TRIM_M} m segment (#${endPiece}) was left next to node ${targetEndNode}; fix it manually.`);
                }
            }
        }

        // 3) remove the helper bend K from the kept road
        for (const id of kept) {
            const seg = await liveSegment(id);
            const c = (seg?.geometry?.coordinates || []).map(p => [Number(p[0]), Number(p[1])]);
            const k = c.findIndex((p, index) => index > 0 && index < c.length - 1 && distanceM(p, K) < 0.3);
            if (k > 0) {
                c.splice(k, 1);
                try {
                    await segments.updateSegment({ segmentId: id, geometry: { type: 'LineString', coordinates: c } });
                } catch (e) { /* cosmetic only */ }
            }
        }

        log('End-to-end junction created:', { segment: ep.segmentId, target: liveTarget.id, stubId, endPiece });
        return { ok: true, warning: notes.length ? notes.join(' ') : null };
    }

    // A road end must join a node that already connects other segments.
    // OFF by default (BATCH.ALLOW_MERGE_JOIN, decision D5): reports the
    // place for manual connection.
    async function joinThroughPassNode(ep, P, coords, targetEndNode, memo) {
        const segments = wmeSegments();
        const connected = await getNodeConnectedSegmentIds(targetEndNode);
        const nodeObj = await getNodeById(targetEndNode);
        const where = fmtPoint(nodeObj?.geometry?.coordinates);

        // The merge-then-split trick corrupted node links in testing
        // (audit: "node does not list segment"), so it is disabled. Such
        // ends are reported for manual connection instead.
        if (!BATCH.ALLOW_MERGE_JOIN || connected.length !== 2) {
            return {
                ok: false,
                manual: true,
                reason: `Node ${targetEndNode} at ${where} already joins ${connected.length} roads; ` +
                    'connect it manually (drag the road end onto the node).'
            };
        }
        if (typeof segments?.mergeSegments !== 'function') {
            return { ok: false, reason: 'Segments.mergeSegments() is unavailable.' };
        }

        const nodePoint = asLonLat(nodeObj?.geometry?.coordinates);
        const [idA, idB] = connected;
        const farEnd = seg => {
            const c = seg?.geometry?.coordinates || [];
            if (c.length < 2 || !nodePoint) return null;
            return distanceM(c[0], nodePoint) <= distanceM(c[c.length - 1], nodePoint)
                ? asLonLat(c[c.length - 1])
                : asLonLat(c[0]);
        };
        const [segA, segB] = await Promise.all([liveSegment(idA), liveSegment(idB)]);
        const farA = farEnd(segA);
        const farB = farEnd(segB);
        if (!nodePoint || !farA || !farB) return { ok: false, reason: 'Geometry missing around the node.' };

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
        const merged = all.find(s => {
            const c = s?.geometry?.coordinates || [];
            if (c.length < 3) return false;
            const a = c[0];
            const b = c[c.length - 1];
            return (distanceM(a, farA) < 0.5 && distanceM(b, farB) < 0.5) ||
                (distanceM(a, farB) < 0.5 && distanceM(b, farA) < 0.5);
        });
        if (!merged) return { ok: false, reason: 'Merged segment could not be found.' };

        const mergedId = Number(merged.id);
        if (ownerA) replaceCreatedSegmentId(ownerA.value, idA, [mergedId]);
        if (ownerB) {
            if (ownerA && ownerB.value === ownerA.value) removeCreatedSegmentId(ownerB.value, idB);
            else replaceCreatedSegmentId(ownerB.value, idB, [mergedId]);
        }

        const near = nearestPointOnLine(P, merged.geometry.coordinates);
        const r = near
            ? await connectEndpointByOvershoot(ep, P, coords, merged, near, memo)
            : { ok: false, reason: 'No crossing point.' };

        if (!r.ok) {
            // put the node back so nothing is left half-done
            try {
                const result = await segments.splitSegment({
                    segmentId: mergedId,
                    splitPoint: { type: 'Point', coordinates: nodePoint }
                });
                const ids = (Array.isArray(result) ? result : [])
                    .map(x => (x && typeof x === 'object' ? x.id : x))
                    .map(Number)
                    .filter(Number.isFinite);
                const owner = ownerA || ownerB;
                if (owner && ids.length) replaceCreatedSegmentId(owner.value, mergedId, ids);
            } catch (e) { /* ignore */ }
            return { ok: false, reason: `Crossing through node ${targetEndNode} failed: ${r.reason}` };
        }

        log('Joined through pass node:', { node: targetEndNode, segment: ep.segmentId, merged: mergedId });
        return { ok: true, warning: r.warning || null };
    }

    /* ---------------- 7f. loops and lines joined at both ends ---------------- */

    // Splits whichever segment of this owner runs through the point at
    // `distance` metres along `line`. Stays off shape points, where WME
    // can refuse a split.
    async function splitOwnerAlong(owner, line, distance) {
        for (const nudge of [0, 1, -1, 2, -2]) {
            const at = pointAlongLineFromEnd(line, true, distance + nudge)?.coordinates;
            if (!at || line.some(vertex => distanceM(vertex, at) < 0.5)) continue;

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
            if (host != null && (await splitCreatedSegment(host, at))) return true;
        }
        return false;
    }

    // A drawn line can come back to its own end (a block road, a "6"
    // shape). Cut the loop part into three first so end and middle are
    // separate segments (decision D9).
    async function splitLoopBeforeSelfJunction(owner, point, stats) {
        const end = await findOwnerSegmentEndingAt(owner, point);
        const pass = await findOwnerSegmentThrough(owner, point);
        if (!end || !pass || end.id !== pass.id) return; // already separate segments

        const coords = pass.segment.geometry.coordinates.map(p => [Number(p[0]), Number(p[1])]);
        const k = pass.vertexIndex;
        // the loop, starting at the end that sits on `point`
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

    // A line that ends on other lines at BOTH ends gets a node in its
    // middle before any junction is made (decision D8).
    async function splitLinesJoinedAtBothEnds(network, stats) {
        const { strokes, edges } = network;

        const passed = new Set(); // OSM nodes that some line runs through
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

            const at = lineLengthM(coords) >= MIN_SEPARATE_GAP_M
                ? await splitBetween(id, coords, coords[0], coords[coords.length - 1])
                : null;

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

    // Two new segments that join the same two nodes form a two-segment
    // loop, which routing cannot tell apart. Give the longer one a node
    // in the middle (decision D9).
    async function fixTwoSegmentLoops(stats) {
        const failed = new Set();

        for (let pass = 0; pass < 60; pass++) {
            const seen = new Map();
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
                const coords = (pick?.geometry?.coordinates || []).map(p => [Number(p[0]), Number(p[1])]);
                const length = Math.max(lengthA, lengthB);

                let done = false;
                if (coords.length >= 2 && length >= 6) {
                    for (const nudge of [0, 1, -1, 2, -2]) {
                        const at = pointAlongLineFromEnd(coords, true, length / 2 + nudge)?.coordinates;
                        if (!at || coords.some(vertex => distanceM(vertex, at) < 0.5)) continue;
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
                    break; // ids changed: look again from the start
                }

                failed.add(key);
                stats.warnings.push(
                    `WME ${otherId} and ${id} join the same two nodes (a two-segment loop) and could not be split. Add a node to one of them by hand.`
                );
            }

            if (!fixed) break;
        }
    }

    // Pre-split a newly created closed-loop segment (fromNode === toNode) in its
    // middle BEFORE any addIntersection touches it, so addIntersection never
    // runs on a self-looping segment and never corrupts actionManager history.
    async function ensureNoClosedLoopSegment(segId, stats) {
        const id = Number(segId);
        if (!getCreatedSegmentIdSet().has(id)) return true;
        const seg = await liveSegment(id);
        if (!seg) return false;
        const from = segmentEndNodeId(seg, true);
        const to = segmentEndNodeId(seg, false);
        if (from == null || to == null || from !== to) return true;

        const coords = (seg.geometry?.coordinates || []).map(p => [Number(p[0]), Number(p[1])]);
        const length = lineLengthM(coords);
        if (coords.length < 2 || length < 6) return false;

        for (const nudge of [0, 1, -1, 2, -2]) {
            const at = pointAlongLineFromEnd(coords, true, length / 2 + nudge)?.coordinates;
            if (!at || coords.some(vertex => distanceM(vertex, at) < 0.5)) continue;
            if (await splitCreatedSegment(id, at)) {
                if (stats) stats.loopSplits = (stats.loopSplits || 0) + 1;
                await runLog.ok(`Closed-loop segment ${id} (${length.toFixed(0)} m) split in its middle at ${fmtPoint(at)} before junction`);
                return true;
            }
        }
        return false;
    }

    /* ---------------- 7g. the junction pass ---------------- */

    // X: two lines pass through `point`. First make sure the two segments
    // do not also meet somewhere else (7b), then addIntersection.
    async function batchCross(ownerA, ownerB, point, stats) {
        const preA = await findOwnerSegmentThrough(ownerA, point);
        const preB = await findOwnerSegmentThrough(ownerB, point);
        if (preA && !(await ensureNoClosedLoopSegment(preA.id, stats))) {
            stats.warnings.push(`Crossing at ${fmtPoint(point)}: closed-loop segment ${preA.id} could not be split first. Join by hand.`);
            return;
        }
        if (preB && !(await ensureNoClosedLoopSegment(preB.id, stats))) {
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

        // Both lines share the exact same shape point, which WME cannot use
        // as a split point. Nudge B's point 0.3 m sideways.
        if (!r.ok) {
            const segB = await liveSegment(b.id);
            const original = (segB?.geometry?.coordinates || []).map(p => [Number(p[0]), Number(p[1])]);
            const k = original.findIndex((p, i) =>
                i > 0 && i < original.length - 1 && distanceM(p, point) <= BATCH.POINT_EPS_M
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

                const tryGeometry = async coords => {
                    try {
                        await segments.updateSegment({ segmentId: b.id, geometry: { type: 'LineString', coordinates: coords } });
                        return await attempt();
                    } catch (error) {
                        return { ok: false, reason: error?.message || String(error) };
                    }
                };

                for (const o of offsets) {
                    const shifted = original.map(p => p.slice());
                    shifted[k] = [V[0] + o[0] * 0.3 / m.x, V[1] + o[1] * 0.3 / m.y];
                    r = await tryGeometry(shifted);
                    if (r.ok) break;
                }

                if (!r.ok) r = await tryGeometry(original.filter((_, i) => i !== k));

                if (!r.ok) {
                    try {
                        await segments.updateSegment({ segmentId: b.id, geometry: { type: 'LineString', coordinates: original } });
                    } catch (e) { /* ignore */ }
                }
            }
        }

        if (!r.ok) {
            stats.warnings.push(`Crossing ${a.id}/${b.id} at ${fmtPoint(point)}: ${r.reason}`);
            return;
        }

        replaceCreatedSegmentId(ownerA, a.id, r.sourceSplits);
        replaceCreatedSegmentId(ownerB, b.id, r.targetSplits);

        // 3.9.2: write the shape of the four pieces back once so WME drops any
        // hidden duplicate vertex beside the new node (prevents warning 2006).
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
                await segments.updateSegment({ segmentId: pieceId, geometry: { type: 'LineString', coordinates: shape } });
            } catch (error) {
                log('Rewriting the shape after a crossing failed:', pieceId, error);
            }
        }
        stats.crossings++;
        await runLog.ok(`X crossing ${a.id} x ${b.id} at ${fmtPoint(point)} -> ${[...r.sourceSplits, ...r.targetSplits].join(',')}`);
    }

    // T: a line of endOwner ENDS at `point`, where a line of passOwner
    // passes through.
    async function batchTee(endOwner, passOwner, point, stats, memo) {
        if (endOwner && endOwner === passOwner) await splitLoopBeforeSelfJunction(endOwner, point, stats);

        const preEnd = await findOwnerSegmentEndingAt(endOwner, point);
        const prePass = await findOwnerSegmentThrough(passOwner, point);
        if (preEnd && !(await ensureNoClosedLoopSegment(preEnd.id, stats))) {
            stats.warnings.push(`T-junction at ${fmtPoint(point)}: closed-loop segment ${preEnd.id} could not be split first. Join by hand.`);
            return;
        }
        if (prePass && !(await ensureNoClosedLoopSegment(prePass.id, stats))) {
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
            // diagnostic: how far is the nearest end of this line from the node?
            let nearest = Infinity;
            for (const raw of endOwner?.segmentIds || []) {
                const seg = await liveSegment(raw);
                const c = seg?.geometry?.coordinates;
                if (!c || c.length < 2) continue;
                nearest = Math.min(nearest, distanceM(c[0], point), distanceM(c[c.length - 1], point));
            }
            stats.warnings.push(
                `T-junction end at ${fmtPoint(point)} could not be located (nearest end of that line is ${Number.isFinite(nearest) ? nearest.toFixed(1) + ' m' : 'unknown'}). Connect manually.`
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
            const r = await connectEndpointByOvershoot(ep, P, coords, pass.segment, near, memo);
            if (r.ok) {
                stats.tees++;
                await runLog.ok(`T junction ${end.id} -> ${pass.id} at ${fmtPoint(point)}${r.warning ? ` (${r.warning})` : ''}`);
                if (r.warning) stats.warnings.push(r.warning);
                return;
            }
            await runLog.fail(`T junction ${end.id} -> ${pass.id} at ${fmtPoint(point)}: ${r.reason}`);

            // e.g. "splitNode is null": the crossing fell on / next to a node
            // at the end of the through road. Retry as a node join.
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

            stats.warnings.push(`T-junction ${end.id} -> ${pass.id} at ${fmtPoint(point)}: ${r.reason}`);
            return;
        }

        // The through road is already split at this node: join node-to-node.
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
            await runLog.ok(`End join ${end.id} -> ${endHit.id} at ${fmtPoint(point)}${r.warning ? ` (${r.warning})` : ''}`);
            if (r.warning) stats.warnings.push(r.warning);
        } else {
            stats.warnings.push(`Junction ${end.id} -> ${endHit.id} at ${fmtPoint(point)}: ${r.reason}`);
        }
    }

    // End-to-end join: two new lines meet at their endpoints (such as a
    // closed loop or P-loop split into two open strokes).
    async function batchEndJoin(ownerA, ownerB, point, stats, memo) {
        if (!ownerA || !ownerB || ownerA === ownerB) return false;

        const preA = await findOwnerSegmentEndingAt(ownerA, point);
        const preB = await findOwnerSegmentEndingAt(ownerB, point, preA?.id);
        if (preA && !(await ensureNoClosedLoopSegment(preA.id, stats))) return false;
        if (preB && !(await ensureNoClosedLoopSegment(preB.id, stats))) return false;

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
            await runLog.ok(`End join ${endA.id} -> ${endB.id} at ${fmtPoint(point)}${r.warning ? ` (${r.warning})` : ''}`);
            if (r.warning) stats.warnings.push(r.warning);
            return true;
        }

        await runLog.fail(`End join ${endA.id} -> ${endB.id} at ${fmtPoint(point)}: ${r.reason}`);
        return false;
    }

    // Cut a line at `point` because the road properties change there.
    async function batchSplit(owner, point, stats) {
        const hit = await findOwnerSegmentThrough(owner, point);
        if (!hit) return;

        // WME may refuse a split exactly on an existing geometry point;
        // retry 0.3 m further along the road.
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
                    splitPoint: { type: 'Point', coordinates: splitAt }
                });
                const ids = (Array.isArray(result) ? result : [])
                    .map(x => (x && typeof x === 'object' ? x.id : x))
                    .map(Number)
                    .filter(Number.isFinite);
                if (ids.length) replaceCreatedSegmentId(owner, hit.id, ids);
                stats.splits++;
                return;
            } catch (error) {
                lastError = error;
            }
        }

        stats.warnings.push(`Split ${hit.id}: ${lastError?.message || lastError}`);
    }

    // Goes over every OSM node where drawn lines meet and makes the
    // junction: all the X's first, then the T's, then the property splits.
    async function runBatchJunctions(network, stats, memo) {
        const { strokes, edges, nodeCoord } = network;
        const passing = new Map(); // node id -> lines that run through it
        const ending = new Map();  // node id -> lines that end on it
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

        const nodeIds = new Set([...passing.keys(), ...ending.keys()]);

        // 1) X-crossings: two lines pass through the same OSM node
        for (const nid of nodeIds) {
            const pass = passing.get(nid) || [];
            if (pass.length < 2) continue;
            for (let i = 1; i < pass.length; i++) {
                if (pass[i].stroke === pass[0].stroke) continue;
                await batchCross(pass[0].stroke.owner, pass[i].stroke.owner, nodeCoord.get(nid), stats);
            }
        }

        // 2) T-junctions: a line ends on a node another line passes through
        for (const nid of nodeIds) {
            const pass = passing.get(nid) || [];
            const ends = ending.get(nid) || [];
            if (!pass.length || !ends.length) continue;
            for (const e of ends) {
                await batchTee(e.stroke.owner, pass[0].stroke.owner, nodeCoord.get(nid), stats, memo);
            }
        }

        // 3) property changes between two OSM ways on the same line
        for (const nid of nodeIds) {
            const pass = passing.get(nid) || [];
            if (pass.length !== 1 || (ending.get(nid) || []).length) continue;
            const p = pass[0];
            if (batchEdgeSignature(p.before, network) !== batchEdgeSignature(p.after, network)) {
                await batchSplit(p.stroke.owner, nodeCoord.get(nid), stats);
            }
        }

        // 4) end-to-end junctions: two new lines meet at their endpoints
        //    (e.g. a closed loop or P-loop split into two open strokes)
        const joinedEndNodes = new Set();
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

        // nodes where lines only meet end-to-end and could not be joined
        network.selfJoinPoints = [...nodeIds]
            .filter(nid => !joinedEndNodes.has(nid) && !(passing.get(nid) || []).length && (ending.get(nid) || []).length >= 2)
            .map(nid => nodeCoord.get(nid));
    }

    // Two cases the junction pass does not join. Say so, with the place,
    // instead of leaving them for the editor to stumble on.
    function reportUnjoinedPlaces(network, stats) {
        for (const stroke of network.strokes) {
            if (!stroke.owner) continue;
            const seen = new Set();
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

    // Until now createdWmeSegments has one owner per LINE (stroke). The
    // junctions are done, so store one owner per OSM WAY instead: each
    // segment goes to the way whose geometry is nearest to its midpoint.
    // Section 6 needs that to give every segment the tags of its own way.
    async function rekeyBatchOwners(network) {
        const perWay = new Map();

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

        const now = new Date().toISOString();
        for (const [osmId, ids] of perWay) {
            const way = network.ways.find(w => w.osmId === osmId);
            createdWmeSegments.set(osmId, {
                segmentId: ids[0],
                segmentIds: [...new Set(ids)],
                osmId,
                name: getOsmStreetName(way?.tags || {}),
                createdAt: now,
                propertiesApplied: false,
                batch: true,
                draftFingerprint: ''
            });
            if (way?.item) way.item.wmeCreatedSegmentId = ids[0];
        }
    }

    /* ---------------- 7h. existing WME roads ----------------
       Default (BATCH.TOUCH_EXISTING_ROADS = false, decision D4): the
       script only LISTS the free ends of new roads that lie beside an
       existing road (logOpenEndsNearExisting).
       When the editor ticks "Also join to existing roads",
       connectToExistingSafely() joins free ends and crossings cleanly
       without retyping or shortening existing segments.                 */

    // List every free end of a new road that lies near an existing WME
    // road, so the editor knows where to connect manually.
    async function logOpenEndsNearExisting(network, stats) {
        const all = await allSegments();
        const createdIds = getCreatedSegmentIdSet();
        const existing = all.filter(s => s?.geometry && !createdIds.has(Number(s.id)));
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
                        await runLog.add(`OPEN END WME ${seg.id} at ${fmtPoint(P)} -> existing ${best.id} (${best.d.toFixed(1)} m) — connect manually`);
                    }
                }
            }
        }

        // 3.10.2: the other way round. An EXISTING road whose dead end lies
        // on (or within EXISTING_DEAD_END_SNAP_M of) a new road.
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
                if (nodeId == null || !(await getNodeById(nodeId)) ||
                    (await getNodeConnectedSegmentIds(nodeId)).length !== 1) continue;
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
                        `Existing road ${t.id} has a dead end at ${fmtPoint(P)}, ${gap.toFixed(1)} m from a new road, ` +
                        'and is not joined to it. Drag that end onto the new road.'
                    );
                }
            }
        }

        stats.openEnds = count;
    }

    // (experimental) Free road ends: ends of new roads, and dead ends of
    // existing roads that lie beside a new road.
    async function collectDanglingEndpoints(all, createdIds) {
        const result = [];
        const createdBoxes = [];

        for (const entry of getCreatedEntries()) {
            for (const rawId of entry.value.segmentIds) {
                const seg = await liveSegment(rawId);
                if (!seg?.geometry || !(await segmentNodesLoaded(seg))) continue;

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
                if (!createdBoxes.some(b => boxesOverlap(b, box))) continue;
                if (!(await segmentNodesLoaded(seg))) continue;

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

    // (experimental) Join one free end to the nearest road within its
    // snap distance: to a node when one is close, otherwise as a T.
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

            if (!(await segmentNodesLoaded(target))) {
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
            mode = 'node';
        } else if (bestLine) {
            const n = bestLine.near;
            if (Math.min(n.distToStart, n.distToEnd) < TOPO.NODE_SNAP_M) {
                const atStart = n.distToStart <= n.distToEnd;
                const nid = segmentEndNodeId(bestLine.target, atStart);
                if (nid != null && nid !== ep.nodeId && !memo.skipNodes.has(nid)) {
                    bestNode = { distance: n.distance, nodeId: nid, targetId: Number(bestLine.target.id) };
                    mode = 'node';
                }
            } else {
                mode = 'line';
            }
        }

        if (!mode) return false;

        if (mode === 'node') {
            const result = await mergeNodesUsingWmeAction(ep.nodeId, bestNode.nodeId);
            if (result.ok) {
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
        const reportedUntracked = new Set();

        /*
         * What it does:
         *   Tracks negative-ID split halves created when splitting real existing
         *   WME roads during this connect pass.
         * Why it exists:
         *   WME assigns negative temporary IDs to both halves of a split
         *   existing segment, so ID sign alone cannot distinguish them from
         *   orphaned segments.
         * What problem it solves:
         *   Prevents the script from skipping remaining connections after the
         *   first split on an existing road (which previously left OPEN ENDs).
         */
        const existingSplitIds = new Set();
        const registerExistingSplits = (oldId, newIds) => {
            existingSplitIds.delete(Number(oldId));
            for (const raw of newIds || []) {
                const n = Number(raw);
                if (Number.isFinite(n)) existingSplitIds.add(n);
            }
        };

        const segmentMidPoint = s => {
            const c = s?.geometry?.coordinates;
            if (!Array.isArray(c) || !c.length) return null;
            return asLonLat(c[Math.floor(c.length / 2)]);
        };

        /*
         * What it does:
         *   Returns real persisted WME segments (positive IDs) plus tracked
         *   split halves of those existing roads (`existingSplitIds`). Warns
         *   once with coordinates (so the UI Show button works) for any
         *   untracked negative-ID segment.
         * Why it exists:
         *   Single source of truth for eligible existing-road targets.
         * What problem it solves:
         *   Allows multi-road junctions along a split existing road while
         *   excluding orphaned stubs and keeping log Show links clickable.
         */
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
                        const place = at ? ` at ${fmtPoint(at)}` : '';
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

        /*
         * What it does:
         *   Verifies that both end nodes of a segment are loaded and explicitly
         *   list that segment ID in their connected segment lists.
         * Why it exists:
         *   Pre-validates the node<->segment bidirectional link invariant before
         *   any splitSegment(), moveNode(), or addIntersection() action runs.
         * What problem it solves:
         *   Prevents compounding mutations onto already-desynced nodes that
         *   trigger HTTP 406 code 603 save failures.
         */
        const hasSyncedEndNodes = async seg => {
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

        // Angle between two lines near a point, 0..90 degrees.
        const angleAt = (lineA, lineB, at) => {
            const direction = line => {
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

        // Why this existing road must be left to the editor at this point
        // (rule 4). An empty text means it may be split there.
        const refusal = async (t, at, angle) => {
            const tc = t.geometry.coordinates;
            if (!(await segmentNodesLoaded(t))) {
                memo.unloaded.add(Number(t.id));
                return 'one of its ends is outside the loaded map';
            }
            if (!(await hasSyncedEndNodes(t))) {
                return `segment ${t.id} is not listed on one of its end nodes`;
            }
            if (t.junctionId != null) return 'it is part of a roundabout';
            if (Number.isFinite(userRank) && Number(t.lockRank ?? 0) > userRank) return 'it is locked above your rank';
            if (Math.min(distanceM(at, tc[0]), distanceM(at, tc[tc.length - 1])) < NODE_KEEP_M) {
                return `the meeting point is less than ${NODE_KEEP_M} m from a node that is already there (drag the new road onto that node)`;
            }
            if (angle < MIN_ANGLE_DEG) {
                return `the two roads meet at ${angle.toFixed(0)} degrees, which looks like the same road drawn twice`;
            }
            return '';
        };

        /* ----- 1. free ends ----- */

        const joinEnd = async ep => {
            const seg = await liveSegment(ep.segmentId);
            const coords = seg?.geometry?.coordinates || [];
            const line = coords.map(asLonLat).filter(Boolean);
            if (line.length < 2 || line.length !== coords.length || isGradeSeparated(seg)) return;
            if (!(await hasSyncedEndNodes(seg))) {
                const at = segmentMidPoint(seg);
                const place = at ? ` at ${fmtPoint(at)}` : '';
                stats.warnings.push(
                    `New road ${ep.segmentId}${place} was not joined: one of its end nodes does not list it. Check it by hand.`
                );
                return;
            }
            if (!(await ensureNoClosedLoopSegment(ep.segmentId, stats)) || !(await liveSegment(ep.segmentId))) return;
            if (!ep.atStart) line.reverse(); // line[0] is the free end

            const P = line[0];
            const A = line[1];
            const lastLeg = distanceM(P, A);
            if (lastLeg < 1) return;

            // A straight probe along the road's last leg: from `back` metres
            // before the end (never past the last shape point, so a cut
            // never removes a bend) to END_REACH_M beyond it.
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
                const tc = t.geometry.coordinates;
                for (let i = 0; i < tc.length - 1; i++) {
                    const hit = findLineIntersectionPoint(B, F, tc[i], tc[i + 1]);
                    if (!hit) continue;
                    // below zero: the new road runs past the existing road
                    const shift = hit.t * (back + END_REACH_M) - back;
                    if (!best || Math.abs(shift) < Math.abs(best.shift)) best = { t, at: hit.coordinates, shift };
                }
            }
            if (!best) return;

            const tc = best.t.geometry.coordinates;
            let why = lineLengthM(line) + Math.min(0, best.shift) < MIN_LEFT_M
                ? `less than ${MIN_LEFT_M} m of the new road would be left`
                : await refusal(best.t, best.at, angleAt([B, F], tc, best.at));

            if (!why) {
                const otherContacts = strayContacts(coords, tc).filter(c => distanceM(c, best.at) > JUNCTION_ZONE_M);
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
                const r = near
                    ? await connectEndpointByOvershoot(ep, P, coords, best.t, near, memo, existingSplitIds)
                    : { ok: false, reason: 'no point found on the existing road' };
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

        // One end at a time, looked up again after every junction, because
        // a junction gives the joined segment a new id. An end is tried once.
        const tried = new Set();
        for (let guard = 0; guard < 1000; guard++) {
            let ep = null;
            search:
            for (const entry of getCreatedEntries()) {
                if (!entry.value.batch) continue;
                for (const raw of entry.value.segmentIds) {
                    const seg = await liveSegment(raw);
                    if (!seg?.geometry || !(await segmentNodesLoaded(seg))) continue;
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

        /* ----- 1b. the dead end of an EXISTING road lies on a new road ----- */

        const triedOld = new Set();
        for (let guard = 0; guard < 500; guard++) {
            const ours = [];
            for (const id of getCreatedSegmentIdSet()) {
                const s = await liveSegment(id);
                if (s?.geometry?.coordinates?.length >= 2 && (await segmentNodesLoaded(s)) && !isGradeSeparated(s)) {
                    ours.push({ s, box: expandBox(geometryBounds(s.geometry), EXISTING_END_GAP_M + 1) });
                }
            }

            let job = null;
            lookup:
            for (const t of await existingNow()) {
                const tc = t.geometry.coordinates;
                for (const atStart of [true, false]) {
                    const nodeId = segmentEndNodeId(t, atStart);
                    if (nodeId == null || triedOld.has(nodeId) || !(await getNodeById(nodeId)) ||
                        (await getNodeConnectedSegmentIds(nodeId)).length !== 1) continue;
                    const P = asLonLat(atStart ? tc[0] : tc[tc.length - 1]);
                    if (!P) continue;
                    for (const o of ours) {
                        if (!o.box || P[0] < o.box.minX || P[0] > o.box.maxX || P[1] < o.box.minY || P[1] > o.box.maxY) continue;
                        const near = nearestPointOnLine(P, o.s.geometry.coordinates);
                        if (!near || near.distance > EXISTING_END_GAP_M) continue;
                        job = { t, tc, atStart, nodeId, P, s: o.s, near };
                        break lookup;
                    }
                }
            }
            if (!job) break;
            triedOld.add(job.nodeId);

            const { t, tc, atStart, nodeId, P, s, near } = job;
            const A = asLonLat(atStart ? tc[1] : tc[tc.length - 2]);
            let why = '';
            if (!(await segmentNodesLoaded(t))) why = 'one of its ends is outside the loaded map';
            else if (!(await hasSyncedEndNodes(t))) why = `segment ${t.id} is not listed on one of its end nodes`;
            else if (!(await hasSyncedEndNodes(s))) why = `new segment ${s.id} is not listed on one of its end nodes`;
            else if (t.junctionId != null) why = 'it is part of a roundabout';
            else if (Number.isFinite(userRank) && Number(t.lockRank ?? 0) > userRank) why = 'it is locked above your rank';
            else if (Math.min(near.distToStart, near.distToEnd) < NODE_KEEP_M) {
                why = `it meets the new road less than ${NODE_KEEP_M} m from one of that road's nodes (drag the end onto that node)`;
            } else if (!A || distanceM(A, P) < 1) why = 'its last leg is too short to work with';
            else if (angleAt([A, P], s.geometry.coordinates, near.coordinates) < MIN_ANGLE_DEG) {
                why = 'the two roads meet at a very flat angle';
            }

            if (!why) {
                const r = await connectEndpointByOvershoot(
                    { segmentId: Number(t.id), nodeId, atStart, owner: null }, P, tc, s, near, memo, existingSplitIds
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

        /* ----- 2. a new road crosses an existing road in its middle ----- */

        const leftAlone = new Set(); // crossings already reported, by place
        for (let pass = 0; pass < TOPO.MAX_ITERATIONS; pass++) {
            const existing = await existingNow();
            let changed = false;

            outer:
            for (const entry of getCreatedEntries()) {
                if (!entry.value.batch) continue;
                for (const rawId of [...entry.value.segmentIds]) {
                    const sid = Number(rawId);
                    const s = await liveSegment(sid);
                    if (!s?.geometry || !(await segmentNodesLoaded(s)) || isGradeSeparated(s)) continue;
                    const sBox = geometryBounds(s.geometry);

                    for (const t of existing) {
                        if (!boxesOverlap(sBox, geometryBounds(t.geometry))) continue;
                        const cross = findInteriorCrossing(s.geometry, t.geometry, 0.05);
                        if (!cross) continue;
                        const place = fmtPoint(cross.coordinates);
                        if (leftAlone.has(place)) continue;

                        if (!(await hasSyncedEndNodes(s)) || !(await hasSyncedEndNodes(t))) {
                            leftAlone.add(place);
                            stats.warnings.push(
                                `A new road crosses existing road ${t.id} at ${place} and was skipped because an end node does not list its segment. Make that junction by hand.`
                            );
                            continue;
                        }

                        // If the new road is a closed loop (from === to), split it in its middle first.
                        if (!(await ensureNoClosedLoopSegment(sid, stats))) {
                            leftAlone.add(place);
                            stats.warnings.push(
                                `A closed-loop new road crosses existing road ${t.id} at ${place} and could not be split first. Make that junction by hand.`
                            );
                            continue;
                        }
                        if (!(await liveSegment(sid))) {
                            changed = true;
                            break outer; // sid was just split into two pieces; restart scan
                        }

                        // If the new road meets this existing road in more than one place,
                        // split ONLY the new road midway between the two contacts (never touching the existing road).
                        const [sc, tc] = await Promise.all([segmentCoords(sid), segmentCoords(t.id)]);
                        const otherContacts = strayContacts(sc, tc).filter(c => distanceM(c, cross.coordinates) > JUNCTION_ZONE_M);
                        if (otherContacts.length) {
                            const other = otherContacts[0];
                            const gap = alongGap(sc, cross.coordinates, other);
                            const cut = gap >= MIN_SEPARATE_GAP_M ? await splitBetween(sid, sc, cross.coordinates, other) : null;
                            if (cut) {
                                stats.loopSplits = (stats.loopSplits || 0) + 1;
                                await runLog.ok(`Node added at ${fmtPoint(cut)}: new road ${sid} meets existing road ${t.id} at ${place} and ${fmtPoint(other)}`);
                                changed = true;
                                break outer; // restart scan with the two separated halves
                            }
                            leftAlone.add(place);
                            stats.warnings.push(
                                `A new road crosses existing road ${t.id} at ${place} and ${fmtPoint(other)} and could not be separated. Make that junction by hand.`
                            );
                            continue;
                        }

                        // the same crossing, but only when it is clear of the
                        // nodes at the ends of both roads
                        const clear = findInteriorCrossing(s.geometry, t.geometry, NODE_KEEP_M);
                        const why = !clear
                            ? `the crossing is less than ${NODE_KEEP_M} m from the end of one of the two roads`
                            : await refusal(t, clear.coordinates, angleAt(s.geometry.coordinates, t.geometry.coordinates, clear.coordinates));
                        const r = why
                            ? { ok: false, reason: why }
                            : await addIntersectionPreservingRoadTypes(sid, Number(t.id), Number(s.roadType), Number(t.roadType));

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
                            stats.warnings.push(`Road type restore failed: ${r.restoreFailures.join(' | ')}`);
                        }
                        changed = true;
                        break outer; // ids changed: read everything again
                    }
                }
            }

            if (!changed) break;
        }

        /* ----- 2b. shape points left right beside the new junctions ----- */

        {
            const createdIds = getCreatedSegmentIdSet();
            const joinsNew = async nodeId => {
                const ids = await getNodeConnectedSegmentIds(nodeId);
                return ids.some(id => createdIds.has(id));
            };

            for (const t of await existingNow()) {
                const tid = Number(t.id);
                const tc = t.geometry.coordinates.map(asLonLat);
                if (tc.length < 3 || tc.some(p => !p)) continue;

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
                const kept = tc.filter((p, i) =>
                    i === 0 || i === tc.length - 1 ||
                    !((atStart && distanceM(p, first) < OLD_POINT_CLEAR_M) ||
                        (atEnd && distanceM(p, last) < OLD_POINT_CLEAR_M))
                );
                if (kept.length < 2 || kept.length === tc.length) continue;

                const where = fmtPoint(atStart && distanceM(tc[1], first) < OLD_POINT_CLEAR_M ? first : last);
                try {
                    await wmeSegments().updateSegment({
                        segmentId: tid,
                        geometry: { type: 'LineString', coordinates: kept }
                    });
                    await runLog.ok(`Existing road ${tid}: ${tc.length - kept.length} shape point(s) left beside the new junction at ${where} removed`);
                } catch (error) {
                    stats.warnings.push(
                        `Existing road ${tid}: a shape point right beside the new junction at ${where} could not be removed ` +
                        `(${error?.message || error}). Remove it by hand.`
                    );
                }
            }
        }

        /* ----- 3. what is still open ----- */

        for (const point of network.selfJoinPoints || []) {
            stats.warnings.push(
                `Two new road ends meet at ${fmtPoint(point)} and are not joined. Drag one end onto the other.`
            );
        }
        await logOpenEndsNearExisting(network, stats);
    }

    // 3.10.0: the three functions below are NOT CALLED any more;
    // connectToExistingSafely() above replaced them. Kept for reference.
    async function batchConnectToExisting(network, stats, memo) {
        const selfJoinPoints = network.selfJoinPoints || [];

        // 1) a new road crosses an existing WME road
        for (let pass = 0; pass < TOPO.MAX_ITERATIONS; pass++) {
            const all = await allSegments();
            const createdIds = getCreatedSegmentIdSet();
            const existing = all.filter(s => s?.geometry && !createdIds.has(Number(s.id)));
            let changed = false;

            outer:
            for (const entry of getCreatedEntries()) {
                if (!entry.value.batch) continue;
                for (const rawId of [...entry.value.segmentIds]) {
                    const sid = Number(rawId);
                    const s = await liveSegment(sid);
                    if (!s?.geometry || !(await segmentNodesLoaded(s)) || isGradeSeparated(s)) continue;
                    const sBox = geometryBounds(s.geometry);

                    for (const t of existing) {
                        const tid = Number(t.id);
                        const key = `${sid}|${tid}`;
                        if (memo.failed.has(key)) continue;
                        if (!boxesOverlap(sBox, geometryBounds(t.geometry))) continue;
                        if (!findInteriorCrossing(s.geometry, t.geometry, TOPO.CROSS_END_MARGIN_M)) continue;

                        if (!(await segmentNodesLoaded(t))) {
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

        // 2) free road ends
        for (let pass = 0; pass < TOPO.MAX_ITERATIONS; pass++) {
            const all = await allSegments();
            const createdIds = getCreatedSegmentIdSet();
            const existing = all.filter(s => !createdIds.has(Number(s?.id)));
            const created = all.filter(s => createdIds.has(Number(s?.id)));

            const endpoints = (await collectDanglingEndpoints(all, createdIds))
                .filter(ep => !memo.skipNodes.has(ep.nodeId) && (!ep.owner || ep.owner.batch));

            const failedBefore = memo.failed.size;
            let changed = false;

            for (const ep of endpoints) {
                let targets = all;
                if (ep.owner) {
                    const seg = await liveSegment(ep.segmentId);
                    const c = seg?.geometry?.coordinates || [];
                    const P = c.length ? (ep.atStart ? c[0] : c[c.length - 1]) : null;
                    const selfJoin = P && selfJoinPoints.some(pt => distanceM(pt, P) <= BATCH.POINT_EPS_M);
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

// ████████████████████████  SECTION 8 — BUILD  ████████████████████████

    /* ================================================================
       SECTION 8 — BUILD: the "Draw" button

       PURPOSE   buildMissingRoads() decides WHAT to draw for each
                 missing road, then runs the steps of Sections 7 and 6
                 in order, checks the result and writes the run log.
       USES      Sections 1 to 7, Section 10 (updateStatus, render).
       USED BY   Section 10 (the Draw button; the result panel; the
                 "Copy run log" button reads runLog).

       WHAT IS DRAWN FOR EACH ROAD (decisions D10, D12, D13)
         1. less than 20 m inside the area ........ left out
         2. inside part already in WME ............ left out
         3. otherwise the WHOLE road is drawn, also outside the area,
            except that
              - when a road runs past the edge of the screen, the editor
                chooses whether to draw it in full (default), cut it at
                the screen edge, or skip it;
              - if its outside part is already in WME, it is cut at the
                edge of the area instead.
         The same tests ran during the scan; they run again here
         because the map may have changed since (an earlier build, an
         undo, the editor moving the map).

       THE STEPS            see "THE FLOW" in the guide at the top.

       THE CHECKS AFTERWARDS
         auditTopology        every segment must be listed by its end
                              nodes and the other way round. Run before
                              and after; only NEW problems count.
         repairBroken...      a new segment with a broken node link is
                              deleted (decision D14).
         auditCreatedGeometry a segment end must sit on its node, no
                              collapsed or zero-length segments. Only
                              reported, never changed.
         startEditTracking    counts edits that touched existing
                              (positive-id) objects, to prove in the log
                              that existing roads were left alone.

       stats   one object collects every count and message of a run:
               created, crossings, tees, splits, loopSplits,
               intersections, endpointConnections, nearMissIntersections,
               propertiesFailed, openEnds, cutAtScreen, skipped[],
               saveBlockers[], warnings[]. Section 10 shows it.
       memo    { failed, unloaded, skipNodes }: what Section 7 should
               not try again in this run.

       CHANGES TO THIS SECTION
         3.8.0   created by the restructure (code unchanged; the run log
                 heading no longer prints an engine number).
         3.8.1   cleanCreatedGeometry(): duplicate shape points are
                 removed from every new segment before the checks. WME
                 refused the save with "Segment is too short (might be
                 a point)" when a piece left by a crossing kept the old
                 shape point right on top of its new end node.
         3.14.0  replaced the plain off-screen warning with a 3-way choice
                 (draw full road by default, clip at screen edge, or skip).
         3.16.0  migrated runLog, topology/geometry audits,
                 cleanCreatedGeometry(), and buildMissingRoads() to
                 async/await for WME SDK { mode: 'async' }.
       ================================================================ */

    /* ---------------- run log (the editor can copy it) ---------------- */

    const runLog = {
        lines: [],
        startedAt: null,
        async start(title) {
            this.lines = [];
            this.startedAt = Date.now();
            const wmeVer = await safeAsyncCall(() => sdk.getWMEVersion(), '?');
            await this.add(`=== ${title} ===`);
            await this.add(`${SCRIPT_NAME} ${SCRIPT_VERSION} | WME ${wmeVer} | ${new Date().toISOString()}`);
        },
        async add(text) {
            const t = this.startedAt ? `+${((Date.now() - this.startedAt) / 1000).toFixed(1)}s` : '';
            this.lines.push(`${t} ${text}`.trim());

            // What it does: Runs auditTopology() after every OK / FAIL / WARN log line
            // and appends any newly introduced node-link discrepancy right below it.
            // Why it exists: Pinpoints the exact step that breaks a node-segment link
            // instead of only discovering it at the end of the batch run.
            // What problem it solves: Awaits async auditTopology() under { mode: 'async' }
            // while keeping synchronous line ordering intact.
            if (this.lines.length === 1) this.seenIssues = new Set();
            if (this.auditEachStep !== false && batchRunning && sdk && !this.auditing &&
                /^(OK|FAIL|WARN)\b/.test(text)) {
                this.auditing = true;
                try {
                    for (const issue of await auditTopology()) {
                        if (this.seenIssues.has(issue)) continue;
                        this.seenIssues.add(issue);
                        this.lines.push(`      ^ first seen after the step above: ${issue}`);
                    }
                } catch (error) {
                    /* diagnostics only */
                } finally {
                    this.auditing = false;
                }
            }
        },
        async ok(text) { await this.add(`OK   ${text}`); },
        async warn(text) { await this.add(`WARN ${text}`); },
        async fail(text) { await this.add(`FAIL ${text}`); },
        text() { return this.lines.join('\n'); }
    };

    /* ---------------- topology audit (finds "node not connected" issues) ---------------- */

    /**
     * What it does:
     *   Verifies bidirectional consistency between every live segment's end
     *   nodes (fromNodeId, toNodeId) and each loaded node's connectedSegmentIds.
     * Why it exists:
     *   Detects orphaned or one-sided node links before WME Save rejects them.
     * What problem it solves:
     *   Awaits async allSegments(), getNodeById(), Nodes.getAll(), and
     *   liveSegment() under WME SDK { mode: 'async' }.
     */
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
                    issues.push(`segment ${sid}: ${atStart ? 'from' : 'to'} node id is null`);
                    continue;
                }
                const node = await getNodeById(nid);
                if (!node) continue; // outside loaded area, normal
                const connected = (node.connectedSegmentIds || []).map(Number);
                if (!connected.includes(sid)) {
                    issues.push(`node ${nid} does not list segment ${sid} (${atStart ? 'from' : 'to'})`);
                }
            }
        }

        const allNodes = (await safeAsyncCall(() => nodes.getAll(), [])) || [];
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

    // Writes the audit to the run log and returns the issues that were
    // not there in the baseline (the audit taken before the run).
    async function logAudit(label, issues, baseline) {
        const base = new Set(baseline || []);
        const fresh = issues.filter(i => !base.has(i));
        await runLog.add(`Audit ${label}: ${issues.length} inconsistencies${baseline ? ` (${fresh.length} new since start)` : ''}`);
        for (const item of (baseline ? fresh : issues).slice(0, 25)) {
            await runLog.add(`  AUDIT ${item}`);
        }
        return fresh;
    }

    /**
     * What it does:
     *   Finds any newly created segment flagged with a broken node link in
     *   `freshIssues`, logs diagnostic node connections, and deletes the broken
     *   segment via wmeSegments().deleteSegment().
     * Why it exists:
     *   Prevents a single damaged new segment from blocking Save for the rest of
     *   the batch (decision D14).
     * What problem it solves:
     *   Awaits async liveSegment(), getNodeConnectedSegmentIds(), Nodes.getAll(),
     *   and deleteSegment() under WME SDK { mode: 'async' }.
     */
    async function repairBrokenNewSegments(freshIssues, stats) {
        const createdIds = getCreatedSegmentIdSet();
        const broken = new Set();
        for (const issue of freshIssues) {
            const m = issue.match(/segment (-?\d+)/);
            const sid = m ? Number(m[1]) : NaN;
            if (Number.isFinite(sid) && createdIds.has(sid)) broken.add(sid);
        }

        const allNodes = broken.size
            ? ((await safeAsyncCall(() => sdk.DataModel.Nodes.getAll(), [])) || [])
            : [];

        for (const sid of broken) {
            const seg = await liveSegment(sid);
            const c = seg?.geometry?.coordinates || [];
            const where = c.length ? `${fmtPoint(c[0])} -> ${fmtPoint(c[c.length - 1])}` : '?';

            for (const atStart of [true, false]) {
                const nid = segmentEndNodeId(seg, atStart);
                const end = c.length ? asLonLat(atStart ? c[0] : c[c.length - 1]) : null;
                const listed = await getNodeConnectedSegmentIds(nid);
                await runLog.add(`  BROKEN ${sid} ${atStart ? 'from' : 'to'} node ${nid} at ${fmtPoint(end)} | that node lists: ${listed.join(', ') || 'nothing'}`);
                for (const other of listed) {
                    const o = await liveSegment(other);
                    await runLog.add(`    listed ${other}: nodes ${segmentEndNodeId(o, true)} -> ${segmentEndNodeId(o, false)}, ${lineLengthM(o?.geometry?.coordinates).toFixed(1)} m`);
                }
                for (const node of allNodes) {
                    const d = distanceM(node?.geometry?.coordinates, end);
                    if (Number(node?.id) === nid || !(d < 3)) continue;
                    await runLog.add(`    other node ${node.id}, ${d.toFixed(2)} m away, lists: ${(node.connectedSegmentIds || []).join(', ') || 'nothing'}`);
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

    /**
     * What it does:
     *   Inspects all script-created segments for geometric save blockers:
     *   fewer than 2 points, self-looping endpoints, length < SHORT_SEGMENT_M,
     *   unloaded end nodes, endpoint-to-node drift >= NODE_GAP_PROBLEM_M, or
     *   zero-length legs.
     * Why it exists:
     *   Surfaces exact save-blocking geometry defects in the UI before the
     *   editor clicks Save in WME.
     * What problem it solves:
     *   Awaits async liveSegment() and getNodeById() under WME SDK { mode: 'async' }.
     */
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
                const side = atStart ? 'start' : 'end';
                if (nid == null) continue; // reported by the topology audit

                const node = await getNodeById(nid);
                if (!node) {
                    issues.push(`segment ${sid}: ${side} node ${nid} is not in the data model (${fmtPoint(end)})`);
                    continue;
                }
                const gap = distanceM(node.geometry?.coordinates, end);
                if (Number.isFinite(gap) && gap > largestGap) largestGap = gap;
                if (!(gap < NODE_GAP_PROBLEM_M)) {
                    issues.push(`segment ${sid}: ${side} is ${Number.isFinite(gap) ? gap.toFixed(2) + ' m' : 'an unknown distance'} away from its node ${nid} (${fmtPoint(end)})`);
                }
            }

            for (let i = 1; i < c.length; i++) {
                if (distanceM(c[i - 1], c[i]) < 0.01) {
                    issues.push(`segment ${sid}: zero-length leg at ${fmtPoint(c[i])}`);
                    break;
                }
            }

            if (c.length > 2 &&
                (distanceM(c[0], c[1]) < 0.5 || distanceM(c[c.length - 1], c[c.length - 2]) < 0.5)) {
                closeShapePoints++;
            }
        }

        return { issues, closeShapePoints, largestGap };
    }

    // Listens to WME's edit events during a run and notes every edit that
    // touched an existing (positive-id) object. stop() writes the count
    // to the run log.
    function startEditTracking() {
        const events = sdk?.Events;
        const seen = [];
        let handler = null;
        try {
            handler = payload => {
                try {
                    const objects = Array.isArray(payload?.affectedObjects) ? payload.affectedObjects : [];
                    const existing = objects.filter(o => Number(o?.objectId) > 0);
                    if (existing.length) seen.push(JSON.stringify(existing).slice(0, 300));
                } catch (e) { /* ignore */ }
            };
            events?.on?.({ eventName: 'wme-after-edit', eventHandler: handler });
        } catch (error) {
            void runLog.add(`Edit tracking unavailable: ${error?.message || error}`);
        }
        return {
            async stop() {
                try { events?.off?.({ eventName: 'wme-after-edit', eventHandler: handler }); } catch (e) { /* ignore */ }
                await runLog.add(`Edits that touched existing (positive-id) objects: ${seen.length}`);
                for (const t of seen.slice(0, 15)) {
                    await runLog.add(`  EDIT ${t}`);
                }
            }
        };
    }

    /* ---------------- clean-up before the checks ---------------- */

    /**
     * What it does:
     *   Removes duplicate vertices and interior vertices within NODE_CLEAR_M of
     *   either end on every script-created segment whose end nodes list it,
     *   while snapping endpoints onto their end nodes.
     * Why it exists:
     *   Strips residual shape points left beside newly created junction nodes.
     * What problem it solves:
     *   Prevents "Segment is too short (might be a point)" save errors and
     *   warning 2006 without detaching broken segments onto new nodes.
     */
    async function cleanCreatedGeometry() {
        let cleaned = 0;
        for (const id of getCreatedSegmentIdSet()) {
            const seg = await liveSegment(id);
            const before = await segmentCoords(id);
            if (!seg || before.length < 3) continue;

            // Leave a segment alone when one of its end nodes does not list it
            // (a broken link handled by repairBrokenNewSegments). Writing its
            // shape would make WME hang that end on a brand-new node.
            const [fromConn, toConn] = await Promise.all([
                getNodeConnectedSegmentIds(segmentEndNodeId(seg, true)),
                getNodeConnectedSegmentIds(segmentEndNodeId(seg, false))
            ]);
            if (!fromConn.includes(Number(id)) || !toConn.includes(Number(id))) continue;

            const tidy = cleanLineCoords(before);
            const first = tidy[0];
            const last = tidy[tidy.length - 1];
            const wanted = tidy.filter((p, i) =>
                i === 0 || i === tidy.length - 1 ||
                (distanceM(p, first) >= NODE_CLEAR_M && distanceM(p, last) >= NODE_CLEAR_M)
            );
            if (wanted.length < 2 || wanted.length === before.length) continue;

            const onNodes = wanted.map(p => p.slice());
            const [fromNode, toNode] = await Promise.all([
                getNodeById(segmentEndNodeId(seg, true)),
                getNodeById(segmentEndNodeId(seg, false))
            ]);
            const from = asLonLat(fromNode?.geometry?.coordinates);
            const to = asLonLat(toNode?.geometry?.coordinates);
            if (from) onNodes[0] = from;
            if (to) onNodes[onNodes.length - 1] = to;

            let how = '';
            let error = null;
            for (const [label, coords] of [['as read', wanted], ['end points taken from the nodes', onNodes]]) {
                try {
                    await wmeSegments().updateSegment({ segmentId: id, geometry: { type: 'LineString', coordinates: coords } });
                    const after = await segmentCoords(id);
                    if (after.length < before.length) {
                        how = label;
                        break;
                    }
                    error = new Error('WME accepted the call but kept the old shape');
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
                    `Clean ${id} refused: ${error?.message || error} | ${before.length} points, ${wanted.length} wanted | ` +
                    `shape: ${before.slice(0, 12).map(p => `${p[1].toFixed(7)},${p[0].toFixed(7)}`).join(' ; ')}`
                );
            }
        }
        return cleaned;
    }

    /* ---------------- the build ---------------- */

    /**
     * What it does:
     *   Orchestrates the full batch build pipeline: filters and clips queued OSM
     *   ways, builds chained strokes, creates WME segments, connects internal
     *   X/T/property/loop junctions, optionally joins to existing roads, applies
     *   road properties and addresses, and runs topology/geometry audits.
     * Why it exists:
     *   Main execution workflow triggered by the "Draw" button in Section 10.
     * What problem it solves:
     *   Awaits all async WME SDK { mode: 'async' } operations sequentially so
     *   W.model.actionManager history remains valid and saveable.
     */
    async function buildMissingRoads() {
        if (batchRunning) return;
        if (!sdk || !comparisonData || !selectedBounds || !selectedRing) return;

        const items = getBuildQueue();
        if (!items.length) return;

        ui.buildBlock = '';
        if (!(await areaIsOnScreen())) {
            ui.buildBlock = OFF_SCREEN_MESSAGE;
            render();
            return;
        }

        // When roads run past the edge of the screen, show a 3-way choice box
        // once (default: 'full' — draw the entire road past the screen edge),
        // then proceed with the chosen option on confirmation.
        const extent = ui.extentCheck ? await mapExtent() : null;
        const offScreen = extent ? items.filter(item => roadRunsOffScreen(item.osm, extent)).length : 0;
        if (offScreen && !ui.offScreenAsked) {
            ui.offScreenAsked = true;
            ui.offScreenCount = offScreen;
            ui.offScreenMode = 'full';
            render();
            return;
        }
        const offScreenMode = offScreen ? (ui.offScreenMode || 'full') : 'full';
        ui.offScreenAsked = false;
        ui.offScreenCount = 0;

        batchRunning = true;
        ui.result = null;
        updateStatus('Preparing...');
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
        const memo = { failed: new Set(), unloaded: new Set(), skipNodes: new Set() };
        const skip = (item, reason) => {
            stats.skipped.push(`${item.osm.osmId} (${reason})`);
            skippedOsmIds.add(String(item.osm.osmId));
        };
        const percent = share => `${Math.round(share * 100)}%`;
        const measured = async pieces => {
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
        const sumLength = infos => infos.reduce((sum, info) => sum + info.length, 0);
        const sumCovered = infos => infos.reduce((sum, info) => sum + info.coverage * info.length, 0);

        await runLog.start('Batch build');
        await runLog.add(`Roads to build: ${items.length} | touch existing roads: ${BATCH.TOUCH_EXISTING_ROADS ? 'yes' : 'NO'}`);
        await runLog.add(ui.scanInfo
            ? `Scan: OpenStreetMap answered in ${ui.scanInfo.seconds}s from ${ui.scanInfo.host}`
            : 'Scan: no timing recorded');
        await runLog.add(
            `Marked area: S ${bounds.south.toFixed(6)} W ${bounds.west.toFixed(6)} N ${bounds.north.toFixed(6)} E ${bounds.east.toFixed(6)} | ` +
            (selectedIsBox ? 'box' : `free shape, ${ring.length} corners`)
        );
        if (!selectedIsBox) {
            await runLog.add(`Shape corners: ${ring.map(c => `${c[1].toFixed(6)},${c[0].toFixed(6)}`).join(' | ')}`);
        }
        await runLog.add(extent
            ? `Screen:      S ${extent.south.toFixed(6)} W ${extent.west.toFixed(6)} N ${extent.north.toFixed(6)} E ${extent.east.toFixed(6)} | roads running off screen: ${offScreen} (mode: ${offScreenMode})`
            : 'Screen: extent not available, roads are not limited to the screen');

        const unsavedBefore = await safeAsyncCall(() => sdk.Editing.getUnsavedChangesCount(), '?');
        const centerStr = await safeAsyncCall(async () => {
            const c = await sdk.Map.getMapCenter();
            return `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`;
        }, '?');
        const zoomStr = await safeAsyncCall(() => sdk.Map.getZoomLevel(), '?');
        await runLog.add(`Unsaved WME edits before run: ${unsavedBefore}`);
        await runLog.add(`Map center: ${centerStr} zoom ${zoomStr}`);

        await runLog.add(`--- scan decisions: ${(comparisonData.report || []).length} OpenStreetMap roads read (footways, paths and steps are never read) ---`);
        for (const line of comparisonData.report || []) {
            await runLog.add(`  SCAN ${line}`);
        }

        const baselineAudit = await auditTopology();
        await logAudit('before run', baselineAudit);
        const tracker = startEditTracking();

        // mirror every warning into the log as it is pushed
        const warnPush = stats.warnings.push.bind(stats.warnings);
        stats.warnings.push = (...args) => {
            args.forEach(w => { void runLog.warn(w); });
            return warnPush(...args);
        };

        try {
            existingLegIndexCache = null; // compare against the roads WME has right now
            const ways = [];
            const drawnItems = new Set();

            /* ----- a. decide what part of each road to draw ----- */
            for (const item of items) {
                const road = item.osm;
                const osmId = String(road.osmId);
                const tags = road.tags || {};
                const name = getOsmStreetName(tags) || '-';

                if (!Array.isArray(road.coords) || !Array.isArray(road.nodeIds) || road.coords.length < 2) {
                    skip(item, 'no geometry');
                    await runLog.warn(`Skip OSM ${osmId}: no geometry`);
                    continue;
                }
                if (road.nodeIds[0] === road.nodeIds[road.nodeIds.length - 1]) {
                    skip(item, 'closed loop / roundabout: use the WME roundabout tool');
                    await runLog.warn(`Skip OSM ${osmId}: closed loop`);
                    continue;
                }

                // 1) does the road belong to the area?
                const area = measureRoadInArea(road, ring);
                if (!area.belongs) {
                    skip(item, `only ${area.insideLength.toFixed(0)} m inside the marked area`);
                    await runLog.warn(`Skip OSM ${osmId}: only ${area.insideLength.toFixed(0)} m of ${area.fullLength.toFixed(0)} m inside the marked area`);
                    continue;
                }

                // 2) is its inside part already in WME?
                const insideInfo = await measured(area.pieces);
                const insideCovered = sumCovered(insideInfo);
                const insideShare = area.insideLength > 0 ? insideCovered / area.insideLength : 0;

                if (insideShare >= 0.5) {
                    skip(item, `already in WME: ${percent(insideShare)}`);
                    await runLog.warn(`Skip OSM ${osmId}: inside part already in WME ${percent(insideShare)}`);
                    continue;
                }

                // 3) what to draw
                let chosen = insideInfo; // fallback: the inside part, cut at the area edge
                let note = '';

                if (!area.entire) {
                    const offScreenRoad = roadRunsOffScreen(road, extent);
                    if (offScreenRoad && offScreenMode === 'skip') {
                        skip(item, 'runs past the edge of the screen');
                        await runLog.warn(`Skip OSM ${osmId}: runs past the edge of the screen`);
                        continue;
                    }

                    // the road as far as chosen: whole road (default), or clipped to the screen edge
                    let reach = [{ nodeIds: road.nodeIds, coords: road.coords }];
                    if (offScreenRoad && offScreenMode === 'clip') {
                        reach = clipWayToBounds(
                            { osmId: `${osmId}:screen`, nodeIds: road.nodeIds, coords: road.coords },
                            extent
                        ).filter(piece => clipWayToRing(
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
                        if (offScreenRoad && offScreenMode === 'clip') {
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
                    skip(item, 'nothing left to draw');
                    await runLog.warn(`Skip OSM ${osmId}: nothing left to draw`);
                    continue;
                }

                // a way cut into several pieces: "id", "id~2", "id~3"...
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
                        `Way OSM ${way.osmId} "${name}" highway=${tags.highway || '-'} ` +
                        `nodes=${way.nodeIds.length} len=${lineLengthM(way.coords).toFixed(0)}m${note}`
                    );
                }
                drawnItems.add(osmId);
            }

            if (!ways.length) throw new Error('Nothing is left to draw: every road was skipped.');

            /* ----- b. roads -> lines ----- */
            const network = buildBatchNetwork(ways, stats.warnings);
            await runLog.add(`Network: ${network.edges.length} edges, ${network.strokes.length} lines`);
            for (const s of network.strokes) {
                await runLog.add(`  line ${s.index + 1}: ${s.list.map(i => `${network.ways[network.edges[i.edge].wayIndex].osmId}${i.reversed ? '(r)' : ''}`).join(' > ')} | ${s.coords.length} pts`);
            }

            updateStatus(`Drawing <b>${network.strokes.length}</b> road lines for <b>${drawnItems.size}</b> OSM roads...`);
            await sleep(0);

            /* ----- c. draw every line as one segment ----- */
            const stamp = Date.now();
            for (const stroke of network.strokes) {
                try {
                    const createdId = await wmeSegments().addSegment({
                        geometry: { type: 'LineString', coordinates: cleanLineCoords(stroke.coords) },
                        roadType: BATCH.BASE_ROAD_TYPE
                    });
                    const id = Number(createdId);
                    if (!Number.isFinite(id)) throw new Error('WME returned no segment id.');
                    stroke.key = `batch-${stamp}-${stroke.index}`;
                    stroke.owner = {
                        segmentId: id,
                        segmentIds: [id],
                        osmId: null,
                        batch: true,
                        createdAt: new Date().toISOString(),
                        propertiesApplied: false
                    };
                    createdWmeSegments.set(stroke.key, stroke.owner);
                    stats.created++;
                    await runLog.ok(`addSegment line ${stroke.index + 1} -> WME ${id}`);

                    // every road in this line is drawn now, also a short one
                    // that will not get a segment of its own
                    for (const item of stroke.list) {
                        const way = network.ways[network.edges[item.edge].wayIndex];
                        drawnOsmIds.add(String(way.osmId).split('~')[0]);
                    }
                } catch (error) {
                    stats.warnings.push(`Line ${stroke.index + 1} could not be drawn: ${error?.message || error}`);
                }
            }

            /* ----- d, e. junctions between the new roads ----- */
            updateStatus('Connecting the new roads to each other...');
            await sleep(0);
            await runLog.add('--- junctions between new roads ---');
            await splitLinesJoinedAtBothEnds(network, stats);
            await runBatchJunctions(network, stats, memo);
            await runLog.add(`Result: X crossings ${stats.crossings}, T junctions ${stats.tees}, property splits ${stats.splits}`);
            reportUnjoinedPlaces(network, stats);

            /* ----- f. one owner per OSM way from here on ----- */
            await rekeyBatchOwners(network);

            /* ----- g. loops ----- */
            await runLog.add('--- loops ---');
            await fixTwoSegmentLoops(stats);
            await runLog.add(`Nodes added to loops: ${stats.loopSplits}`);

            /* ----- h. existing roads ----- */
            if (BATCH.TOUCH_EXISTING_ROADS) {
                updateStatus('Connecting the new roads to existing WME roads...');
                await sleep(0);
                await runLog.add('--- junctions with existing roads ---');
                await connectToExistingSafely(network, stats, memo);
                await runLog.add(`Result: crossings ${stats.intersections}, end connections ${stats.endpointConnections}`);
            } else {
                await runLog.add('--- existing roads: NOT touched (connect manually) ---');
                await logOpenEndsNearExisting(network, stats);
            }
            await pruneCreatedSegmentIds();

            /* ----- i. properties ----- */
            updateStatus('Applying road properties (type, direction, speed, name, city)...');
            await sleep(0);
            await runLog.add('--- properties ---');
            await applyBatchProperties(network, stats);
            await runLog.add(`Properties applied; failures: ${stats.propertiesFailed}`);

            if (memo.unloaded.size) {
                stats.warnings.push(
                    `Not fully loaded: ${[...memo.unloaded].join(', ')}. Zoom out so both ends of these roads are visible.`
                );
            }

            /* ----- j. checks ----- */
            await runLog.add('--- clean-up ---');
            const tidiedCount = await cleanCreatedGeometry();
            await runLog.add(`Segments tidied (duplicate points, points beside a junction): ${tidiedCount}`);
            const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
            await tracker.stop();
            const freshIssues = await logAudit('after run', await auditTopology(), baselineAudit);
            if (freshIssues.length) {
                await repairBrokenNewSegments(freshIssues, stats);
                await logAudit('after repair', await auditTopology(), baselineAudit);
            }

            const geometry = await auditCreatedGeometry();
            stats.saveBlockers = geometry.issues;
            await runLog.add(
                `Geometry check on new roads: ${geometry.issues.length} problems | ` +
                `largest gap between a segment end and its node: ${geometry.largestGap.toFixed(2)} m | ` +
                `shape points closer than 0.5 m to a junction: ${geometry.closeShapePoints}`
            );
            for (const issue of geometry.issues.slice(0, 40)) {
                await runLog.add(`  GEOM ${issue}`);
            }

            const unsavedAfter = await safeAsyncCall(() => sdk.Editing.getUnsavedChangesCount(), '?');
            await runLog.add(`=== done in ${seconds}s | unsaved edits now: ${unsavedAfter} ===`);

            ui.result = {
                ok: true,
                seconds,
                wayCount: drawnItems.size,
                touchExisting: BATCH.TOUCH_EXISTING_ROADS,
                stats
            };

            log('Batch build result:', stats);
            log('Run log:\n' + runLog.text());
        } catch (error) {
            console.error(`[${SCRIPT_NAME}] Batch build failed`, error);
            try { await tracker.stop(); } catch (e) { /* ignore */ }
            await runLog.fail(`Batch build failed: ${error?.message || error}`);
            ui.result = {
                ok: false,
                message: error?.message || String(error),
                stats
            };
        } finally {
            batchRunning = false;
            updateStatus('');
            render();
        }
    }

// ████████████████████████  SECTION 9 — SELECT  ████████████████████████

    /* ================================================================
       SECTION 9 — SELECT: marking the area on the map

       PURPOSE   Let the editor mark the area, store it, and keep its
                 outline visible.
       USES      Sections 1, 2, 4; Section 5 (scanArea starts when the
                 editor presses Start); Section 10 (render).
       USED BY   Section 10 (the "Mark area" / "Change area" / "Cancel"
                 buttons; areaSizeText).

       HOW MARKING WORKS
         A temporary overlay covers the map and takes the mouse.
           drag ............ a box
           clicks .......... a free shape, one corner per click; close
                             it with a double-click, a click on the
                             first corner, or Enter
           Backspace ....... removes the last corner
           Esc ............. cancels
         The corners are screen positions; finishSelection() turns them
         into lon/lat and stores
           selectedRing    the shape, [[lon, lat], ...]
           selectedBounds  the box around it
           selectedIsBox   true for a dragged box

       TWO OUTLINES, ON PURPOSE
         1. A real WME map layer (drawAreaOnMap): drawn by WME from the
            stored coordinates, so it shows where the area REALLY is
            whatever happens to the pixel maths. A line, not a polygon,
            so it never sits between the mouse and the roads (D17).
         2. A dashed SVG outline on top of the page (showAreaOutline):
            sharper to look at; repositioned every animation frame from
            the same coordinates.
         If the two ever disagree, the pixel conversion is wrong (D16).

       CHANGES TO THIS SECTION
         3.8.0   created by the restructure (code unchanged).
         3.16.0  migrated startSelection(), finishSelection(), drawAreaOnMap(),
                 and positionAreaOutline() to async/await for WME SDK
                 { mode: 'async' }.
       ================================================================ */

    let selectionCleanup = null; // removes the overlay and its listeners while marking

    /**
     * What it does:
     *   Covers the map viewport with a temporary selection overlay to capture
     *   box drag or polygon corner clicks, then hands corners to finishSelection().
     * Why it exists:
     *   Interactive area selection UI without interfering with WME map controls.
     * What problem it solves:
     *   Awaits async `mapRect()` so overlay bounds align accurately with the map pane.
     */
    async function startSelection() {
        if (!sdk || batchRunning) return;
        cancelSelection();

        ui.selecting = true;
        ui.areaError = '';

        const rect = await mapRect();
        const overlay = document.createElement('div');
        overlay.id = 'wmb-select-overlay';
        Object.assign(overlay.style, {
            left: `${rect.left}px`,
            top: `${rect.top}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`
        });
        overlay.innerHTML =
            '<div class="wmb-select-hint"></div>' +
            '<div class="wmb-select-box"></div>' +
            '<svg class="wmb-select-svg"><polyline class="wmb-select-line"></polyline><g class="wmb-select-dots"></g></svg>';
        document.body.appendChild(overlay);

        const hint = overlay.querySelector('.wmb-select-hint');
        const box = overlay.querySelector('.wmb-select-box');
        const line = overlay.querySelector('.wmb-select-line');
        const dots = overlay.querySelector('.wmb-select-dots');

        const corners = [];      // corners of the free shape so far (screen positions)
        let down = null;         // where the mouse button went down
        let dragging = false;    // a box is being dragged
        let cursor = null;       // last mouse position, for the rubber band
        let lastClick = { at: 0, x: 0, y: 0 };

        const clamp = event => ({
            x: Math.max(rect.left, Math.min(rect.left + rect.width, event.clientX)),
            y: Math.max(rect.top, Math.min(rect.top + rect.height, event.clientY))
        });

        const redraw = () => {
            const chain = cursor && corners.length ? [...corners, cursor] : corners;
            line.setAttribute('points', chain.map(p => `${p.x - rect.left},${p.y - rect.top}`).join(' '));
            dots.innerHTML = corners.map((p, i) =>
                `<circle cx="${p.x - rect.left}" cy="${p.y - rect.top}" r="${i === 0 ? 6 : 3.5}"${i === 0 ? ' class="is-first"' : ''}></circle>`
            ).join('');
            hint.textContent = corners.length
                ? 'Click to add corners. Double-click, or click the first corner, to close the shape. Backspace removes the last corner.'
                : 'Drag for a box, or click corners for a free shape. Esc cancels.';
        };

        const drawBox = (a, b) => {
            box.style.display = 'block';
            box.style.left = `${Math.min(a.x, b.x) - rect.left}px`;
            box.style.top = `${Math.min(a.y, b.y) - rect.top}px`;
            box.style.width = `${Math.abs(b.x - a.x)}px`;
            box.style.height = `${Math.abs(b.y - a.y)}px`;
        };

        const closeShape = () => {
            if (corners.length >= 3) void finishSelection(corners.slice(), false);
        };

        const onDown = event => {
            if (event.button !== 0) return;
            down = clamp(event);
            dragging = false;
            event.preventDefault();
        };

        const onMove = event => {
            const p = clamp(event);
            if (down && !corners.length) {
                // a drag only starts a box when no free shape is under way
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

        const onUp = event => {
            if (!down || event.button !== 0) return;
            const p = clamp(event);
            const from = down;
            down = null;

            if (dragging) {
                dragging = false;
                void finishSelection([from, { x: p.x, y: from.y }, p, { x: from.x, y: p.y }], true);
                return;
            }

            // a click
            const now = Date.now();
            const isDouble = now - lastClick.at < 350 && Math.hypot(p.x - lastClick.x, p.y - lastClick.y) < 6;
            lastClick = { at: now, x: p.x, y: p.y };

            const onFirst = corners.length >= 3 &&
                Math.hypot(p.x - corners[0].x, p.y - corners[0].y) <= 10;

            if ((isDouble || onFirst) && corners.length >= 3) {
                closeShape();
                return;
            }
            if (isDouble) return; // second half of a double-click with too few corners

            corners.push(p);
            cursor = p;
            redraw();
        };

        const onKey = event => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                event.preventDefault();
                cancelSelection();
            } else if (event.key === 'Enter') {
                event.stopPropagation();
                event.preventDefault();
                closeShape();
            } else if (event.key === 'Backspace') {
                event.stopPropagation();
                event.preventDefault();
                corners.pop();
                redraw();
            }
        };

        const onContext = event => event.preventDefault();

        overlay.addEventListener('mousedown', onDown);
        overlay.addEventListener('contextmenu', onContext);
        window.addEventListener('mousemove', onMove, true);
        window.addEventListener('mouseup', onUp, true);
        window.addEventListener('keydown', onKey, true);

        selectionCleanup = () => {
            window.removeEventListener('mousemove', onMove, true);
            window.removeEventListener('mouseup', onUp, true);
            window.removeEventListener('keydown', onKey, true);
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

    /**
     * What it does:
     *   Converts screen selection corners into WGS84 coordinates, validates size
     *   and non-self-intersection, stores selectedRing/selectedBounds, renders
     *   both map outlines, and clears stale scan state.
     * Why it exists:
     *   Commits the editor's marked area safely before scanning.
     * What problem it solves:
     *   Awaits async `clientToLonLat()`, `mapExtent()`, and `drawAreaOnMap()`
     *   under WME SDK `{ mode: 'async' }`.
     */
    async function finishSelection(screenCorners, isBox) {
        const lonLat = await Promise.all(screenCorners.map(p => clientToLonLat(p.x, p.y)));
        cancelSelection();

        if (lonLat.some(p => !p)) {
            ui.areaError = 'The map could not read that selection. Mark the area again.';
            render();
            return;
        }

        if (!isBox && shapeCrossesItself(screenCorners)) {
            ui.areaError = 'That shape crosses itself. Mark it again without crossing lines.';
            render();
            return;
        }

        const ring = lonLat.map(p => [p.lon, p.lat]);
        const lons = ring.map(c => c[0]);
        const lats = ring.map(c => c[1]);
        const bounds = {
            south: Math.min(...lats),
            north: Math.max(...lats),
            west: Math.min(...lons),
            east: Math.max(...lons)
        };

        if (bounds.north - bounds.south < 0.00001 || bounds.east - bounds.west < 0.00001) {
            ui.areaError = 'That area is too small. Mark a bigger one.';
            render();
            return;
        }

        ui.areaError = '';
        selectedRing = ring;
        selectedBounds = bounds;
        selectedIsBox = !!isBox;

        // The area was just drawn on screen, so the SDK extent must contain
        // it. If it does not, the extent is not what we expect: stop using it.
        const extent = await mapExtent();
        ui.extentCheck = !!extent && extentContains(extent, selectedBounds);

        await drawAreaOnMap();
        showAreaOutline();

        ui.scanToken++;            // a scan still running for the old area is ignored
        ui.scanning = false;
        ui.scanError = '';
        ui.scanInfo = null;
        ui.buildBlock = '';
        ui.offScreenAsked = false;
        ui.result = null;
        comparisonData = null;
        skippedOsmIds.clear();
        drawnOsmIds.clear();
        updateStatus('');
        render();
    }

    // "1.2 km wide, 800 m tall", shown in the panel.
    function areaSizeText() {
        const b = selectedBounds;
        const midLat = (b.south + b.north) / 2;
        const width = distanceMeters(midLat, b.west, midLat, b.east);
        const height = distanceMeters(b.south, b.west, b.north, b.west);
        const fmt = m => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
        const size = `${fmt(width)} wide, ${fmt(height)} tall`;
        return selectedIsBox ? size : `Free shape with ${selectedRing.length} corners, ${size}`;
    }

    /* ---------------- outline 1: a real map layer ---------------- */

    let areaLayerReady = false;

    async function drawAreaOnMap() {
        if (!sdk || !selectedRing) return;
        try {
            if (!areaLayerReady) {
                await sdk.Map.addLayer({
                    layerName: AREA_LAYER,
                    styleRules: [{
                        style: {
                            strokeColor: '#e8a200',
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
                    id: 'wmb-area',
                    type: 'Feature',
                    properties: {},
                    geometry: {
                        type: 'LineString',
                        coordinates: [...selectedRing, selectedRing[0]]
                    }
                }
            });
        } catch (error) {
            log('Area map layer unavailable:', error);
        }
    }

    /* ---------------- outline 2: dashed line on top of the page ---------------- */

    let areaLayer = null;    // the page element
    let areaShape = null;    // its <polygon>
    let areaFrame = 0;       // id of the running animation frame loop
    let areaLastCss = '';    // last position written, to skip frames where nothing moved
    let areaTickBusy = false;

    function showAreaOutline() {
        if (!areaLayer) {
            areaLayer = document.createElement('div');
            areaLayer.id = 'wmb-area-layer';
            areaLayer.innerHTML = '<svg><polygon></polygon></svg>';
            areaShape = areaLayer.querySelector('polygon');
            document.body.appendChild(areaLayer);
        }
        areaLastCss = '';
        if (!areaFrame) {
            const tick = () => {
                if (!areaTickBusy) {
                    areaTickBusy = true;
                    positionAreaOutline().finally(() => { areaTickBusy = false; });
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
            const pixels = await Promise.all(selectedRing.map(corner => lonLatToMapPixel(corner[0], corner[1])));
            if (pixels.some(p => !p)) return;
            // lonLatToMapPixel returns map-viewport-relative coordinates matching
            // #wmb-area-layer's top-left origin (decision D16).
            const points = pixels.map(p => `${Math.round(p.x)},${Math.round(p.y)}`);

            const frame = [rect.left, rect.top, rect.width, rect.height].map(Math.round);
            const css = `${frame.join(',')}|${points.join(' ')}`;
            if (css === areaLastCss) return;
            areaLastCss = css;

            areaLayer.style.left = `${frame[0]}px`;
            areaLayer.style.top = `${frame[1]}px`;
            areaLayer.style.width = `${frame[2]}px`;
            areaLayer.style.height = `${frame[3]}px`;
            areaShape.setAttribute('points', points.join(' '));
        } catch (error) { /* map not ready for this frame */ }
    }

// ████████████████████████  SECTION 10 — UI  ████████████████████████

    /* ================================================================
       SECTION 10 — UI: the panel

       PURPOSE   Everything the editor sees and clicks, except the map
                 overlay (Section 9) and the colours (Section 11).
       USES      Section 1 (WME_DRIVABLE_ROAD_TYPES, NOT_DRAWN_ROAD_TYPES,
                 ALL_STREETS_ZOOM, ui, and the other shared state),
                 Section 2 (log, escapeHtml, plural, settings, hostOf),
                 Section 3 (normalizeCustomOverpassUrl, getCustomOverpassUrl),
                 Section 4 (liveSegment), Section 5 (scanArea, counts,
                 and the build queue), Section 6 (inferWmeRoadType),
                 Section 8 (runLog, buildMissingRoads), Section 9
                 (startSelection, cancelSelection, areaSizeText).
       USED BY   every section that reports progress (updateStatus) or
                 changes what the panel should show (render).

       HOW THE PANEL WORKS
         * The panel is three steps: Mark the area / Find missing
           roads / Draw the roads. Each step has a content box that is
           REBUILT from scratch by its render function (renderArea,
           renderScan, renderBuild) out of the shared state. Nothing
           is patched in place, so to change what a step shows, change
           its render function.
         * Other sections never touch the panel's HTML. They change the
           state (mostly the `ui` object in Section 1) and call
           render().
         * Buttons carry data-act="..."; ONE click listener on the
           panel (in createUI) looks the action up in a switch. To add
           a button: add buttonHtml('my-act', ...) in a render function
           and a case 'my-act' in that switch.
         * A new on/off option: keep its value in Section 1 (and in
           saveSettings if it should survive a reload), draw it in a
           render function, handle its change in createUI.
         * updateStatus(html) is the one-line progress text shown while
           a scan or a build is running.
         * Every text from outside (road names, error messages) goes
           through escapeHtml before it is put into HTML.

       CHANGES TO THIS SECTION
         3.8.0   created by the restructure (code unchanged).
         3.12.0  added the NextGIS / custom Overpass API input box and
                 Save / Clear controls in Step 2 (renderScan, createUI).
         3.13.0  made customApiHtml() collapsible via <details>, and
                 added roadTypeMappingHtml() in Step 2 so each scanned
                 OSM highway type can be mapped to a WME road type
                 before pressing Draw.
         3.14.0  added offScreenChoiceHtml() in Step 3 so the editor can
                 choose to draw off-screen roads in full (default), clip
                 them at the screen edge, or skip them.
         3.16.0  updated panel click handler (`goto` map centering and
                 segment selection) to await async WME SDK Map/Editing/
                 liveSegment calls under { mode: 'async' }.
       ================================================================ */

    /* ---------------- small HTML builders ---------------- */

    function updateStatus(html) {
        ui.status = html || '';
        const element = document.getElementById('wmb-status');
        if (element) element.innerHTML = ui.status;
    }

    function progressHtml() {
        return `<div class="wmb-progress" id="wmb-status" role="status">${ui.status || 'Working...'}</div>`;
    }

    // kind: 'wmb-primary' (the big green one) or 'wmb-quiet'.
    function buttonHtml(act, label, kind, disabled) {
        return `<button type="button" class="wmb-btn ${kind}" data-act="${act}"${disabled ? ' disabled' : ''}>${escapeHtml(label)}</button>`;
    }

    // rows: [[label, value], ...] -> a small two-column list.
    function factsHtml(rows) {
        return '<div class="wmb-facts">' +
            rows.map(([label, value]) =>
                `<div class="wmb-fact"><span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b></div>`
            ).join('') +
            '</div>';
    }

    // A collapsed list ("12 warnings") that opens on click.
    function listHtml(summary, lines, limit) {
        // 3.8.2: a line that names a place ("30.916134, 30.303991", the
        // "lat, lon" written by fmtPoint) gets a Show button that moves the
        // map there. If the line also names a segment, that segment is
        // selected. The click is handled in createUI (case 'goto').
        const showButton = line => {
            const place = String(line).match(/(-?\d{1,2}\.\d{5,7}),\s*(-?\d{1,3}\.\d{5,7})/);
            if (!place) return '';
            const segment = String(line).match(/segment (-?\d+)/i);
            return ' <button type="button" class="wmb-btn wmb-quiet" data-act="goto" ' +
                `data-lat="${place[1]}" data-lon="${place[2]}"${segment ? ` data-segment="${segment[1]}"` : ''} ` +
                'style="display:inline-block;padding:1px 7px;font-size:11px">Show</button>';
        };
        const shown = lines.slice(0, limit).map(line => `<div>${escapeHtml(line)}${showButton(line)}</div>`).join('');
        const more = lines.length > limit
            ? `<div>${lines.length - limit} more in the run log.</div>`
            : '';
        return `<details class="wmb-more"><summary>${escapeHtml(summary)}</summary>` +
            `<div class="wmb-more-list">${shown}${more}</div></details>`;
    }

    /* ---------------- the step rail ---------------- */

    // state: 'done' | 'active' | 'locked'
    function setStep(id, state, busy) {
        const element = document.getElementById(id);
        if (!element) return;
        element.classList.toggle('is-done', state === 'done');
        element.classList.toggle('is-active', state === 'active');
        element.classList.toggle('is-locked', state === 'locked');
        element.classList.toggle('is-busy', !!busy);
    }

    function isScanned() {
        return !!comparisonData && !ui.scanning && !ui.scanError;
    }

    function updateSteps() {
        const hasArea = !!selectedBounds;
        const scanned = isScanned();
        const built = !!ui.result?.ok && !getBuildQueue().length;

        setStep('wmb-step-area', hasArea ? 'done' : 'active', false);
        setStep('wmb-step-scan', !hasArea ? 'locked' : (scanned ? 'done' : 'active'), ui.scanning);
        setStep('wmb-step-build', !scanned ? 'locked' : (built ? 'done' : 'active'), batchRunning);
    }

    /* ---------------- step 1: mark the area ---------------- */

    function renderArea() {
        const element = document.getElementById('wmb-area-content');
        if (!element) return;

        let html = '';

        if (ui.sdkError) {
            html = `<p class="wmb-error">${escapeHtml(ui.sdkError)}</p>`;
        } else if (!sdk) {
            html = '<p class="wmb-muted">Waiting for the editor to finish loading.</p>';
        } else if (ui.selecting) {
            html = '<p>Drag for a box, or click corners for a free shape. Esc cancels.</p>' +
                buttonHtml('cancel-select', 'Cancel', 'wmb-quiet', false);
        } else {
            if (ui.areaError) html += `<p class="wmb-error">${escapeHtml(ui.areaError)}</p>`;
            if (!selectedBounds) {
                html += '<p class="wmb-muted">Zoom in until the streets are visible, then mark the part of the map you want filled in: drag for a box, or click corners for a free shape.</p>' +
                    buttonHtml('select', 'Mark area', 'wmb-primary', false);
            } else {
                html += `<p>${escapeHtml(areaSizeText())}</p>` +
                    buttonHtml('select', 'Change area', 'wmb-quiet', batchRunning);
            }
        }

        element.innerHTML = html;
    }

    /* ---------------- step 2: find missing roads ---------------- */

    let apiBoxOpen = false;
    let mapBoxOpen = false;

    function customApiHtml() {
        const saved = getCustomOverpassUrl();
        const activeHost = saved ? hostOf(saved) : '';
        const disabled = ui.scanning || batchRunning;
        const openAttr = (apiBoxOpen || !!ui.apiError) ? ' open' : '';

        let html = `<details class="wmb-api-box" data-box="api"${openAttr}>` +
            '<summary class="wmb-api-head">' +
            '<span>NextGIS / custom Overpass API</span>' +
            (activeHost ? `<span class="wmb-api-badge" title="${escapeHtml(activeHost)}">Active</span>` : '') +
            '</summary>' +
            '<div class="wmb-api-body">' +
            '<div class="wmb-api-row">' +
            `<input type="password" class="wmb-input" id="wmb-custom-api" placeholder="NextGIS Overpass URL or API key" value="${escapeHtml(saved)}" autocomplete="off" spellcheck="false"${disabled ? ' disabled' : ''}>` +
            buttonHtml('save-api', 'Save', 'wmb-quiet', disabled) +
            (saved ? buttonHtml('clear-api', 'Clear', 'wmb-quiet', disabled) : '') +
            '</div>';

        if (ui.apiError) {
            html += `<p class="wmb-error" style="font-size:11px;margin-top:4px">${escapeHtml(ui.apiError)}</p>`;
        } else if (activeHost) {
            html += `<p class="wmb-muted" style="font-size:11px;margin-top:4px">Using ${escapeHtml(activeHost)} first.</p>`;
        }

        return html + '</div></details>';
    }

    // 3.13.0: collapsible box shown after scan so the editor can override
    // which WME road type each scanned OSM highway class becomes.
    function roadTypeMappingHtml(counts) {
        if (!counts.size) return '';
        const types = [...counts.keys()].sort((a, b) => a.localeCompare(b));
        const activeCount = types.filter(hw => roadTypeOverrides.has(hw)).length;
        const openAttr = mapBoxOpen ? ' open' : '';

        const rows = types.map(hw => {
            const currentWmeType = inferWmeRoadType(hw, {});
            const options = WME_DRIVABLE_ROAD_TYPES.map(rt =>
                `<option value="${rt.id}"${rt.id === currentWmeType ? ' selected' : ''}>${escapeHtml(rt.label)}</option>`
            ).join('');
            return '<div class="wmb-map-row">' +
                `<span class="wmb-map-osm" title="${escapeHtml(hw)}">${escapeHtml(hw.replace(/_/g, ' '))}</span>` +
                `<select class="wmb-select" data-map-highway="${escapeHtml(hw)}"${batchRunning ? ' disabled' : ''}>${options}</select>` +
                '</div>';
        }).join('');

        return `<details class="wmb-api-box" data-box="mapping"${openAttr}>` +
            '<summary class="wmb-api-head">' +
            '<span>Map OSM road types to WME</span>' +
            (activeCount ? `<span class="wmb-api-badge">${activeCount} custom</span>` : '') +
            '</summary>' +
            `<div class="wmb-api-body wmb-map-list">${rows}</div>` +
            '</details>';
    }

    function renderScan() {
        const element = document.getElementById('wmb-scan-content');
        if (!element) return;

        let html = '';

        if (!selectedBounds) {
            html = '<p class="wmb-muted">Compares OpenStreetMap with WME inside the area. Press Start once the area is marked.</p>' +
                customApiHtml();
        } else if (ui.scanning) {
            html = progressHtml();
        } else if (ui.scanError) {
            html = `<p class="wmb-error">${escapeHtml(ui.scanError)}</p>` +
                buttonHtml('scan', 'Scan again', 'wmb-quiet', false) +
                customApiHtml();
        } else if (!comparisonData) {
            // 3.10.1: the button is called Start (the scan has not started
            // on its own since 3.9.0)
            html = buttonHtml('scan', 'Start', 'wmb-primary', batchRunning) +
                customApiHtml();
        } else {
            const missing = comparisonData.roads.missing.length;
            const matched = comparisonData.roads.matched.length;

            html += `<p><b>${missing}</b> ${missing === 1 ? 'road' : 'roads'} inside the area ${missing === 1 ? 'is' : 'are'} missing from WME.</p>`;

            const rows = [];
            if (matched) rows.push(['Already in WME', matched]);
            if (comparisonData.touching) rows.push(['Outside the area or only touching it', comparisonData.touching]);
            if (comparisonData.loops) rows.push(['Closed loops, left for the roundabout tool', comparisonData.loops]);
            if (rows.length) html += factsHtml(rows);

            if (ui.scanInfo) {
                html += `<p class="wmb-muted">OpenStreetMap answered in ${escapeHtml(ui.scanInfo.seconds)} s from ${escapeHtml(ui.scanInfo.host)}.</p>`;
            }

            if (ui.scanZoom != null && ui.scanZoom < ALL_STREETS_ZOOM) {
                html += `<p class="wmb-warn">The map was at zoom ${ui.scanZoom} for this scan. WME loads every street only from zoom ${ALL_STREETS_ZOOM}, so streets that already exist may be counted as missing. Zoom in and scan again.</p>`;
            }

            // one chip per OSM road type; unticking leaves that type out
            const counts = new Map();
            for (const item of remainingMissing()) {
                const key = highwayOf(item);
                counts.set(key, (counts.get(key) || 0) + 1);
            }

            if (counts.size) {
                const chips = [...counts.entries()]
                    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
                    .map(([key, count]) => {
                        const on = !excludedHighways.has(key);
                        return `<label class="wmb-chip${on ? '' : ' is-off'}">` +
                            `<input type="checkbox" data-highway="${escapeHtml(key)}"${on ? ' checked' : ''}${batchRunning ? ' disabled' : ''}>` +
                            `<span>${escapeHtml(key.replace(/_/g, ' '))}</span><b>${count}</b></label>`;
                    })
                    .join('');
                html += '<p class="wmb-muted">Untick a type to leave it out.</p>' +
                    `<div class="wmb-chips">${chips}</div>` +
                    roadTypeMappingHtml(counts);
            }

            html += buttonHtml('scan', 'Scan again', 'wmb-quiet', batchRunning) +
                customApiHtml();
        }

        element.innerHTML = html;
    }

    /* ---------------- step 3: draw the roads ---------------- */

    // The summary of the last build (ui.result, written by Section 8).
    function resultHtml(result) {
        const stats = result.stats || {};
        const skipped = stats.skipped || [];
        const warnings = stats.warnings || [];
        const blockers = stats.saveBlockers || [];
        const copy = buttonHtml('copy-log', 'Copy run log', 'wmb-quiet', false);
        let html = '<div class="wmb-result wmb-stack">';

        if (!result.ok) {
            html += `<p class="wmb-error">The build stopped: ${escapeHtml(result.message)}</p>`;
            if (stats.created) {
                html += '<p class="wmb-muted">Roads drawn before it stopped are unsaved edits. Undo them in WME if they look wrong.</p>';
            }
            if (skipped.length) html += listHtml(`${plural(skipped.length, 'road')} skipped`, skipped, 60);
            if (warnings.length) html += listHtml(plural(warnings.length, 'warning'), warnings, 60);
            return html + copy + '</div>';
        }

        html += `<p><b>Drew ${plural(result.wayCount, 'road')}</b> in ${escapeHtml(result.seconds)} s. Nothing is saved yet.</p>`;

        const facts = [
            ['Crossings', stats.crossings],
            ['T-junctions', stats.tees],
            ['Splits where properties change', stats.splits]
        ];
        if (stats.loopSplits) facts.push(['Extra nodes added', stats.loopSplits]);
        if (result.touchExisting) {
            facts.push(['Crossings with existing roads', stats.intersections]);
            facts.push(['Ends joined to existing roads', stats.endpointConnections]);
        } else {
            facts.push(['Open ends beside existing roads', stats.openEnds || 0]);
        }
        if (stats.cutAtScreen) facts.push(['Roads stopped at the edge of the screen', stats.cutAtScreen]);
        if (stats.propertiesFailed) facts.push(['Properties that failed', stats.propertiesFailed]);

        html += factsHtml(facts);

        if (blockers.length) {
            html += `<p class="wmb-warn">${plural(blockers.length, 'problem')} found on the new roads. ` +
                `${blockers.length === 1 ? 'It' : 'Each one'} will probably stop the save, so fix or delete ` +
                `${blockers.length === 1 ? 'that segment' : 'those segments'} first.</p>` +
                listHtml('Where the problems are', blockers, 60);
        }

        if (!result.touchExisting && stats.openEnds) {
            html += '<p class="wmb-muted">Existing roads are left untouched. Join those ends by hand. The run log gives the spot for each one.</p>';
        }

        if (skipped.length) html += listHtml(`${plural(skipped.length, 'road')} skipped`, skipped, 60);
        if (warnings.length) html += listHtml(plural(warnings.length, 'warning'), warnings, 60);

        html += copy + '<p class="wmb-muted">Check the map, then press Save in WME, or undo.</p>';
        return html + '</div>';
    }

    // 3.14.0: interactive choice box shown when one or more queued roads
    // extend past the visible screen edge. Default is 'full'.
    function offScreenChoiceHtml() {
        const count = ui.offScreenCount || 0;
        const one = count === 1;
        const mode = ui.offScreenMode || 'full';
        const options = [
            ['full', one ? 'Draw the full road (past screen edge)' : 'Draw the full roads (past screen edge)'],
            ['clip', one ? 'Cut it at the edge of the screen' : 'Cut them at the edge of the screen'],
            ['skip', one ? 'Do not draw that road' : 'Do not draw off-screen roads']
        ];

        const radios = options.map(([val, label]) =>
            '<label style="display:flex;gap:6px;align-items:center;margin-top:5px;cursor:pointer;color:var(--wmb-ink)">' +
            `<input type="radio" name="wmb-offscreen-mode" data-offscreen-mode="${val}" style="margin:0;accent-color:var(--wmb-sign);cursor:pointer"${mode === val ? ' checked' : ''}>` +
            `<span>${escapeHtml(label)}</span></label>`
        ).join('');

        return `<div class="wmb-warn">` +
            `<div><b>${escapeHtml(plural(count, 'road'))}</b> ${one ? 'runs' : 'run'} past the edge of the screen. Choose how to handle ${one ? 'it' : 'them'}:</div>` +
            radios +
            '</div>';
    }

    function renderBuild() {
        const element = document.getElementById('wmb-build-content');
        if (!element) return;

        let html = '';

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

                const drawCount = ui.offScreenAsked && ui.offScreenMode === 'skip'
                    ? Math.max(0, queue.length - (ui.offScreenCount || 0))
                    : queue.length;
                const label = ui.offScreenAsked
                    ? `Draw ${plural(drawCount, 'road')} now`
                    : `Draw ${plural(queue.length, 'road')}`;
                html += buttonHtml('build', label, 'wmb-primary', drawCount === 0);
                // 3.10.0: the switch for joining to existing roads. Off by
                // default and remembered in the browser. The click is handled
                // in createUI (case 'touch-existing'); the value is read by
                // BATCH.TOUCH_EXISTING_ROADS when Draw is pressed.
                html += '<label class="wmb-muted" style="display:flex;gap:6px;align-items:flex-start;cursor:pointer">' +
                    '<input type="checkbox" data-act="touch-existing" style="margin:2px 0 0;flex:0 0 auto"' +
                    `${BATCH.TOUCH_EXISTING_ROADS ? ' checked' : ''}>` +
                    '<span>Also join the new roads to existing roads (experimental). An existing road is only split ' +
                    'where a new road meets it. It is never retyped or shortened. Two small things can change on it: a dead end that touches a new road ' +
                    'is moved onto that road (less than 1 m), and a shape point left right beside a new junction is removed.</span></label>';
                if (!ui.result && !ui.buildBlock && !ui.offScreenAsked) {
                    html += '<p class="wmb-muted">Each road is drawn to its end, also past the edge of the area. Nothing is saved until you press Save in WME.</p>';
                }
            } else if (!ui.result) {
                html += remainingMissing().length
                    ? '<p class="wmb-muted">Every road type is unticked, so there is nothing to draw.</p>'
                    : '<p class="wmb-muted">Nothing to draw. Every OpenStreetMap road inside the area is already in WME.</p>';
            }
        }

        element.innerHTML = html;
    }

    // Rebuilds the whole panel from the current state. Cheap; call it
    // after any change of state.
    function render() {
        if (!document.getElementById('wmb-panel')) return;
        try {
            renderArea();
            renderScan();
            renderBuild();
            updateSteps();
        } catch (error) {
            console.error(`[${SCRIPT_NAME}] render failed`, error);
        }
    }

    /* ---------------- run log: copy button and fallback window ---------------- */

    function copyRunLog(button) {
        const text = runLog.text() || 'No build has run yet.';
        const done = () => {
            if (!button) return;
            button.textContent = 'Copied';
            setTimeout(() => {
                if (document.body.contains(button)) button.textContent = 'Copy run log';
            }, 1600);
        };
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(text).then(done).catch(() => showRunLog());
        } else {
            showRunLog();
        }
    }

    // Shown when the browser does not allow writing to the clipboard.
    function showRunLog() {
        let box = document.getElementById('wmb-log-box');
        if (!box) {
            box = document.createElement('div');
            box.id = 'wmb-log-box';
            box.innerHTML = `
                <div class="wmb-log-head">
                    <span>Run log. Select all with Ctrl+A, then copy.</span>
                    <button type="button" id="wmb-log-close" aria-label="Close run log">×</button>
                </div>
                <textarea id="wmb-log-text" readonly></textarea>
            `;
            document.body.appendChild(box);
            document.getElementById('wmb-log-close').addEventListener('click', () => box.remove());
        }
        const textarea = document.getElementById('wmb-log-text');
        textarea.value = runLog.text() || 'No build has run yet.';
        textarea.focus();
        textarea.select();
    }

    /* ---------------- building the panel ---------------- */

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

    // Keeps the panel reachable: never fully outside the window.
    function placePanel(panel, left, top) {
        const maxLeft = Math.max(0, window.innerWidth - 60);
        const maxTop = Math.max(0, window.innerHeight - 36);
        panel.style.left = `${Math.min(maxLeft, Math.max(0, left))}px`;
        panel.style.top = `${Math.min(maxTop, Math.max(0, top))}px`;
        panel.style.right = 'auto';
    }

    function setMinimized(panel, minimized) {
        panel.classList.toggle('is-min', minimized);
        const button = panel.querySelector('#wmb-min');
        if (button) {
            button.textContent = minimized ? '+' : '–';
            button.title = minimized ? 'Open panel' : 'Minimize panel';
            button.setAttribute('aria-expanded', String(!minimized));
        }
    }

    // Creates the panel once and wires its listeners: clicks on
    // buttons, changes of the road-type chips / mapping selects, dragging
    // by the header.
    function createUI() {
        if (document.getElementById('wmb-panel')) return;

        const panel = document.createElement('div');
        panel.id = 'wmb-panel';
        panel.innerHTML = `
            <div class="wmb-head" id="wmb-head">
                <span class="wmb-title">WMEgypt Map Build <span class="wmb-ver">${escapeHtml(SCRIPT_VERSION)}</span></span>
                <button type="button" class="wmb-icon-btn" id="wmb-min" data-act="minimize" title="Minimize panel">–</button>
            </div>
            <div class="wmb-body" id="wmb-body">
                ${stepHtml('wmb-step-area', 'Mark the area', 'wmb-area-content')}
                ${stepHtml('wmb-step-scan', 'Find missing roads', 'wmb-scan-content')}
                ${stepHtml('wmb-step-build', 'Draw the roads', 'wmb-build-content')}
            </div>
        `;
        document.body.appendChild(panel);

        const settings = loadSettings();
        if (Number.isFinite(settings.left) && Number.isFinite(settings.top)) {
            placePanel(panel, settings.left, settings.top);
        }
        setMinimized(panel, !!settings.minimized);
        if (settings.roadTypeOverrides && typeof settings.roadTypeOverrides === 'object') {
            for (const [hw, rt] of Object.entries(settings.roadTypeOverrides)) {
                const n = Number(rt);
                if (Number.isFinite(n) && !NOT_DRAWN_ROAD_TYPES.has(n)) {
                    roadTypeOverrides.set(String(hw).toLowerCase(), n);
                }
            }
        }

        const commitCustomApiInput = (silentEmpty = false) => {
            const input = panel.querySelector('#wmb-custom-api');
            if (!input) return true;
            const raw = input.value.trim();
            if (!raw && silentEmpty) return true;
            const normalized = normalizeCustomOverpassUrl(raw);
            if (normalized === null) {
                ui.apiError = 'Enter a valid NextGIS Overpass URL or API key.';
                renderScan();
                return false;
            }
            const prev = getCustomOverpassUrl();
            ui.apiError = '';
            saveSettings({ customOverpass: normalized });
            if (normalized !== prev) forceFreshOsm = true;
            return true;
        };

        // track open/closed state of collapsible boxes across re-renders
        panel.addEventListener('toggle', event => {
            const details = event.target;
            if (details?.dataset?.box === 'api') apiBoxOpen = details.open;
            else if (details?.dataset?.box === 'mapping') mapBoxOpen = details.open;
        }, true);

        // every button: data-act -> action
        panel.addEventListener('click', async event => {
            const button = event.target.closest?.('[data-act]');
            if (!button || button.disabled) return;

            switch (button.dataset.act) {
                case 'minimize': {
                    const minimized = !panel.classList.contains('is-min');
                    setMinimized(panel, minimized);
                    saveSettings({ minimized });
                    break;
                }
                case 'select': void startSelection(); break;
                case 'cancel-select': cancelSelection(); break;
                case 'save-api':
                    if (commitCustomApiInput(false)) renderScan();
                    break;
                case 'clear-api':
                    ui.apiError = '';
                    saveSettings({ customOverpass: '' });
                    renderScan();
                    break;
                // 3.9.0: the first scan after marking (state 'ready') may use
                // the cached OpenStreetMap answer; "Scan again" and "Try
                // again" always ask OpenStreetMap.
                // 3.9.1: 3.9.0 tested ui.state here, which this file does not
                // have, so "Scan again" never asked OpenStreetMap again. A
                // scan is a repeat when there is already a result or an error.
                case 'scan':
                    if (!commitCustomApiInput(true)) break;
                    forceFreshOsm = !!comparisonData || !!ui.scanError;
                    void scanArea();
                    break;
                // 3.9.0: the "also join to existing roads" switch. Its box is
                // not in the panel yet; the value is read by
                // BATCH.TOUCH_EXISTING_ROADS (Section 1).
                // 3.9.1: reads the box that was clicked (there is no ui.panel).
                case 'touch-existing':
                    try {
                        localStorage.setItem('wmb-touch-existing', button.checked ? '1' : '0');
                    } catch (error) {
                        log('The switch could not be stored:', error);
                    }
                    break;
                case 'build': void buildMissingRoads(); break;
                case 'copy-log': copyRunLog(button); break;
                case 'goto': {
                    // 3.8.2: the Show button of a warning / problem line
                    // (built in listHtml). Moves the map to the place and
                    // selects the segment when the line named one.
                    const lat = Number(button.dataset.lat);
                    const lon = Number(button.dataset.lon);
                    const id = Number(button.dataset.segment);
                    let moved = false;
                    try {
                        await sdk.Map.setMapCenter({ lonLat: { lat, lon }, zoomLevel: 20 });
                        moved = true;
                    } catch (error) {
                        log('setMapCenter failed:', error);
                        try {
                            const d = 0.0004;
                            await sdk.Map.zoomToExtent({ bbox: [lon - d, lat - d, lon + d, lat + d] });
                            moved = true;
                        } catch (error2) {
                            log('zoomToExtent failed:', error2);
                        }
                    }
                    if (button.dataset.segment) {
                        // after the map has settled
                        setTimeout(async () => {
                            if (!(await liveSegment(id))) return;
                            try {
                                await sdk.Editing.setSelection({ selection: { ids: [id], objectType: 'segment' } });
                            } catch (error) {
                                log('setSelection failed:', error);
                            }
                        }, 700);
                    }
                    button.textContent = moved ? 'Shown' : 'Could not move the map';
                    break;
                }
                default: break;
            }
        });

        panel.addEventListener('keydown', event => {
            if (event.key === 'Enter' && event.target?.id === 'wmb-custom-api') {
                event.preventDefault();
                if (commitCustomApiInput(false)) renderScan();
            }
        });

        // the road-type chips, manual OSM -> WME road-type dropdowns, and off-screen mode radios
        panel.addEventListener('change', event => {
            const target = event.target;
            if (target?.matches?.('input[data-offscreen-mode]')) {
                ui.offScreenMode = target.dataset.offscreenMode || 'full';
                renderBuild();
                return;
            }
            if (target?.matches?.('input[data-highway]')) {
                const key = target.dataset.highway;
                if (target.checked) excludedHighways.delete(key);
                else excludedHighways.add(key);
                ui.offScreenAsked = false;
                ui.offScreenCount = 0;
                target.closest('.wmb-chip')?.classList.toggle('is-off', !target.checked);
                renderBuild();
                updateSteps();
                return;
            }
            if (target?.matches?.('select[data-map-highway]')) {
                const hw = String(target.dataset.mapHighway || '').toLowerCase();
                const chosen = Number(target.value);
                if (hw && Number.isFinite(chosen)) {
                    roadTypeOverrides.set(hw, chosen);
                    saveSettings({ roadTypeOverrides: Object.fromEntries(roadTypeOverrides) });
                    renderScan();
                }
            }
        });

        // drag by the header
        const head = panel.querySelector('#wmb-head');
        let drag = null;

        head.addEventListener('mousedown', event => {
            if (event.button !== 0 || event.target.closest('button')) return;
            const rect = panel.getBoundingClientRect();
            drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
            event.preventDefault();
        });

        window.addEventListener('mousemove', event => {
            if (!drag) return;
            placePanel(panel, event.clientX - drag.dx, event.clientY - drag.dy);
        }, true);

        window.addEventListener('mouseup', () => {
            if (!drag) return;
            drag = null;
            const rect = panel.getBoundingClientRect();
            saveSettings({ left: Math.round(rect.left), top: Math.round(rect.top) });
        }, true);
    }

// ████████████████████████  SECTION 11 — STYLE  ████████████████████████

    /* ================================================================
       SECTION 11 — STYLE: colours and layout

       PURPOSE   One function, injectCSS(), that adds the stylesheet.
       USES      nothing.
       USED BY   Section 12 (init).
       NOTES     * Palette: road-sign green for actions and finished
                   steps, lane amber for the marked area and warnings.
                   The step rail is drawn like a road: dashed where
                   nothing is done yet, solid once it is. To recolour
                   the panel, change the --wmb-* variables at the top.
                 * Every rule starts with one of the script's own ids
                   (#wmb-panel, #wmb-log-box, #wmb-select-overlay,
                   #wmb-area-layer) so that nothing leaks into WME's own
                   page and WME's styles do not leak in.
                 * The colour of the map layer outline is not here: it
                   is set where the layer is created (Section 9,
                   drawAreaOnMap).
                 * z-index order: area outline 999970 < selection
                   overlay 999980 < panel 999990 < log window 1000020.

       CHANGES TO THIS SECTION
         3.8.0   created by the restructure (code unchanged).
         3.12.0  added styles for .wmb-api-box and .wmb-input (NextGIS /
                 custom Overpass endpoint field).
         3.13.0  styled .wmb-api-box as a collapsible <details> block and
                 added .wmb-map-list / .wmb-map-row / .wmb-select styles.
       ================================================================ */

    function injectCSS() {
        if (document.getElementById('wmb-style')) return;

        const style = document.createElement('style');
        style.id = 'wmb-style';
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
                content: '▸'; font-size: 10px; color: var(--wmb-asphalt); margin-right: 4px;
            }
            #wmb-panel .wmb-api-box[open] > .wmb-api-head::before { content: '▾'; }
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

// ████████████████████████  SECTION 12 — START  ████████████████████████

    /* ================================================================
       SECTION 12 — START: script entry point

       PURPOSE   Initializes settings, injects styles, builds the floating
                 panel, awaits async WME SDK readiness, and renders the
                 final UI state.
       USES      Section 1 (SCRIPT_NAME, SCRIPT_VERSION, ui), Section 2
                 (log), Section 3 (restorePreferredOverpassServer),
                 Section 4 (initSDK), Section 10 (createUI, render),
                 Section 11 (injectCSS).
       USED BY   Nothing (runs once when the userscript loads).
       NOTES     * Only Section 12 executes top-level code at load time.
                 * Closing "})();" of the script IIFE must remain at the
                   very end of this section.

       CHANGES TO THIS SECTION
         3.8.0   created by the restructure (code unchanged).
         3.16.0  updated init() to await async initSDK() ({ mode: 'async' })
                 and 'wme-ready' readiness cleanly.
       ================================================================ */

    /**
     * What it does:
     *   Bootstraps the userscript UI immediately, awaits async SDK initialization
     *   and 'wme-ready' via initSDK(), records any startup error into ui.sdkError,
     *   and re-renders the panel once the editor is ready.
     * Why it exists:
     *   Single controlled entry point inside the script IIFE so UI feedback appears
     *   immediately even while WME finishes loading map tiles and user session.
     * What problem it solves:
     *   Prevents blocking UI creation on slow WME loads and cleanly catches async
     *   rejection from initSDK() ({ mode: 'async' }) without unhandled Promise errors.
     */
    async function init() {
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

    // What it does: invokes the complete inner application bootstrap for this entry call.
    // Why it exists: the refactored export previously defined init but did not execute the inner init.
    // What problem it solves: ensures UI creation and SDK startup run from src/main.js.
    init();
}
