/*
 * Sidebar interface and selection refresh.
 *
 * What it does: Registers the DCS sidebar tab, keeps status/options synchronized
 * with WME selection, and forwards apply requests to the action module.
 * Why it exists: The script is UI-driven and must reflect live selection and settings.
 * What problem it solves: Prevents stale road-mode choices and gives clear pre-edit feedback.
 */

import { loadSettings, log, saveSettings, state } from './config.js';
import { SCRIPT_ID, SCRIPT_NAME, MIN_TARGET_M, MAX_TARGET_M } from './config.js';
import { findRoundaboutNodes, getSegment } from './sdk.js';
import { planShift, runShift } from './actions.js';

export function setStatus(text, kind) {
  if (!state.ui) return;
  const colors = { info: '#555', ok: '#1b7f3b', error: '#c0392b' };
  state.ui.status.style.color = colors[kind] || colors.info;
  state.ui.status.textContent = text;
}

export function currentSelectionIds() {
  try {
    const sel = state.sdk.Editing.getSelection();
    if (sel?.objectType === 'segment' && sel.ids?.length) return sel.ids.slice();
  } catch (err) {
    log('getSelection failed', err);
  }
  return [];
}

// What it does: Updates compass labels and resets road choice when selection identity changes.
// Why it exists: A stale "high/low" choice could otherwise act on a different road after reselection.
// What problem it solves: Makes the dropdown correspond to the currently viewed carriageways.
export function updateModeOptions(plan, ids) {
  const key = ids.slice().sort((a, b) => a - b).join(',');
  if (key !== state.lastSelectionKey) {
    state.lastSelectionKey = key;
    state.ui.mode.value = 'both';
  }
  state.ui.modeContainer.hidden = plan?.chainCount === 4;
  const [optBoth, optHigh, optLow] = state.ui.mode.options;
  optBoth.text = 'Both roads (the change is split between them)';
  if (plan && plan.sides) {
    optHigh.text = `Only the road on the ${plan.sides.high.label} side`;
    optLow.text = `Only the road on the ${plan.sides.low.label} side`;
    optHigh.disabled = false;
    optLow.disabled = false;
  } else {
    optHigh.text = 'Only one road (select both roads first)';
    optLow.text = 'Only the other road (select both roads first)';
    optHigh.disabled = true;
    optLow.disabled = true;
    state.ui.mode.value = 'both';
  }
}

export function refreshStatus() {
  if (!state.ui) return;
  const ids = currentSelectionIds();
  const selectionKey = ids.slice().sort((a, b) => a - b).join(',');
  if (
    !state.drawingCenterline &&
    state.manualCenterlineLL &&
    state.manualCenterlineSelectionKey !== selectionKey
  ) {
    state.manualCenterlineLL = null;
    state.manualCenterlineSelectionKey = null;
  }
  if (!ids.length) {
    updateModeOptions(null, ids);
    setStatus('Select every segment of both carriageways or all four parallel roads, without the connecting roads.', 'info');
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
    setStatus(plan.error, 'error');
    return;
  }
  updateModeOptions(plan, ids);
  const mode = state.ui.mode.value;
  const moving = plan.chainCount === 4 || mode === 'both'
    ? plan.chains
    : [plan.chains[plan.sides[mode].idx]];
  const s = plan.stats;
  let rbNote = '';
  if (state.ui.keepRb.checked) {
    const rb = findRoundaboutNodes(moving, new Set(ids));
    if (rb.fixed.size) rbNote = ` ${rb.fixed.size} roundabout connection(s) will stay in place.`;
  }
  const modeNote = mode === 'both' || plan.chainCount === 4 ? '' : ` Only the road on the ${plan.sides[mode].label} side will move.`;
  const centerlineNote = plan.chainCount === 4
    ? (state.manualCenterlineLL ? ` Reference: drawn centerline (${state.manualCenterlineLL.length} points).` : ' Reference: automatic midpoint centerline.')
    : '';
  const gapNote = plan.chainCount === 4
    ? ` Current gaps (left to right): ${plan.intervals.map((gap) => gap.avg.toFixed(1)).join(' / ')} m; target center ${parsedGap} m and sides ${parsedSideGap} m.`
    : ` Current gap: min ${s.min.toFixed(1)} m · avg ${s.avg.toFixed(1)} m · max ${s.max.toFixed(1)} m.`;
  setStatus(
    `${ids.length} segments selected.${gapNote}${centerlineNote}${modeNote}${rbNote}`,
    'info'
  );
}

