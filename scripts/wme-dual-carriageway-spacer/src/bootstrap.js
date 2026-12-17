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
import { recordLog } from './diagnostics.js';

export async function bootstrap() {
  // What it does: guarantees startup work executes only once across SDK and wme-ready signals.
  // Why it exists: both readiness paths can fire for the same editor session.
  // What problem it solves: prevents duplicate sidebar tabs and duplicate selection event handlers.
  if (state.bootstrapped || state.bootstrapping) return;
  state.bootstrapping = true;
  recordLog('bootstrap.started');

  try {
    // What it does: obtains the SDK only after WME exposes the userscript-ready state.
    // Why it exists: getWmeSdk and the WME DOM become available in differing startup orders.
    // What problem it solves: prevents bootstrap from running against an incomplete WME page.
    const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const W = page?.W || (typeof window !== 'undefined' ? window.W : undefined);
    const userscriptReady = W?.userscripts?.state?.isReady === true;
    if (typeof page.getWmeSdk !== 'function') throw new Error('getWmeSdk() was not found.');

    const wmeSdk = page.getWmeSdk({
      scriptId: SCRIPT_ID,
      scriptName: SCRIPT_NAME
    });

    try {
      const plus = typeof initWmeSdkPlus === 'function'
        ? await initWmeSdkPlus(wmeSdk, { hooks: ['Editing.Transactions'] })
        : null;
      if (plus) state.sdk = plus;
    } catch (err) {
      log('wme-sdk-plus unavailable - edits will be separate undo steps', err);
    }
    if (!state.sdk) state.sdk = wmeSdk;

    // What it does: skips the one-shot wme-ready wait when userscript readiness is already true.
    // Why it exists: document-idle userscripts can load after wme-ready was already dispatched.
    // What problem it solves: prevents bootstrap from hanging indefinitely after editor startup.
    if (!userscriptReady && !stateFlag('isReady')) {
      await state.sdk.Events.once({ eventName: 'wme-ready' });
    }
    loadSettings();
    recordLog('bootstrap.sdk-ready', { userscriptReady, sdkReady: stateFlag('isReady') });
    await initUi();
    state.bootstrapped = true;
    recordLog('bootstrap.completed');
  } catch (err) {
    console.error(`${SCRIPT_NAME}: bootstrap failed`, err);
    recordLog('bootstrap.failed', { error: err }, 'error');
  } finally {
    state.bootstrapping = false;
  }
}

export function waitForSdk() {
  const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const W = page?.W || (typeof window !== 'undefined' ? window.W : undefined);
  const ready =
    W?.userscripts?.state?.isReady === true ||
    stateFlag('isReady');

  if (typeof page.getWmeSdk === 'function' && (ready || page.SDK_INITIALIZED)) {
    recordLog('bootstrap.readiness-detected', { ready, sdkInitialized: !!page.SDK_INITIALIZED });
    if (page.SDK_INITIALIZED) {
      page.SDK_INITIALIZED.then(bootstrap).catch((err) => {
        console.error(`${SCRIPT_NAME}: SDK initialization failed`, err);
        recordLog('bootstrap.sdk-initialization-failed', { error: err }, 'error');
      });
    } else {
      bootstrap();
    }
    return;
  }

  // What it does: listens for WME readiness and retries while the SDK initializes.
  // Why it exists: WME-ready may fire before SDK_INITIALIZED or userscripts state may be the first ready signal.
  // What problem it solves: keeps the sidebar bootstrap alive instead of ending on a missing startup promise.
  page.addEventListener?.('wme-ready', () => bootstrap(), { once: true });
  setTimeout(waitForSdk, 500);
}
