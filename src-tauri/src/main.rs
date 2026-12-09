//! Alamut desktop shell (Tauri 2).
//!
//! Wraps the same React dashboard that the browser PWA and the Electron shell
//! load. The webview talks to `alamut-api` over HTTP/WebSocket exactly like the
//! PWA; this shell only creates the window, injects a small `window.alamut`
//! bridge (API URL, open data folder, external links, quit), and forwards a few
//! native actions to the OS.
//!
//! The API origin can be overridden with `ALAMUT_API_URL` (or `ALAMUT_API_BASE`);
//! otherwise it defaults to `http://127.0.0.1:28437`.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};

const DEFAULT_API_URL: &str = "http://127.0.0.1:28437";

fn api_url() -> String {
    std::env::var("ALAMUT_API_URL")
        .ok()
        .or_else(|| std::env::var("ALAMUT_API_BASE").ok())
        .map(|value| value.trim().trim_end_matches('/').to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| DEFAULT_API_URL.to_string())
}

/// Script injected before the dashboard loads, so `window.alamut` exists by the
/// time `src/lib/api.ts` resolves `API_BASE` at module-init time.
fn bridge_script(api_url: &str) -> String {
    let api_literal = serde_json::to_string(api_url).unwrap_or_else(|_| "\"http://127.0.0.1:28437\"".into());
    format!(
        r#"(function () {{
  const apiUrl = {api_literal};
  Object.defineProperty(window, "__ALAMUT_API_URL__", {{ value: apiUrl, configurable: true }});

  const invoke = (command, args) => window.__TAURI__.core.invoke(command, args);
  const call = (command, args) => {{
    try {{
      const result = invoke(command, args);
      if (result && typeof result.catch === "function") result.catch((e) => console.error("alamut:", e));
      return result;
    }} catch (e) {{
      console.error("alamut:", e);
      return Promise.resolve();
    }}
  }};

  window.alamut = {{
    getApiUrlSync: () => apiUrl,
    getApiUrl: async () => apiUrl,
    openDataDir: async () => {{
      try {{
        const res = await fetch(apiUrl + "/api/data-dir");
        const body = await res.json();
        if (body && body.path) await invoke("alamut_open_path", {{ path: body.path }});
      }} catch (e) {{
        console.error("alamut: openDataDir failed", e);
      }}
    }},
    openExternal: (url) => {{ call("alamut_open_external", {{ url }}); }},
    quit: () => {{ call("alamut_quit"); }},
  }};

  const openExternal = (url) => {{
    if (typeof url === "string" && /^https?:\/\//i.test(url)) {{
      call("alamut_open_external", {{ url }});
      return true;
    }}
    return false;
  }};

  const interceptLinks = () => {{
    document.addEventListener("click", (event) => {{
      const node = event.target;
      const anchor = node && node.closest ? node.closest("a[href]") : null;
      if (!anchor) return;
      const href = anchor.href || "";
      const wantsNewTab = anchor.target === "_blank" || (anchor.rel || "").includes("noreferrer");
      if (wantsNewTab && openExternal(href)) event.preventDefault();
    }}, true);
  }};

  if (document.readyState === "loading") {{
    document.addEventListener("DOMContentLoaded", interceptLinks, {{ once: true }});
  }} else {{
    interceptLinks();
  }}

  const originalOpen = window.open;
  window.open = function (url, ...rest) {{
    if (typeof url === "string" && openExternal(url)) return null;
    return originalOpen.call(window, url, ...rest);
  }};
}})();"#
    )
}

/// Open a file or folder with the OS default handler.
///
/// The renderer resolves the data directory through the API first and passes
/// the concrete path here, so the shell never needs its own HTTP client.
#[tauri::command]
fn alamut_open_path(path: String) -> Result<(), String> {
    let path = path.trim();
    if path.is_empty() {
        return Err("empty path".into());
    }
    shell_open(path)
}

/// Open an http(s) URL in the system browser.
#[tauri::command]
fn alamut_open_external(url: String) -> Result<(), String> {
    let url = url.trim();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("only http(s) URLs can be opened".into());
    }
    shell_open(url)
}

/// Quit the desktop shell (used by Settings).
#[tauri::command]
fn alamut_quit(app: AppHandle) {
    app.exit(0);
}

#[cfg(windows)]
fn shell_open(target: &str) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    fn wide(value: &str) -> Vec<u16> {
        std::ffi::OsStr::new(value)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    let operation = wide("open");
    let file = wide(target);
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            operation.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    } as isize;

    if result > 32 {
        Ok(())
    } else {
        Err(format!("ShellExecuteW failed with code {result}"))
    }
}

#[cfg(not(windows))]
fn shell_open(target: &str) -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(opener)
        .arg(target)
        .spawn()
        .map(|_| ())
        .map_err(|err| err.to_string())
}

fn main() {
    let api_url = api_url();

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            alamut_open_path,
            alamut_open_external,
            alamut_quit
        ])
        .setup(move |app| {
            let script = bridge_script(&api_url);
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Alamut")
                .inner_size(1280.0, 820.0)
                .min_inner_size(980.0, 640.0)
                .resizable(true)
                .initialization_script(script)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Alamut desktop");
}