export function onApplyClick() {
  const ids = currentSelectionIds();
  if (!ids.length) {
    setStatus('Select all segments of both carriageways or all four parallel roads first.', 'error');
    return;
  }
  const selectionKey = ids.slice().sort((a, b) => a - b).join(',');
  let manualCenterline = state.manualCenterlineLL;
  if (
    state.drawingCenterline ||
    (manualCenterline && state.manualCenterlineSelectionKey !== selectionKey)
  ) {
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
  setStatus(result.message, result.ok ? 'ok' : 'error');
  log(result.message);
}

// What it does: Starts, extends, finishes, and clears a temporary map-drawn centerline.
// Why it exists: Users can override an imperfect automatic midpoint for asymmetric or curved roads.
// What problem it solves: A manual reference removes the need for converge-then-widen sequences
// and prevents a malformed automatic axis from dictating the final symmetric geometry.
export function stopDrawingCenterline() {
  state.drawingCenterline = false;
  state.centerlinePendingConversions = 0;
  state.centerlineDrawingId++;
  if (state.centerlinePointerHandler) {
    document.removeEventListener('pointerdown', state.centerlinePointerHandler, true);
    state.centerlinePointerHandler = null;
  }
  if (state.centerlineKeyHandler) {
    document.removeEventListener('keydown', state.centerlineKeyHandler, true);
    state.centerlineKeyHandler = null;
  }
  if (state.ui?.drawCenterline) state.ui.drawCenterline.textContent = 'Draw centerline';
}

export function finishDrawingCenterline(cancel = false) {
  if (!cancel && state.centerlinePendingConversions > 0) {
    setStatus('Finishing the centerline: waiting for the last map click to resolve.', 'info');
    return;
  }
  stopDrawingCenterline();
  if (cancel) {
    state.manualCenterlineLL = null;
    state.manualCenterlineSelectionKey = null;
    setStatus('Centerline drawing cancelled. Automatic midpoint centerline restored.', 'info');
    refreshStatus();
    return;
  }
  if (!Array.isArray(state.manualCenterlineLL) || state.manualCenterlineLL.length < 2) {
    state.manualCenterlineLL = null;
    state.manualCenterlineSelectionKey = null;
    setStatus('A centerline needs at least two map points.', 'error');
    refreshStatus();
    return;
  }
  const ids = currentSelectionIds();
  state.manualCenterlineSelectionKey = ids.slice().sort((a, b) => a - b).join(',');
  setStatus(`Drawn centerline ready with ${state.manualCenterlineLL.length} points.`, 'ok');
  refreshStatus();
}

export function startDrawingCenterline() {
  if (state.drawingCenterline) {
    finishDrawingCenterline(false);
    return;
  }
  state.manualCenterlineLL = [];
  state.manualCenterlineSelectionKey = null;
  state.centerlinePendingConversions = 0;
  state.drawingCenterline = true;
  state.centerlineDrawingId++;
  const drawingId = state.centerlineDrawingId;
  let nextPointIndex = 0;
  const pendingPoints = new Map();
  if (state.ui?.drawCenterline) state.ui.drawCenterline.textContent = 'Finish centerline';

  state.centerlinePointerHandler = async (event) => {
    if (!state.drawingCenterline || event.target?.closest?.('.dcs-centerline-control')) return;
    const mapElement =
      document.querySelector('#map') ||
      document.querySelector('.ol-viewport') ||
      document.querySelector('canvas');
    if (!mapElement?.contains(event.target) && event.target !== mapElement) return;
    event.preventDefault();
    event.stopPropagation();
    const pointIndex = nextPointIndex++;
    if (typeof state.sdk?.Map?.getLonLatFromPixel !== 'function') {
      setStatus('Map coordinate conversion is unavailable while drawing the centerline.', 'error');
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
      state.manualCenterlineLL = [...pendingPoints.entries()]
        .sort((a, b) => a[0] - b[0])
        .map((entry) => entry[1]);
      setStatus(`Centerline point ${state.manualCenterlineLL.length} added. Press Enter or Finish to apply.`, 'info');
    } catch (err) {
      log('centerline point conversion failed', err);
      setStatus('Could not convert that map click to a centerline point.', 'error');
    } finally {
      state.centerlinePendingConversions = Math.max(0, state.centerlinePendingConversions - 1);
    }
  };
  state.centerlineKeyHandler = (event) => {
    if (!state.drawingCenterline) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      finishDrawingCenterline(false);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finishDrawingCenterline(true);
    }
  };
  document.addEventListener('pointerdown', state.centerlinePointerHandler, true);
  document.addEventListener('keydown', state.centerlineKeyHandler, true);
  setStatus('Click two or more map locations for the centerline. Press Enter to finish or Esc to cancel.', 'info');
}

