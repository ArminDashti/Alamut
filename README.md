<p align="center">
  <img src="public/icons/icon-512.png" alt="Alamut logo" width="120" />
</p>

<h1 align="center">Alamut</h1>

<p align="center">
  Local-first system and network monitoring for Windows — one service, a web dashboard, and a terminal client.
</p>

<p align="center">
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%2B-0078D4?logo=windows&logoColor=white" />
  <img alt="Rust" src="https://img.shields.io/badge/Rust-2021-000000?logo=rust" />
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" />
  <img alt="License" src="https://img.shields.io/badge/license-MIT-green" />
</p>

---

Alamut collects system and network metrics on a Windows machine, stores their history locally in SQLite, and serves them to a web dashboard and a terminal UI. It runs as a single Windows service that owns the API and the WebUI, starts with Windows, and restarts automatically on failure.

Everything binds to localhost. The only outbound traffic comes from tools you start yourself: ping, traceroute, DNS lookup, HTTP latency checks, speedtest, and IP lookup.

<p align="center">
  <img src="docs/screenshots/dashboard.png" alt="Alamut dashboard showing live CPU, memory, disk, and network gauges beside traffic and system summaries" width="960" />
</p>

## Features

**System**

- CPU load, per-core usage, clocks, temperature, and history
- Memory usage and page-file activity
- Disk capacity, throughput, and temperature
- Thermal sensors for CPU, motherboard, memory, and NVMe (through a LibreHardwareMonitor helper)
- Power and battery state
- Full hardware inventory: CPU, memory, storage, graphics, motherboard, and OS

**Network**

- Per-adapter throughput, link state, and link events
- ICMP and HTTP latency, with history and per-period breakdown
- Top applications and hosts by traffic, with per-app / per-host history, heatmaps, and per-IP drill-down details
- Ping, traceroute, nslookup, and Ookla speedtest with live streamed output
- Public IP details with country and provider information

**Management**

- User and machine environment variables: list, search, add, edit, and delete from the dashboard
- Settings for capture mode, polling intervals, ping/HTTP targets, traffic filters, ignore lists, retention, and themes
- Per-application icon resolution and caching

**Interfaces**

- React single-page dashboard, installable as a PWA
- Full-screen terminal UI and scriptable headless commands (`--json`)
- Optional desktop shells: Tauri 2 (`src-tauri/`) and Electron (`electron/`), both wrapping the same dashboard
- JSON-RPC API over HTTP plus a WebSocket for streaming tools

## Screenshots

**System** — per-core load, clocks, temperature history, and per-sensor thermals.

![System page showing CPU load history, cores, top processes, and thermal sensors](docs/screenshots/cpu.png)

**Apps** — traffic per application with an hourly heatmap.

![Apps page showing total traffic and an application traffic heatmap](docs/screenshots/apps.png)

**Latency** — ICMP round-trip history and recent probes per target.

![Latency page showing ICMP round-trip chart and recent probes](docs/screenshots/latency.png)

## Architecture

```text
  Browser (WebUI)            POST /api/rpc
  --------------------->  +---------------------------+
                          |  alamut-api               |
  alamut-cli (TUI/CLI)     |  127.0.0.1:28437          |
  --------------------->  |                           |
                          |  collectors -> SQLite     |
                          |  tools     -> WebSocket   |
                          +-------------+-------------+
                                        |
                                   alamut-hwmon.exe
                                (thermal sensors only)
```

The API is the only process that touches hardware, runs tools, or writes history. The dashboard renders data; it does no collection of its own.

| Crate | Responsibility |
| --- | --- |
| `alamut-core` | Types, settings, SQLite storage, history helpers, RPC contracts |
| `alamut-collectors` | NIC, CPU, memory, disk, thermal, latency, environment, and process-traffic collectors |
| `alamut-api` | Windows service, HTTP/WebSocket server, RPC dispatch |
| `alamut-cli` | Terminal UI and headless commands |

## Dashboard

