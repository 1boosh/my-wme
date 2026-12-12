/*
 * What it does: Provides the WME action and mutation module boundary.
 * Why it exists: Keeps SDK/DataModel actions grouped with their pre-validation
 * and created-segment bookkeeping architecture.
 * What problem it solves: Prevents action safety checks or owner re-keying logic
 * from being duplicated outside the original save-safe implementation.
 */
export { init } from './app.js';
