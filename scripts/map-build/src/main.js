console.log('[WMEgypt Map Build] Bundle loaded');

/*
 * What it does: Imports the application entry function and invokes it immediately.
 * Why it exists: Keeps startup deterministic while implementation stays in app.js.
 * What problem it solves: Ensures the bundled userscript reaches UI initialization
 * instead of loading silently without calling the refactored init function.
 */
import { init } from './app.js';

init();
