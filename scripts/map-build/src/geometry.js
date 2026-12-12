/*
 * What it does: Provides the geometry and coordinate module boundary.
 * Why it exists: Corresponds to the original core geometry section while keeping
 * the implementation in the app module to preserve lexical scope.
 * What problem it solves: Avoids duplicated helpers or broken cross-section
 * bindings during the ES module refactor.
 */
export { init } from './app.js';
