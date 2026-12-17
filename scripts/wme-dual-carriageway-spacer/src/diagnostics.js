/*
 * Session diagnostics for support and issue investigation.
 *
 * What it does: Stores timestamped user interactions and script operation details
 * in a bounded in-memory log that can be copied from the sidebar.
 * Why it exists: A reproducible report needs both user choices and the exact WME
 * roads and connections the script inspected.
 * What problem it solves: Makes failures diagnosable without relying on console
 * history or asking the user to reconstruct every preceding step.
 */

const MAX_ENTRIES = 5000;
const entries = [];
let droppedEntries = 0;
let sequence = 0;

function normalize(value, seen = new WeakSet()) {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => normalize(item, seen));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, normalize(item, seen)])
  );
}

export function recordLog(event, details = {}, level = 'info') {
  const entry = {
    sequence: ++sequence,
    timestamp: new Date().toISOString(),
    level,
    event,
    details: normalize(details),
  };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) {
    entries.shift();
    droppedEntries++;
  }
  return entry;
}

export function serializeLog() {
  return JSON.stringify({
    format: 'wme-dual-carriageway-spacer-diagnostics',
    version: 1,
    exportedAt: new Date().toISOString(),
    droppedEntries,
    entries,
  }, null, 2);
}

export async function copyLogToClipboard() {
  recordLog('diagnostic-log.copy-requested');
  const text = serializeLog();
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return entries.length;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('Clipboard access is unavailable.');
  return entries.length;
}
