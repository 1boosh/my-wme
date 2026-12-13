# WME Script Save Safety & Engineering Rules

## 1. WME Action History & Save Integrity

- **Validate before dispatch:** Verify every precondition before calling `W.model.actionManager.add(...)`, `W.model.actionManager` helpers, or WME SDK mutation methods. Valid inputs include coordinates, segment length, node identity, road type, entity permissions, and node-to-segment connections.
- **No create-then-fix/delete patterns:** WME replays action history sequentially during save. A broken segment, node, or dependent entity created or moved in an earlier action cannot be repaired by a later action. Every dispatched action must be valid on its own.
- **Atomic dependent mutations:** Use `MultiAction` or the SDK transaction callback (`doActions` or an equivalent tested transaction API) for mutations that depend on each other, including road geometry, nodes, connected roads, crossings, and dependent entities.
- **Prepare all mutations first:** Compute every node, segment, geometry, permission, and dependent-object mutation before dispatch. The transaction must never begin with a partial state that could be invalid if save validation runs before later actions complete.
- **Root-cause by action history:** Diagnose HTTP 406 and save-validation errors from the earliest action in `W.model.actionManager`, not only from the final map state.
- **Never hide save failures:** Return a clear failure for blocked edits, missing interfaces, invalid geometry, or incomplete mutation coverage. Do not report success unless the complete operation was registered.

## 2. SDK, Legacy Models & Dependent Entity Integrity

- **SDK reads do not prove mutation support:** SDK data objects may provide geometry and discovery, but mutation may require the underlying legacy WME model object. Resolve both sources and keep them linked.
- **Permanent Hazards are always dependent entities:** Any script that moves, reshapes, splits, or reconnects segments must account for all loaded Permanent Hazards associated with affected segments. This applies to cameras, school zones, and every future or unknown subtype.
- **Discovery contract:** Read `DataModel.PermanentHazards` when available and merge it with `W.model.permanentHazards`, including `getObjectById()` and `_legacyObject`. A hazard is supported only if it has usable geometry/location data and a verified mutation interface.
- **Legacy mutation contract:** Resolve `hazardObject` with `W.model.permanentHazards.getObjectById(hazardId)`. Prefer a supported SDK subtype mutation or generic SDK hazard API. Otherwise use the generic action:
  ```js
  const UpdateObject = page.require("Waze/Action/UpdateObject");
  const action = new UpdateObject(hazardObject, {
    geoJSONGeometry: movedGeoJsonGeometry
  });
  W.model.actionManager.add(action);
  ```
- **Geometry attribute contract:** Use `geoJSONGeometry` for the generic legacy permanent-hazard mutation. Do not pass bare `geometry`, stale coordinates, discarded geometry, or a geometry-only direct model mutation with no action-history entry.
- **Other dependent entities:** Apply the same discovery, mutation, and atomicity rules to every object that WME associates with edited road geometry, not only Permanent Hazards.
- **Fail-fast for missing mutation support:** Precompute and verify every dependent mutation before moving nodes or segments. If an affected entity has no valid mutation interface, abort before dispatch and explain that the script cannot guarantee save safety.

### Authoritative Permanent Hazard Invariant

A Permanent Hazard remains relative to the road. It is not an independent point whose new position should be inferred from a segment midpoint, endpoint displacement, fixed metre vector, or raw longitude/latitude shift.

For each affected hazard:

1. Convert the relevant road and hazard coordinates to a stable local metre coordinate system.
2. Project the hazard onto the original segment polyline.
3. Store the cumulative longitudinal fraction:
   `longitudinalDistanceFromPolylineStart / totalPolylineLength`.
4. Store the signed perpendicular/lateral offset:
   `hazardPoint - projectedRoadPoint`.
5. Map the same fraction onto the final segment polyline.
6. Add the original signed lateral offset to the final projected point.
7. Translate the complete hazard geometry, not only a representative anchor:
   - `Point`: move the complete point.
   - `Polygon`, `MultiPolygon`, `LineString`, and `MultiLineString`: translate every coordinate in the geometry consistently.

