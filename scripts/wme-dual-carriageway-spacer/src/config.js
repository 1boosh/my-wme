/*
 * Configuration and shared script state.
 *
 * What it does: Defines script constants, the target-settings shape, and mutable
 * state shared by the modules.
 * Why it exists: Keeps IDs, limits, persistence, and runtime state in one place
 * instead of recreating module-local copies.
 * What problem it solves: Prevents settings and SDK/UI state from drifting
 * between geometry, action, and interface modules.
 */

export const SCRIPT_ID = 'wme-dual-carriageway-spacer';
export const SCRIPT_NAME = 'WME Dual Carriageway Spacer';
export const STORAGE_KEY = 'WME_DCSpacer';
export const DEFAULTS = { gap: 16, sideGap: 16, widenOnly: false, keepRoundabout: true };
export const EARTH_RADIUS_M = 6371008.8;
export const MAX_PLAUSIBLE_GAP_M = 150;
export const MIN_TARGET_M = 2;
export const MAX_TARGET_M = 100;
// Distance past each end of the drawn line over which roads ease back to the automatic result.
export const LINE_BLEND_M = 30;
// Roads farther than this beyond their target offset from the line are not pulled to it.
export const LINE_REACH_M = 60;
export const LINE_LAYER = 'dcs-drawn-centerline';

export const state = {
  sdk: null,
  bootstrapped: false,
  bootstrapping: false,
  settings: { ...DEFAULTS },
  ui: null,
  selectionTimer: null,
  lastSelectionKey: '',
  lastLoggedSelectionKey: null,
  manualCenterlineLL: null,
  drawingCenterline: false,
};

export const log = (...args) => console.log(`${SCRIPT_NAME}:`, ...args);

// What it does: Reads persisted gap and checkbox choices from localStorage.
// Why it exists: Preserves the script's user preferences between WME sessions.
// What problem it solves: Defaults are restored safely when storage is absent or malformed.
export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) state.settings = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch (err) {
    log('could not read saved settings', err);
  }
}

// What it does: Writes the current settings snapshot to localStorage.
// Why it exists: Keeps UI choices persistent without involving WME actions.
// What problem it solves: Avoids losing user preferences while the script is reloaded.
export function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
  } catch (err) {
    log('could not save settings', err);
  }
}
