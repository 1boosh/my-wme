/*
 * What it does: Provides the junction and topology module boundary.
 * Why it exists: Matches the original junction section and keeps SDK mutations
 * with their validated application flow.
 * What problem it solves: Prevents splitting atomic junction actions across
 * modules where action history or WME state could become inconsistent.
 */
export { init } from './app.js';
