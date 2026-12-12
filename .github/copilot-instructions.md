# WME Script Save Safety & Engineering Rules

## 1. WME Action History & Save Integrity
- **Validate Before Dispatching:** Verify all preconditions (valid coordinates, minimum segment length, non-duplicate nodes, valid road type, and valid node connections) BEFORE calling `W.model.actionManager.add(...)` or WME SDK mutation methods. Never allow an invalid entity to enter the action stack.
- **No Create-Then-Fix/Delete Patterns:** WME validates and replays `actionManager` history sequentially from step 1 during save. Creating a broken segment/node in step 1 and deleting or fixing it in step 2 still fails validation at step 1 (causing HTTP 406 save errors). Every dispatched action must be valid on its own.
- **Atomic Grouping:** Group dependent mutations (such as splitting a segment and connecting a node) inside a single `MultiAction` only after validating all inputs up front.
- **Root-Cause Debugging:** When troubleshooting save errors, always inspect from the earliest action pushed to `W.model.actionManager`, not just the final map state.

## 2. Mandatory Code Documentation
Document every code block and every modification (both in inline comments and explanations) with:
- **What it does:** Exact behavior of the block.
- **Why it exists:** Its role in the script architecture.
- **What problem it solves:** The specific WME edge case, geometry bug, or save error it prevents.

## 3. Code Delivery Scope
- **1-2 blocks modified in a section:** Output each modified **block in full** (with clear start/end boundaries).
- **More than 2 blocks modified in the same section:** Output the **entire section in full**.
- **Never output isolated snippets or standalone functions** without their full enclosing block/section context.

## 4. Userscript Entry and WME Readiness Integrity
- Keep an immediate, script-specific startup log in every userscript `src/main.js` entry point:
  - For example, use `[Script Name] Bundle loaded` so the console identifies which bundle executed.
  - This startup log must run before UI or SDK initialization calls.
- Do not leave an exported/refactored `init()` function uncalled. `src/main.js` must explicitly import and invoke the entry function.
- Resolve WME through both supported scopes:
  - `const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;`
  - `const W = page?.W || (typeof window !== 'undefined' ? window.W : undefined);`
- WME readiness bootstrap must treat both of these as valid startup states:
  - `W?.userscripts?.state?.isReady === true`
  - the existing SDK readiness state or initialization promise
- Never wait indefinitely for `wme-ready` when userscript readiness is already `true`, because document-idle or late injection can occur after that event has already fired.
- Keep the startup guard and duplicate-bootstrap protection intact; UI registration and readiness handlers must not run twice.
- Preserve existing WME action history and save-integrity rules in every later change.
- After source entry/readiness changes, run `node build.mjs` and verify that `dist/` contains the startup log and explicit entry invocation.