| Page | Contents |
| --- | --- |
| Dashboard | Service status, live gauges, throughput, and adapter summary |
| Hardware info | CPU, memory, storage, graphics, motherboard, and OS inventory |
| NICs | Per-adapter table, link state, Wi-Fi details, and usage history |
| System | CPU, memory, storage, and power pages with history charts |
| Latency | ICMP and HTTP latency, per-period breakdown, and link events |
| Speedtest | Ookla results and history |
| Apps | Top applications by traffic with a usage heatmap |
| Hosts / IP | Traffic grouped by remote IP or host, with per-IP details on click |
| Environment | User and machine environment variables with search and editing |
| Tools | Interactive nslookup, latency (ping / HTTP), and traceroute |
| Settings | Startup, capture, polling, targets, filters, retention, themes, and storage |

## Requirements

- Windows 10 or later (x64)
- Administrator rights to install or update the service
- [Rust](https://rustup.rs/) toolchain (edition 2021) to build the service and CLI
- Node.js 20+ to build the dashboard
- WebView2 runtime for the Tauri desktop shell (preinstalled on Windows 11 and current Windows 10)
- .NET 8 runtime for the optional thermal helper (published automatically during `cargo build`)

## Installation

1. Clone the repository.

   ```powershell
   git clone https://github.com/ArminDashti/Alamut.git
   cd Alamut
   ```

2. Build the dashboard and binaries.

   ```powershell
   npm install
   npm run build
   cargo build --release -p alamut-api -p alamut-cli
   ```

3. In an **elevated** Command Prompt, install or update the service.

   ```bat
   .\alamut.bat reinstall
   ```

   This stops the previous service, copies the API, the thermal helper, the speedtest CLI, and the built dashboard into `%LOCALAPPDATA%\Alamut`, registers the `Alamut` service, and starts it.

4. Open the dashboard at <http://alamut.local> or <http://127.0.0.1:28437>.

To change the data location, set the machine variable `ALAMUT_API_DATA_DIR` before installing, for example `C:\Users\<user>\AppData\Local\Alamut\data`.

### Desktop app (Tauri 2)

The Tauri shell loads the same built dashboard and talks to the local `alamut-api` service over HTTP/WebSocket, so the service must be running (installed above or `cargo run -p alamut-api`).

```powershell
# Live development: starts Vite on 127.0.0.1:28438 and opens the Tauri window
npm run desktop

# Release build + NSIS installer (runs `npm run build` first)
npm run desktop:build
```

The API origin defaults to `http://127.0.0.1:28437`; override it with `ALAMUT_API_URL` when launching the desktop binary. The installer is written to `src-tauri/target/release/bundle/nsis/`. The browser PWA and the Electron shell keep working unchanged from the same source tree.

### Thermal sensors

CPU, motherboard, and DIMM temperatures require the signed [PawnIO](https://pawnio.eu/) driver, which LibreHardwareMonitor 0.9.6 uses in place of the legacy WinRing0 driver. Without it, Alamut still reports NVMe, GPU, and battery sensors. Nothing else in the application needs a kernel driver.

If Windows Defender's Controlled Folder Access is enabled, it can block `alamut-hwmon.exe` from reading memory (event 1127) and interrupt temperature collection. Allow only that helper once from an elevated shell:

```bat
.\alamut.bat defender
```

Undo with `.\alamut.bat defender --remove`. No Defender folder exclusion is used.

## CLI

The batch wrapper `alamut.bat` resolves the built binaries for you (the repository does not use PowerShell scripts):

```bat
.\alamut.bat status
.\alamut.bat overview
.\alamut.bat network live
.\alamut.bat tui
.\alamut.bat help
```

| Command | Purpose |
| --- | --- |
| `start` / `stop` | Start or stop the API service |
| `status` | Service state |
| `install` / `reinstall` | Copy binaries and dashboard, register the service |
| `overview` | Service, CPU, memory, disks, and adapters at a glance |
| `network live` | Stream per-adapter throughput |
| `tui` | Full-screen terminal dashboard |
| `update` | Rebuild release binaries and dashboard, then reinstall |
| `defender` | Allow the thermal helper in Defender Controlled Folder Access (`--remove` undoes it) |
| `remove --purge` | Uninstall and delete the data directory |

Headless commands accept `--json` for scripting. See [CLI.md](CLI.md) for the full reference and the TUI key map (`1`–`7`, `Tab`, `r`, `?`, `q`).

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `ALAMUT_API_BIND` | `127.0.0.1:28437` | API listen address |
| `ALAMUT_IPINFO_KEY` | unset | API key sent as `X-API-Key` and `Authorization: Bearer` to a custom IP lookup endpoint |
| `ALAMUT_IPINFO_BASE` | unset | Custom IP lookup base URL, tried before the built-in free providers (ipwho.is → ipapi.co → ip-api.com) |
| `ALAMUT_API_DATA_DIR` | `%LOCALAPPDATA%\Alamut\data\` | Data directory and SQLite database |
| `ALAMUT_API_URL` / `ALAMUT_API_BASE` | `http://127.0.0.1:28437` | Endpoint used by the CLI |
| `ALAMUT_HWMON_PATH` | next to `alamut-api.exe` | Override the thermal helper path |
| `VITE_ALAMUT_API_URL` | same origin in development | API origin for the dashboard build |

Runtime state such as the WebUI port and install directory lives in `%LOCALAPPDATA%\Alamut\config.json`.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Liveness check |
| `GET` | `/api/data-dir` | Data directory path |
| `POST` | `/api/rpc` | JSON-RPC request and response |
| `WS` | `/api/ws/tools` | Streaming ping, traceroute, speedtest, and IP lookup |

RPC methods cover status, settings, adapters, bandwidth and latency history, application and host traffic, environment variables, system snapshots and history, hardware inventory, thermals, and the network tools. See [docs/endpoints.md](docs/endpoints.md) for the method list and payload shapes.

## Development

Run the API in the foreground:

```powershell
cargo run -p alamut-api -- run
```

Run the dashboard with hot reload (proxies `/api` to the API):

```powershell
npm run dev
```

Build for release:

```powershell
cargo build --release -p alamut-api -p alamut-cli
npm run build
```

If the Rust toolchain links against MSVC instead of GNU, pass `--target x86_64-pc-windows-msvc`.

## Repository layout

| Path | Contents |
| --- | --- |
| `crates/`, `Cargo.toml` | Rust workspace: core, collectors, API service, CLI |
| `tools/alamut-hwmon/` | .NET thermal helper around LibreHardwareMonitor |
| `src/`, `public/`, `index.html` | React + Vite + Tailwind dashboard |
| `src-tauri/` | Tauri 2 desktop shell |
| `electron/`, `electron-builder.json` | Optional Electron desktop shell |
| `scripts/` | Maintenance helpers |
| `docs/` | Collector, core, endpoint, and code-signing notes |
| `alamut.bat` | CLI wrapper (batch) |

## Data and privacy

- History is stored locally in `alamut-web.db`; nothing is uploaded.
- The API and dashboard bind to `127.0.0.1` only.
- No telemetry, analytics, or accounts.
- Deleting the data directory removes all history.
- System metrics use dual retention: compact raw samples are kept for about three days, and hourly rollups (avg / min / max / count) for about ninety days. Both windows are configurable in Settings.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `alamut` not found | Use `.\alamut.bat`, or open a new terminal after adding the shim to `PATH` |
| Service changes fail | Run the terminal as Administrator |
| API unreachable | `.\alamut.bat status` |
| CPU or motherboard temperatures empty | Install the PawnIO driver, then restart the service |
| Defender blocks `alamut-hwmon.exe` (event 1127) | Run `.\alamut.bat defender` elevated to allow just that helper |

## Contributing

Issues and pull requests are welcome. Keep changes focused and describe the behaviour you changed. Before opening a pull request, run `cargo build` and `npm run build` from the repository root.

## License

MIT. See the `license` field in the workspace [Cargo.toml](Cargo.toml).

Author: Armin Dashti.
