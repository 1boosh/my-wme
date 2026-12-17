console.log('[WME Dual Carriageway Spacer] Bundle loaded');

/*
 * What it does: Imports the bootstrap module and starts the WME SDK wait loop.
 * Why it exists: Keeps main.js limited to initialization after implementation is
 * divided into cohesive ES modules.
 * What problem it solves: Makes startup verifiable and prevents behavior code
 * from accumulating again in the entry file.
 */

import { waitForSdk } from './bootstrap.js';
import { recordLog } from './diagnostics.js';

recordLog('script.bundle-loaded', {
  page: window.location.href,
  userAgent: navigator.userAgent,
});

waitForSdk();
