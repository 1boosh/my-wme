/*
 * Sidebar interface and selection refresh.
 *
 * What it does: Registers the DCS sidebar tab, keeps status/options synchronized
 * with WME selection, and forwards apply requests to the action module.
 * Why it exists: The script is UI-driven and must reflect live selection and settings.
 * What problem it solves: Prevents stale road-mode choices and gives clear pre-edit feedback.
 */

import { log, saveSettings, state } from './config.js';
import { LINE_LAYER, SCRIPT_ID, SCRIPT_NAME, MIN_TARGET_M, MAX_TARGET_M } from './config.js';
import { describeRoadNetwork, findRoundaboutNodes } from './sdk.js';
import { planShift, runShift } from './actions.js';
import { copyLogToClipboard, recordLog } from './diagnostics.js';

function setStatus(text, kind) {
  if (!state.ui) return;
  const colors = { info: '#555', ok: '#1b7f3b', error: '#c0392b' };
  state.ui.status.style.color = colors[kind] || colors.info;
  state.ui.status.textContent = text;
}

function currentSelectionIds() {
  try {
    const sel = state.sdk.Editing.getSelection();
    if (sel?.objectType === 'segment' && sel.ids?.length) return sel.ids.slice();
  } catch (err) {
    log('getSelection failed', err);
  }
  return [];
}

