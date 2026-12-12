/*
 * What it does: Initializes the WMEgypt Map Build userscript.
 * Why it exists: Keeps the ES module entry point separate from the application
 * implementation and makes startup order explicit.
 * What problem it solves: The bundled userscript has one clear entry point while
 * the implementation remains safely grouped in cohesive application modules.
 */
import { init } from './app.js';

init();
