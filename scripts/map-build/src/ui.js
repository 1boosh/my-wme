/*
 * What it does: Provides the panel, selection, build, and styles module boundary.
 * Why it exists: Makes the UI responsibilities visible in src/ without changing
 * shared state or the original render/execution order.
 * What problem it solves: Keeps UI startup aligned with the app's initialization
 * sequence instead of introducing a second entry point.
 */
export { init } from './app.js';
