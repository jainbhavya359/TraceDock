/**
 * @tracedock-dev/browser — Safe ID & session storage helpers.
 *
 * Self-contained (zero imports from `@tracedock-dev/core`) so the gzipped browser
 * bundle stays strictly `< 5KB`.
 */

const VISITOR_KEY = "td_vid";
const SESSION_KEY = "td_sid";
const SESSION_TS_KEY = "td_sts";
const SESSION_IDLE_MS = 30 * 60 * 1000;

const mem = new Map<string, string>();

function readStore(kind: "local" | "session", key: string): string | null {
  try {
    const s = kind === "local" ? window.localStorage : window.sessionStorage;
    return s.getItem(key);
  } catch {
    return mem.get(key) ?? null;
  }
}

function writeStore(kind: "local" | "session", key: string, val: string): void {
  try {
    const s = kind === "local" ? window.localStorage : window.sessionStorage;
    s.setItem(key, val);
  } catch {
    mem.set(key, val);
  }
}

export function hexId(bytes: number): string {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  let out = "";
  for (let i = 0; i < arr.length; i++) {
    out += (arr[i] ?? 0).toString(16).padStart(2, "0");
  }
  return out;
}

export function getVisitorId(): string {
  const existing = readStore("local", VISITOR_KEY);
  if (existing) return existing;
  const fresh = hexId(16);
  writeStore("local", VISITOR_KEY, fresh);
  return fresh;
}

/**
 * Returns a session ID that rolls over after 30 minutes of inactivity.
 */
export function getSessionId(now = Date.now()): string {
  const existing = readStore("session", SESSION_KEY);
  const last = Number(readStore("session", SESSION_TS_KEY) || "0");
  if (existing && last > 0 && now - last < SESSION_IDLE_MS) {
    writeStore("session", SESSION_TS_KEY, String(now));
    return existing;
  }
  const fresh = hexId(12);
  writeStore("session", SESSION_KEY, fresh);
  writeStore("session", SESSION_TS_KEY, String(now));
  return fresh;
}

/**
 * Compact 16-hex FNV-1a fingerprint matching `@tracedock-dev/core` normalization
 * intent while keeping the browser bundle tiny.
 */
export function quickFingerprint(name: string, msg: string, stack = ""): string {
  const cleanMsg = msg
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/\b\d+\b/g, "<n>")
    .toLowerCase()
    .slice(0, 180);
  const topLine = stack.split("\n").find((l) => l.includes("at "))?.trim().slice(0, 120) ?? "";
  const input = `${name.toLowerCase()}::${topLine}::${cleanMsg}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