// What it does: Creates the sidebar DOM and wires persisted controls and selection events.
// Why it exists: It is the only module that owns unsafeWindow.W UI registration.
// What problem it solves: Keeps UI layout separate from WME geometry and action logic.
export async function initUi() {
  // What it does: resolves WME through unsafeWindow first and window as a fallback.
  // Why it exists: Tampermonkey grants can expose W on unsafeWindow or window depending on startup scope.
  // What problem it solves: prevents UI registration from failing due to an unavailable unsafeWindow.W.
  const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const W = page?.W || (typeof window !== 'undefined' ? window.W : undefined);
  let tab;
  try {
    tab = W.userscripts.registerSidebarTab(SCRIPT_ID);
  } catch (err) {
    console.error(`${SCRIPT_NAME}: could not register sidebar tab`, err);
    return;
  }
  const { tabLabel, tabPane } = tab;
  tabLabel.innerText = 'DCS';
  tabLabel.title = 'Dual Carriageway Spacer';

  tabPane.innerHTML = `
      <div style="padding:8px 10px;">
        <h4 style="margin:0 0 8px 0;">Dual Carriageway Spacer</h4>
        <p style="margin:0 0 8px 0;font-size:12px;color:#555;">
          Select every segment of both carriageways, or all four parallel roads. For four roads, the center field
          controls the gap between the middle pair and the side field controls both outer gaps. Connected roads follow.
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
    gap: tabPane.querySelector('#dcs-gap'),
    sideGap: tabPane.querySelector('#dcs-side-gap'),
    mode: tabPane.querySelector('#dcs-mode'),
    modeContainer: tabPane.querySelector('#dcs-mode-container'),
    widenOnly: tabPane.querySelector('#dcs-widen-only'),
    keepRb: tabPane.querySelector('#dcs-keep-rb'),
    drawCenterline: tabPane.querySelector('#dcs-draw-centerline'),
    clearCenterline: tabPane.querySelector('#dcs-clear-centerline'),
    apply: tabPane.querySelector('#dcs-apply'),
    status: tabPane.querySelector('#dcs-status'),
  };
  state.ui.widenOnly.checked = !!state.settings.widenOnly;
  state.ui.keepRb.checked = !!state.settings.keepRoundabout;
  state.ui.keepRb.addEventListener('change', () => {
    state.settings.keepRoundabout = state.ui.keepRb.checked;
    saveSettings();
    refreshStatus();
  });
  state.ui.drawCenterline.addEventListener('click', startDrawingCenterline);
  state.ui.clearCenterline.addEventListener('click', () => {
    if (state.drawingCenterline) stopDrawingCenterline();
    state.manualCenterlineLL = null;
    state.manualCenterlineSelectionKey = null;
    setStatus('Automatic midpoint centerline restored.', 'info');
    refreshStatus();
  });
  state.ui.apply.addEventListener('click', onApplyClick);
  state.ui.gap.addEventListener('change', refreshStatus);
  state.ui.sideGap.addEventListener('change', refreshStatus);
  state.ui.widenOnly.addEventListener('change', refreshStatus);
  state.ui.mode.addEventListener('change', refreshStatus);

  state.sdk.Events.on({
    eventName: 'wme-selection-changed',
    eventHandler: () => {
      clearTimeout(state.selectionTimer);
      state.selectionTimer = setTimeout(refreshStatus, 150);
    },
  });

  refreshStatus();
}