function updateModeOptions(plan, ids) {
  const key = ids.slice().sort((a, b) => a - b).join(',');
  if (key !== state.lastSelectionKey) {
    state.lastSelectionKey = key;
    state.ui.mode.value = 'both';
  }
  state.ui.modeContainer.hidden = plan?.chainCount === 4 || !!plan?.usedLine;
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

function refreshStatus() {
  if (!state.ui) return;
  const ids = currentSelectionIds();
  const selectionKey = ids.slice().sort((a, b) => a - b).join(',');
  if (selectionKey !== state.lastLoggedSelectionKey) {
    state.lastLoggedSelectionKey = selectionKey;
    recordLog('selection.changed', describeRoadNetwork(ids));
  }
  updateLineButtons();
  if (state.drawingCenterline) {
    setStatus('Drawing: click to add points, drag to pan the map, double-click to finish. Esc cancels.', 'info');
    return;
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
  recordLog('status.plan-evaluated', {
    selectedSegmentIds: ids,
    targetGapM: parsedGap,
    sideGapM: parsedSideGap,
    mode: state.ui.mode.value,
    widenOnly: state.ui.widenOnly.checked,
    keepRoundabout: state.ui.keepRb.checked,
    manualCenterline: state.manualCenterlineLL,
    error: plan.error || null,
    chainCount: plan.chainCount ?? null,
    gapsM: plan.intervals?.map((gap) => gap.avg) ?? plan.stats ?? null,
  });
  if (plan.error) {
    updateModeOptions(null, ids);
    setStatus(plan.error, 'error');
    return;
  }
  updateModeOptions(plan, ids);
  const mode = state.ui.mode.value;
  const bothMove = plan.chainCount === 4 || plan.usedLine || mode === 'both';
  const moving = bothMove ? plan.chains : [plan.chains[plan.sides[mode].idx]];
  const s = plan.stats;
  let rbNote = '';
  if (state.ui.keepRb.checked) {
    const rb = findRoundaboutNodes(moving, new Set(ids));
    if (rb.fixed.size) rbNote = ` ${rb.fixed.size} roundabout connection(s) will stay in place.`;
  }
  const modeNote = bothMove ? '' : ` Only the road on the ${plan.sides[mode].label} side will move.`;
  const centerlineNote = !state.manualCenterlineLL
    ? ''
    : plan.usedLine
      ? ' Roads will align to the drawn line; parts beyond it use the automatic centerline.'
      : ' The drawn line does not cover these roads, so the automatic centerline is used.';
  const gapNote = plan.chainCount === 4
    ? ` Current gaps (left to right): ${plan.intervals.map((gap) => gap.avg.toFixed(1)).join(' / ')} m; target center ${parsedGap} m and sides ${parsedSideGap} m.`
    : ` Current gap: min ${s.min.toFixed(1)} m · avg ${s.avg.toFixed(1)} m · max ${s.max.toFixed(1)} m.`;
  setStatus(
    `${ids.length} segments selected.${gapNote}${centerlineNote}${modeNote}${rbNote}`,
    'info'
  );
}

function onApplyClick() {
  const ids = currentSelectionIds();
  recordLog('user.apply-clicked', {
    settings: {
      targetGapM: state.ui.gap.value,
      sideGapM: state.ui.sideGap.value,
      mode: state.ui.mode.value,
      widenOnly: state.ui.widenOnly.checked,
      keepRoundabout: state.ui.keepRb.checked,
      manualCenterline: state.manualCenterlineLL,
    },
    roadNetwork: describeRoadNetwork(ids),
  });
  if (!ids.length) {
    setStatus('Select all segments of both carriageways or all four parallel roads first.', 'error');
    return;
  }
  if (state.drawingCenterline) {
    setStatus('Finish the line (double-click) or cancel it (Esc) before applying spacing.', 'error');
    return;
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
    state.manualCenterlineLL
  );
  setStatus(result.message, result.ok ? 'ok' : 'error');
  log(result.message);
}

function showDrawnLine() {
  try {
    state.sdk.Map.removeAllFeaturesFromLayer({ layerName: LINE_LAYER });
    if (!state.manualCenterlineLL) return;
    state.sdk.Map.addFeatureToLayer({
      layerName: LINE_LAYER,
      feature: {
        id: 'dcs-centerline',
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: state.manualCenterlineLL },
      },
    });
  } catch (err) {
    log('could not show the drawn line', err);
  }
}

function updateLineButtons() {
  state.ui.drawCenterline.disabled = state.drawingCenterline;
  state.ui.clearCenterline.disabled = state.drawingCenterline || !state.manualCenterlineLL;
}

async function startDrawingCenterline() {
  if (state.drawingCenterline) return;
  recordLog('user.centerline-drawing-started');
  state.drawingCenterline = true;
  state.ui.drawCenterline.blur();
  refreshStatus();
  let failure = null;
  try {
    // WME's own line tool: click to add points, drag to pan, double-click to finish.
    const line = await state.sdk.Map.drawLine();
    const coordinates = (line?.coordinates || line?.geometry?.coordinates || []).map((c) => [c[0], c[1]]);
    if (coordinates.length >= 2) {
      state.manualCenterlineLL = coordinates;
      recordLog('user.centerline-drawn', { coordinates });
      showDrawnLine();
    } else {
      failure = 'A line needs at least two points.';
    }
  } catch (err) {
    const cancelled = state.sdk.Errors?.InvalidStateError && err instanceof state.sdk.Errors.InvalidStateError;
    log('line drawing ended without a line', err);
    recordLog('centerline.drawing-ended-without-line', { cancelled: !!cancelled, error: err }, cancelled ? 'info' : 'error');
    if (!cancelled) failure = `Could not draw the line (${err?.message ?? err}).`;
  } finally {
    state.drawingCenterline = false;
    refreshStatus();
    if (failure) setStatus(failure, 'error');
  }
}

function clearDrawnLine() {
  recordLog('user.centerline-cleared', { previousCoordinates: state.manualCenterlineLL });
  state.manualCenterlineLL = null;
  showDrawnLine();
  refreshStatus();
}

async function initUi() {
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
        <div style="margin-bottom:8px;">
          <button id="dcs-draw-centerline" class="btn btn-default btn-xs" type="button">Draw line</button>
          <button id="dcs-clear-centerline" class="btn btn-default btn-xs" type="button">Clear line</button>
          <button id="dcs-copy-log" class="btn btn-default btn-xs" type="button">Copy diagnostic log</button>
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
    copyLog: tabPane.querySelector('#dcs-copy-log'),
    apply: tabPane.querySelector('#dcs-apply'),
    status: tabPane.querySelector('#dcs-status'),
  };
  recordLog('ui.initialized', { settings: { ...state.settings } });
  state.ui.widenOnly.checked = !!state.settings.widenOnly;
  state.ui.keepRb.checked = !!state.settings.keepRoundabout;
  state.ui.keepRb.addEventListener('change', () => {
    recordLog('user.setting-changed', { setting: 'keepRoundabout', value: state.ui.keepRb.checked });
    state.settings.keepRoundabout = state.ui.keepRb.checked;
    saveSettings();
    refreshStatus();
  });
  state.ui.drawCenterline.addEventListener('click', startDrawingCenterline);
  state.ui.clearCenterline.addEventListener('click', clearDrawnLine);
  // What it does: Logs the copy request and copies the complete support log through one sidebar button.
  // Why it exists: Users need a simple handoff path that includes session events and road geometry.
  // What problem it solves: Avoids incomplete console screenshots or manually reconstructed bug reports.
  state.ui.copyLog.addEventListener('click', async () => {
    try {
      const count = await copyLogToClipboard();
      setStatus(`Diagnostic log copied (${count} entries).`, 'ok');
    } catch (err) {
      recordLog('diagnostic-log.copy-failed', { error: err }, 'error');
      setStatus(`Could not copy the log (${err?.message ?? err}).`, 'error');
    }
  });
  try {
    state.sdk.Map.addLayer({
      layerName: LINE_LAYER,
      styleRules: [{ style: { strokeColor: '#00aaff', strokeWidth: 4, strokeOpacity: 0.8, strokeDashstyle: 'dash', pointerEvents: 'none' } }],
    });
  } catch (err) {
    log('could not add the drawn line layer', err);
  }
  state.ui.apply.addEventListener('click', onApplyClick);
  state.ui.gap.addEventListener('change', () => {
    recordLog('user.setting-changed', { setting: 'targetGapM', value: state.ui.gap.value });
    refreshStatus();
  });
  state.ui.sideGap.addEventListener('change', () => {
    recordLog('user.setting-changed', { setting: 'sideGapM', value: state.ui.sideGap.value });
    refreshStatus();
  });
  state.ui.widenOnly.addEventListener('change', () => {
    recordLog('user.setting-changed', { setting: 'widenOnly', value: state.ui.widenOnly.checked });
    refreshStatus();
  });
  state.ui.mode.addEventListener('change', () => {
    recordLog('user.setting-changed', { setting: 'mode', value: state.ui.mode.value });
    refreshStatus();
  });
  state.sdk.Events.on({
    eventName: 'wme-selection-changed',
    eventHandler: () => {
      clearTimeout(state.selectionTimer);
      state.selectionTimer = setTimeout(refreshStatus, 150);
    },
  });
  refreshStatus();
}

export { initUi };
