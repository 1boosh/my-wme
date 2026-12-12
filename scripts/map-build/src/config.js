/*
 * What it does: Re-exports the application entry used by configuration-oriented
 * setup and exposes no independent mutable state.
 * Why it exists: Keeps the configuration responsibility discoverable in the
 * module layout without duplicating thresholds or shared state.
 * What problem it solves: Prevents configuration values from drifting into a
 * second copy while the original section 1 remains the single source of truth.
 */
export { init } from './app.js';
