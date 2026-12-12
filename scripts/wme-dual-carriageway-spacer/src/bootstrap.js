/*
 * SDK bootstrap and initialization.
 *
 * What it does: Waits for WME SDK readiness, initializes the SDK plus transaction
 * integration, loads settings, and starts the sidebar UI.
 * Why it exists: SDK objects are not available synchronously during userscript startup.
 * What problem it solves: Preserves the existing retry and ready-event behavior and
 * the optional sdk-plus single-undo-step enhancement.
 */

import { loadSettings, log, SCRIPT_ID, SCRIPT_NAME, state } from './config.js';
import { stateFlag } from './sdk.js';
import { initUi } from './ui.js';

export async function bootstrap() {
  try {
    const wmeSdk = unsafeWindow.getWmeSdk({ scriptId: SCRIPT_ID, scriptName: SCRIPT_NAME });

    try {
      const plus = await initWmeSdkPlus(wmeSdk, { hooks: ['Editing.Transactions'] });
      if (plus) state.sdk = plus;
    } catch (err) {
      log('wme-sdk-plus unavailable - edits will be separate undo steps', err);
    }
    if (!state.sdk) state.sdk = wmeSdk;

    if (!stateFlag('isReady')) await state.sdk.Events.once({ eventName: 'wme-ready' });
    loadSettings();
    await initUi();
  } catch (err) {
    console.error(`${SCRIPT_NAME}: bootstrap failed`, err);
  }
}

export function waitForSdk() {
  if (!unsafeWindow.SDK_INITIALIZED) {
    setTimeout(waitForSdk, 500);
    return;
  }
  unsafeWindow.SDK_INITIALIZED.then(bootstrap).catch((err) => {
    console.error(`${SCRIPT_NAME}: SDK initialization failed`, err);
  });
}