Subtype detection is for choosing a specific SDK mutation method only. The relative projection and lateral-offset invariant applies to cameras, school zones, and all future subtypes. The generic legacy `UpdateObject` action is the fallback for subtypes that do not have an SDK-specific method.

All road and hazard geometry changes must be registered in the same transaction. Save success requires an `UPDATE` action containing changed hazard coordinates and no HTTP 406/code 859.

## 3. Userscript Entry, Sandbox & WME Readiness

- **Script-specific startup trace:** Every userscript `src/main.js` must log a script-specific startup message before UI or SDK initialization, for example `[Script Name] Bundle loaded`.
- **Explicit entry invocation:** Import and call the entry function from `src/main.js`. Do not leave an exported `init()` function uncalled.
- **Dual-scope WME resolution:** Resolve sandbox and page globals through both supported scopes:
  ```js
  const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
  const W = page?.W || (typeof window !== "undefined" ? window.W : undefined);
  ```
- **SDK and page helper resolution:** Resolve SDK factories and legacy helpers from `page`, for example `page.getWmeSdk` and `page.require`.
- **Readiness without indefinite waiting:** Accept `W?.userscripts?.state?.isReady === true`, SDK ready state, and SDK initialization promises as valid readiness states. Do not wait indefinitely for `wme-ready` after document-idle or late injection when readiness is already true.
- **Idempotent bootstrap:** Guard startup and all UI, map-layer, shortcut, and readiness registration so duplicate bootstrap does not run twice.
- **Strict CSP:** Do not use `eval()`, `new Function()`, inline HTML event handlers, or dynamically executed inline scripts. Bind events with `addEventListener`.
- **SDK mode consistency:** Initialize only through API modes and signatures known to work with the script's installed WME SDK. Do not change SDK initialization shape as a speculative selection or readiness fix.

## 4. Architecture, Documentation & Code Delivery

- **Source layout:** Keep userscript headers in `header.txt`, implementation modules in `src/`, and generated userscripts in `dist/`.
- **Mandatory block documentation:** Document every code block and modification with:
  - What it does.
  - Why it exists in the script architecture.
  - What WME save, geometry, selection, readiness, CSP, or action-history edge case it prevents.
- **Inline documentation:** Add short comments to non-obvious logic, especially geometry transforms, action construction, preflight validation, and fallback behavior.
- **Build verification:** Run `node build.mjs` after source or instruction synchronization changes. Verify clean compilation and confirm the built `dist/` script contains the startup log and explicit entry invocation.
- **Selection and UI behavior:** UI status must reflect the real selected entities. Preserve existing working selection APIs and event behavior rather than replacing a working implementation with speculative fallbacks.
- **Code delivery scope:** For a section with 1-2 modified blocks, deliver each modified block in full with clear boundaries. For more than 2 modified blocks in the same section, deliver the entire section. Never deliver an isolated function without the full enclosing block or section context needed to preserve behavior.
- **Surgical changes:** Fix the root cause and avoid unrelated refactoring. Preserve existing behavior and validate the smallest relevant test or build.

## 5. Instruction Maintenance Protocol

- `AGENTS.md` is the single source of truth for repository instructions.
- Edit `AGENTS.md` only when repository rules are requested or changed.
- `build.mjs` must synchronize `AGENTS.md` into:
  - `.github/copilot-instructions.md`
  - `GEMINI.md`
- Do not manually edit generated instruction copies.
- Generalize reusable rules only. Do not add debugging timelines, console transcripts, incident-specific IDs, or implementation anecdotes to repository instructions.
- Merge new rules into existing relevant sections instead of duplicating the same contract under multiple headings.
- Keep synchronization deterministic: copying `AGENTS.md` exactly to both generated files ensures no instruction drift.
