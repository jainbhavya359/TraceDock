/**
 * @tracedock-dev/core — Deterministic error fingerprinting.
 *
 * Why normalize before hashing:
 * Raw error messages contain dynamic noise (`User 507f1f77bcf86cd799439011 not found`,
 * `Invoice #48219 failed`). Grouping by raw text creates thousands of duplicate
 * alerts for a single bug. Stripping dynamic tokens and keeping the top app stack
 * frames produces stable group IDs across deploys and requests.
 *
 * Why dual 32-bit FNV-1a instead of Web Crypto SHA-256:
 * SHA-256 via `crypto.subtle` is async, whereas fingerprinting must run
 * synchronously inside hot catch blocks and browser `window.onerror` handlers.
 * A 64-bit FNV-1a pair gives vanishingly low collision probability in ~15 lines
 * with zero runtime dependencies.
 */

export interface FingerprintInput {
  errorName: string;
  message: string;
  stack?: string | undefined;
  route?: string | undefined;
}

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const OBJECT_ID_RE = /\b[0-9a-f]{24}\b/gi;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const URL_RE = /https?:\/\/[^\s"'<>)]+/gi;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const HEX_TOKEN_RE = /\b0x[0-9a-f]+\b/gi;
const LONG_HEX_RE = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{12,}\b/gi;
const NUMBER_RE = /\b\d+\b/g;
const WHITESPACE_RE = /\s+/g;

const LIBRARY_FRAME_RE =
  /(?:node:internal|node_modules\/|node_modules\\|@tracedock(?:-dev)?\/|@tracedock(?:-dev)?\\|\(internal\/|webpack-internal:)/i;

/**
 * Normalizes dynamic values out of an error message so equivalent errors hash
 * identically.
 */
export function normalizeErrorMessage(message: string): string {
  return message
    .replace(URL_RE, "<url>")
    .replace(EMAIL_RE, "<email>")
    .replace(UUID_RE, "<uuid>")
    .replace(OBJECT_ID_RE, "<id>")
    .replace(HEX_TOKEN_RE, "<hex>")
    .replace(LONG_HEX_RE, "<hex>")
    .replace(IPV4_RE, "<ip>")
    .replace(NUMBER_RE, "<n>")
    .replace(WHITESPACE_RE, " ")
    .trim()
    .toLowerCase();
}

/**
 * Normalizes a single stack frame line to `<fn>@<relative-file>`.
 * Drops line/column numbers so minor unrelated edits above the bug don't split
 * the error group in half.
 */
function normalizeFrame(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("at ")) return null;

  // Matches both `at fn (path:line:col)` and `at path:line:col`.
  const match = /^at\s+(?:([^\s(]+)\s+\()?([^()]+?)(?::\d+:\d+)?\)?$/.exec(trimmed);
  if (!match) return null;

  const fnName = (match[1] ?? "<anon>").replace(/^async\s+/, "").trim();
  let filePath = (match[2] ?? "").replace(/\\/g, "/");

  // Keep only the last 3 path segments so `/Users/alice/app/src/a.ts` and
  // `/var/task/src/a.ts` (different machines / containers) hash the same.
  const segments = filePath.split("/").filter(Boolean);
  if (segments.length > 3) {
    filePath = segments.slice(-3).join("/");
  }

  return `${fnName}@${filePath}`.toLowerCase();
}

/**
 * Extracts up to `maxFrames` meaningful application stack frames.
 * Falls back to library frames only when no app frames are present.
 */
export function extractTopFrames(stack: string | undefined, maxFrames = 3): string[] {
  if (!stack) return [];
  const lines = stack.split("\n");
  const appFrames: string[] = [];
  const fallbackFrames: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("at ")) continue;

    const normalized = normalizeFrame(trimmed);
    if (!normalized) continue;

    if (LIBRARY_FRAME_RE.test(trimmed)) {
      if (fallbackFrames.length < maxFrames) fallbackFrames.push(normalized);
    } else {
      appFrames.push(normalized);
      if (appFrames.length >= maxFrames) break;
    }
  }

  return appFrames.length > 0 ? appFrames : fallbackFrames;
}

/**
 * Computes a stable 16-char lowercase hex hash (two independent 32-bit FNV-1a
 * passes with distinct offset bases).
 */
export function hash64Hex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;

  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);

    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }

  const p1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const p2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `${p1}${p2}`;
}

/**
 * Produces a deterministic fingerprint grouping equivalent errors together.
 */
export function computeErrorFingerprint(input: FingerprintInput): string {
  const normalizedName = (input.errorName || "Error").trim().toLowerCase();
  const normalizedMsg = normalizeErrorMessage(input.message || "");
  const frames = extractTopFrames(input.stack, 3);
  const route = input.route ? input.route.trim().toLowerCase() : "";

  // When we have app stack frames, anchor primarily on name + frames + message
  // so the exact same helper bug thrown across two routes still groups cleanly.
  const parts =
    frames.length > 0
      ? [normalizedName, frames.join("|"), normalizedMsg.slice(0, 180)]
      : [normalizedName, route, normalizedMsg.slice(0, 240)];

  return hash64Hex(parts.join("::"));
}
