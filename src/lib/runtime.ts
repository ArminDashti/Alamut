/**
 * Runtime detection: browser PWA, Electron desktop wrapper, or Tauri 2 shell.
 *
 * The React app itself is unchanged — this module just tells it where to
 * find alamut-api and whether a desktop bridge (`window.alamut`) is
 * available so Settings can use native helpers.
 */

export type Runtime = "browser" | "electron" | "tauri";

export function isElectronRuntime(): boolean {
  if (typeof navigator === "undefined") return false;
  return /electron/i.test(navigator.userAgent || "");
}

export function isTauriRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as { __TAURI__?: unknown; __TAURI_INTERNALS__?: unknown };
  return Boolean(w.__TAURI__ || w.__TAURI_INTERNALS__);
}

export function runtime(): Runtime {
  if (isTauriRuntime()) return "tauri";
  return isElectronRuntime() ? "electron" : "browser";
}
