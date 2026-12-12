/*
 * Script entry point.
 *
 * What it does: Imports the bootstrap module and starts the WME SDK wait loop.
 * Why it exists: Keeps main.js limited to initialization after the implementation
 * has been divided into cohesive ES modules.
 * What problem it solves: Makes module ownership explicit and prevents behavior code
 * from accumulating again in the entry file.
 */

import { waitForSdk } from './bootstrap.js';

waitForSdk();
