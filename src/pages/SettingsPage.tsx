import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Check,
  Database,
  Filter,
  Info,
  Palette,
  PanelTop,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  getDataDir,
  rpc,
  type AppSettings,
  type AppTheme,
  type NicInfo,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { applyTheme } from "@/lib/theme";

type SectionId =
  | "general"
  | "appearance"
  | "collection"
  | "strip"
  | "filters"
  | "data"
  | "about";

const SECTIONS: {
  id: SectionId;
  label: string;
  icon: typeof Palette;
  title: string;
  description: string;
}[] = [
  {
    id: "general",
    label: "General",
    icon: SlidersHorizontal,
    title: "General",
    description: "Startup behavior and how Alamut captures traffic.",
  },
  {
    id: "appearance",
    label: "Appearance",
    icon: Palette,
    title: "Appearance",
    description: "Pick the color theme for the dashboard.",
  },
  {
    id: "collection",
    label: "Collection",
    icon: Activity,
    title: "Collection",
    description: "How often metrics are sampled, and what they are measured against.",
  },
  {
    id: "strip",
    label: "Taskbar strip",
    icon: PanelTop,
    title: "Taskbar strip",
    description: "Compact download and upload readout on the Windows taskbar.",
  },
  {
    id: "filters",
    label: "Filters",
    icon: Filter,
    title: "Filters",
    description: "Hide noise from the Apps and IP / Host views. Traffic is still captured.",
  },
  {
    id: "data",
    label: "Data & storage",
    icon: Database,
    title: "Data & storage",
    description: "Retention windows and where history lives.",
  },
  {
    id: "about",
    label: "About",
    icon: Info,
    title: "About Alamut",
    description: "Local network and system monitor for Windows.",
  },
];

const THEMES: { id: AppTheme; label: string; swatch: [string, string, string] }[] = [
  { id: "dark-plus", label: "Dark+", swatch: ["#1e1e1e", "#3794ff", "#252526"] },
  { id: "midnight", label: "Midnight", swatch: ["#0b1220", "#3d9cf0", "#121a2b"] },
  { id: "light", label: "Light", swatch: ["#f4f6fa", "#2563eb", "#ffffff"] },
  { id: "nord", label: "Nord", swatch: ["#2e3440", "#88c0d0", "#3b4252"] },
  { id: "dracula", label: "Dracula", swatch: ["#282a36", "#bd93f9", "#21222c"] },
  { id: "tokyo-night", label: "Tokyo Night", swatch: ["#1a1b26", "#7aa2f7", "#24283b"] },
];

const SECTION_KEYS: Record<Exclude<SectionId, "about">, (keyof AppSettings)[]> = {
  general: ["start_ui_with_windows"],
  appearance: ["theme"],
  collection: [
    "ping_interval_secs",
    "http_interval_secs",
    "bandwidth_interval_ms",
    "system_interval_ms",
    "system_persist_interval_ms",
    "ping_targets",
    "http_targets",
  ],
  strip: [
    "default_nic_id",
    "strip_slot",
    "strip_offset_px",
    "strip_width_px",
    "strip_font_px",
  ],
  filters: ["ignore_private_ips", "ignored_apps", "ignored_ips", "ignored_urls"],
  data: [
    "retention_raw_days",
    "system_raw_retention_days",
    "system_hourly_retention_days",
    "speedtest_cli_path",
  ],
};

function normalizeSettings(data: AppSettings): AppSettings {
  return {
    ...data,
    strip_width_px: data.strip_width_px ?? 110,
    strip_font_px: data.strip_font_px ?? 10,
    strip_slot: data.strip_slot ?? "widgets_start",
    strip_offset_px: data.strip_offset_px ?? 0,
    ignore_private_ips: data.ignore_private_ips ?? false,
    ignored_apps: data.ignored_apps ?? [],
    ignored_ips: data.ignored_ips ?? [],
    ignored_urls: data.ignored_urls ?? [],
    theme: data.theme ?? "dark-plus",
    system_interval_ms: data.system_interval_ms ?? 2000,
    system_persist_interval_ms: data.system_persist_interval_ms ?? 5000,
    system_raw_retention_days: data.system_raw_retention_days ?? 3,
    system_hourly_retention_days: data.system_hourly_retention_days ?? 90,
    capture_mode: "process",
  };
}

/** Mirrors the server-side clamps so the form never lies about what was saved. */
function clampSettings(data: AppSettings): AppSettings {
  return {
    ...data,
    ping_interval_secs: Math.min(3600, Math.max(2, data.ping_interval_secs)),
    http_interval_secs: Math.min(3600, Math.max(5, data.http_interval_secs)),
    bandwidth_interval_ms: Math.min(60_000, Math.max(250, data.bandwidth_interval_ms)),
    system_interval_ms: Math.max(500, data.system_interval_ms),
    system_persist_interval_ms: Math.max(1000, data.system_persist_interval_ms),
    retention_raw_days: Math.max(1, data.retention_raw_days),
    system_raw_retention_days: Math.max(1, data.system_raw_retention_days),
    system_hourly_retention_days: Math.max(1, data.system_hourly_retention_days),
    strip_width_px: Math.min(200, Math.max(80, data.strip_width_px)),
    strip_font_px: Math.min(14, Math.max(8, data.strip_font_px)),
    strip_offset_px: Math.min(200, Math.max(-40, data.strip_offset_px)),
  };
}

function Group({
  title,
  hint,
  children,
}: {
  title?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="apple-group">
      {title && (
        <div className="px-1 pb-1.5">
          <h3 className="apple-group-title !px-0 !pb-0">{title}</h3>
          {hint && (
            <p className="mt-1 text-xs leading-relaxed text-[var(--color-muted-foreground)]">
              {hint}
            </p>
          )}
        </div>
      )}
      <div className="apple-card">{children}</div>
    </section>
  );
}

function Row({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="apple-row">
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        {description && (
          <div className="mt-0.5 text-xs leading-relaxed text-[var(--color-muted-foreground)]">
            {description}
          </div>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function NumberField({
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix,
}: {
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  suffix: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <Input
        type="number"
        min={min}
        max={max}
        step={step}
        className="h-9 w-24 text-right tabular-nums"
        value={value}
        onChange={(e) => {
          const next = Number(e.target.value);
          onChange(Number.isFinite(next) ? next : min);
        }}
      />
      <span className="w-10 text-xs text-[var(--color-muted-foreground)]">{suffix}</span>
    </div>
  );
}

function ListEditor({
  label,
  placeholder,
  values,
  onChange,
}: {
  label: string;
  placeholder: string;
  values: string[];
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");

  const add = () => {
    const value = draft.trim();
    if (!value) return;
    if (!values.some((v) => v.toLowerCase() === value.toLowerCase())) {
      onChange([...values, value]);
    }
    setDraft("");
  };

  return (
    <div className="apple-row-block space-y-2">
      <div className="text-sm font-medium">{label}</div>
      <div className="flex gap-2">
        <Input
          value={draft}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button type="button" variant="outline" size="sm" onClick={add} disabled={!draft.trim()}>
          Add
        </Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {values.length === 0 ? (
          <span className="text-xs text-[var(--color-muted-foreground)]">None</span>
        ) : (
          values.map((value) => (
            <button
              key={value}
              type="button"
              className="apple-chip"
              onClick={() => onChange(values.filter((v) => v !== value))}
              title={`Remove ${value}`}
            >
              {value} ×
            </button>
          ))
        )}
      </div>
    </div>
  );
}

function OpenDataDirButton() {
  const alamut =
    typeof window !== "undefined"
      ? (window as unknown as { alamut?: { openDataDir?: () => Promise<void> } }).alamut
      : undefined;
  if (!alamut?.openDataDir) return null;
  return (
    <Button type="button" variant="outline" size="sm" onClick={() => void alamut.openDataDir?.()}>
      Open folder
    </Button>
  );
}

export function SettingsPage({ onClose }: { onClose?: () => void }) {
  const [saved, setSaved] = useState<AppSettings | null>(null);
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [nics, setNics] = useState<NicInfo[]>([]);
  const [dataDir, setDataDir] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<SectionId>("general");
  const statusTimer = useRef<number | null>(null);

  const reload = async () => {
    const [settingsRes, dir, nicRes] = await Promise.all([
      rpc<{ type: "Settings"; data: AppSettings }>({ method: "GetSettings" }),
      getDataDir(),
      rpc<{ type: "Nics"; data: NicInfo[] }>({ method: "ListNics" }),
    ]);
    const next = normalizeSettings(settingsRes.data);
    setSaved(next);
    setDraft(next);
    applyTheme(next.theme);
    setDataDir(dir);
    setNics(nicRes.data.filter((n) => n.media_type !== "Loopback"));
  };

  useEffect(() => {
    reload().catch((e) => setStatus(String(e)));
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimer.current) window.clearTimeout(statusTimer.current);
    };
  }, []);

  const report = (message: string) => {
    setStatus(message);
    if (statusTimer.current) window.clearTimeout(statusTimer.current);
    statusTimer.current = window.setTimeout(() => setStatus(null), 2600);
  };

  const patch = (next: Partial<AppSettings>) => {
    setDraft((current) => (current ? { ...current, ...next } : current));
  };

  const dirtyKeys = useMemo(() => {
    if (!saved || !draft) return [] as (keyof AppSettings)[];
    return (Object.keys(saved) as (keyof AppSettings)[]).filter(
      (key) => key !== "capture_mode" && JSON.stringify(saved[key]) !== JSON.stringify(draft[key]),
    );
  }, [saved, draft]);

  const dirty = dirtyKeys.length > 0;

  const sectionDirty = (id: SectionId) => {
    if (id === "about") return false;
    const keys = SECTION_KEYS[id];
    return keys.some((key) => dirtyKeys.includes(key));
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const next = clampSettings(normalizeSettings(draft));
      await rpc({ method: "SetSettings", params: { settings: next } });
      setSaved(next);
      setDraft(next);
      applyTheme(next.theme);
      report("All changes saved");
    } catch (e) {
      report(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    if (!saved) return;
    setDraft(saved);
    applyTheme(saved.theme);
    report("Changes discarded");
  };

  const shortcut = useRef<() => void>(() => {});
  shortcut.current = () => {
    if (dirty && !busy) void save();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        shortcut.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const chooseTheme = async (theme: AppTheme) => {
    if (!saved || !draft) return;
    applyTheme(theme);
    setDraft({ ...draft, theme });
    const next = { ...saved, theme };
    setSaved(next);
    try {
      await rpc({ method: "SetSettings", params: { settings: next } });
      report("Theme applied");
    } catch (e) {
      report(e instanceof Error ? e.message : String(e));
    }
  };

  const copyDataDir = async () => {
    try {
      await navigator.clipboard.writeText(dataDir);
      report("Data path copied");
    } catch {
      report("Could not copy the path");
    }
  };

  if (!draft || !saved) {
    return (
      <div className="flex h-[min(82vh,760px)] items-center justify-center text-sm text-[var(--color-muted-foreground)]">
        Loading settings…
      </div>
    );
  }

  const pendingCount = dirtyKeys.length;
  const activeSection = SECTIONS.find((s) => s.id === active) ?? SECTIONS[0];

  const renderSectionBody = (id: SectionId) => {
    switch (id) {
      case "general":
        return (
          <>
            <Group title="Startup">
              <Row
                label="Start UI with Windows"
                description="Collection runs in the alamut-api service regardless. This flag remembers whether the desktop dashboard should open at sign-in."
              >
                <Switch
                  checked={draft.start_ui_with_windows}
                  onCheckedChange={(checked) =>
                    patch({ start_ui_with_windows: checked })
                  }
                  aria-label="Start UI with Windows"
                />
              </Row>
            </Group>
            <Group title="Capture">
              <Row
                label="Capture mode"
                description="Per-process TCP throughput from Windows ESTATS, attributed to app and remote IP."
              >
                <span className="rounded-full bg-[var(--color-muted)] px-3 py-1 text-xs font-medium">
                  Process · TCP ESTATS
                </span>
              </Row>
            </Group>
          </>
        );

      case "appearance":
        return (
          <Group title="Theme">
            <div className="grid gap-3 p-3 sm:grid-cols-2 xl:grid-cols-3">
              {THEMES.map((theme) => {
                const activeTheme = draft.theme === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => void chooseTheme(theme.id)}
                    aria-pressed={activeTheme}
                    className={cn(
                      "apple-press rounded-xl border p-3 text-left",
                      activeTheme
                        ? "border-[var(--color-primary)] bg-[var(--color-muted)] ring-1 ring-[var(--color-primary)]"
                        : "border-[var(--color-border)] hover:bg-[var(--color-muted)]/50",
                    )}
                  >
                    <div
                      className="mb-3 flex h-14 items-end gap-1.5 rounded-lg border border-[var(--color-border)] p-2"
                      style={{ backgroundColor: theme.swatch[2] }}
                    >
                      <span
                        className="h-6 w-6 rounded-full border border-black/10"
                        style={{ backgroundColor: theme.swatch[1] }}
                      />
                      <span
                        className="h-full flex-1 rounded-md opacity-80"
                        style={{ backgroundColor: theme.swatch[0] }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{theme.label}</span>
                      {activeTheme && (
                        <span className="text-[11px] font-medium text-[var(--color-primary)]">
                          Active
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </Group>
        );

      case "collection":
        return (
          <>
            <Group title="Polling">
              <Row label="Ping interval" description="ICMP probes to each ping target.">
                <NumberField
                  value={draft.ping_interval_secs}
                  onChange={(v) => patch({ ping_interval_secs: v })}
                  min={2}
                  max={3600}
                  suffix="sec"
                />
              </Row>
              <Row label="HTTP interval" description="Latency checks to each HTTP target.">
                <NumberField
                  value={draft.http_interval_secs}
                  onChange={(v) => patch({ http_interval_secs: v })}
                  min={5}
                  max={3600}
                  suffix="sec"
                />
              </Row>
              <Row label="Bandwidth sample" description="How often adapter counters are read.">
                <NumberField
                  value={draft.bandwidth_interval_ms}
                  onChange={(v) => patch({ bandwidth_interval_ms: v })}
                  min={250}
                  max={60_000}
                  step={250}
                  suffix="ms"
                />
              </Row>
              <Row
                label="Live system refresh"
                description="CPU, memory, disk, and temperature snapshots on screen."
              >
                <NumberField
                  value={draft.system_interval_ms}
                  onChange={(v) => patch({ system_interval_ms: v })}
                  min={500}
                  max={60_000}
                  step={500}
                  suffix="ms"
                />
              </Row>
              <Row
                label="History write interval"
                description="How often system metrics are persisted to SQLite."
              >
                <NumberField
                  value={draft.system_persist_interval_ms}
                  onChange={(v) => patch({ system_persist_interval_ms: v })}
                  min={1000}
                  max={300_000}
                  step={1000}
                  suffix="ms"
                />
              </Row>
            </Group>

            <Group title="Ping targets" hint="Hosts or IPs probed for ICMP latency.">
              <ListEditor
                label="Hosts"
                placeholder="8.8.8.8"
                values={draft.ping_targets}
                onChange={(ping_targets) => patch({ ping_targets })}
              />
            </Group>

            <Group title="HTTP targets" hint="URLs checked for DNS, connect, TLS, and TTFB timings.">
              <ListEditor
                label="URLs"
                placeholder="https://example.com/health"
                values={draft.http_targets}
                onChange={(http_targets) => patch({ http_targets })}
              />
            </Group>
          </>
        );

      case "strip":
        return (
          <>
            <Group
              title="Position"
              hint="Prefers the gap between Widgets and Start; otherwise docks near the tray."
            >
              <Row label="Network interface">
                <select
                  className="apple-select w-56"
                  value={draft.default_nic_id ?? ""}
                  onChange={(e) => patch({ default_nic_id: e.target.value || null })}
                >
                  <option value="">All interfaces</option>
                  {nics.map((nic) => (
                    <option key={nic.id} value={nic.id}>
                      {nic.name}
                      {nic.oper_status !== "Up" ? ` (${nic.oper_status})` : ""}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="Slot" description="Anchor for the strip on the taskbar.">
                <div className="inline-flex items-center gap-1 rounded-full bg-[var(--color-muted)]/60 p-1">
                  {(
                    [
                      ["widgets_start", "Weather / Start"],
                      ["near_tray", "Near tray"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => patch({ strip_slot: value })}
                      className={cn(
                        "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                        draft.strip_slot === value
                          ? "bg-[var(--color-primary)] text-[var(--color-primary-foreground)]"
                          : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </Row>
            </Group>

            <Group title="Geometry">
              <Row label="Horizontal offset">
                <NumberField
                  value={draft.strip_offset_px}
                  onChange={(v) => patch({ strip_offset_px: v })}
                  min={-40}
                  max={200}
                  step={2}
                  suffix="px"
                />
              </Row>
              <Row label="Width">
                <NumberField
                  value={draft.strip_width_px}
                  onChange={(v) => patch({ strip_width_px: v })}
                  min={80}
                  max={200}
                  step={4}
                  suffix="px"
                />
              </Row>
              <Row label="Font size">
                <NumberField
                  value={draft.strip_font_px}
                  onChange={(v) => patch({ strip_font_px: v })}
                  min={8}
                  max={14}
                  suffix="px"
                />
              </Row>
            </Group>
          </>
        );

      case "filters":
        return (
          <>
            <Group title="Traffic filters">
              <Row
                label="Ignore private IPs"
                description="Hide RFC 1918 and link-local peers from IP / Host stats."
              >
                <Switch
                  checked={draft.ignore_private_ips}
                  onCheckedChange={(checked) => patch({ ignore_private_ips: checked })}
                  aria-label="Ignore private IPs"
                />
              </Row>
            </Group>

            <Group title="Ignore lists" hint="Hidden from Apps and IP / Host stats, still captured.">
              <ListEditor
                label="Applications"
                placeholder="chrome.exe"
                values={draft.ignored_apps}
                onChange={(ignored_apps) => patch({ ignored_apps })}
              />
              <ListEditor
                label="IP addresses"
                placeholder="1.1.1.1"
                values={draft.ignored_ips}
                onChange={(ignored_ips) => patch({ ignored_ips })}
              />
              <ListEditor
                label="Hosts and URLs"
                placeholder="cdn.example.com"
                values={draft.ignored_urls}
                onChange={(ignored_urls) => patch({ ignored_urls })}
              />
            </Group>
          </>
        );

      case "data":
        return (
          <>
            <Group
              title="Network history"
              hint="Raw bandwidth and latency samples; older rows roll into hourly aggregates."
            >
              <Row label="Keep raw samples">
                <NumberField
                  value={draft.retention_raw_days}
                  onChange={(v) => patch({ retention_raw_days: v })}
                  min={1}
                  max={3650}
                  suffix="days"
                />
              </Row>
            </Group>

            <Group title="System history">
              <Row label="Keep raw samples">
                <NumberField
                  value={draft.system_raw_retention_days}
                  onChange={(v) => patch({ system_raw_retention_days: v })}
                  min={1}
                  max={3650}
                  suffix="days"
                />
              </Row>
              <Row label="Keep hourly rollups" description="Minute-resolution history for 7D and 30D charts.">
                <NumberField
                  value={draft.system_hourly_retention_days}
                  onChange={(v) => patch({ system_hourly_retention_days: v })}
                  min={1}
                  max={3650}
                  suffix="days"
                />
              </Row>
            </Group>

            <Group title="Speed test">
              <Row label="CLI path" description="Optional path to a standalone speedtest executable.">
                <Input
                  className="w-72"
                  placeholder="Use the bundled binary"
                  value={draft.speedtest_cli_path ?? ""}
                  onChange={(e) => patch({ speedtest_cli_path: e.target.value || null })}
                />
              </Row>
            </Group>

            <Group title="Storage location" hint="All history, settings, and logs live here.">
              <div className="apple-row items-start">
                <div className="min-w-0">
                  <div className="text-sm font-medium">Data directory</div>
                  <div className="mt-1 break-all font-mono text-xs text-[var(--color-muted-foreground)]">
                    {dataDir || "—"}
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => void copyDataDir()}>
                    Copy path
                  </Button>
                  <OpenDataDirButton />
                </div>
              </div>
            </Group>
          </>
        );

      case "about":
        return (
          <>
            <Group title="Alamut">
              <div className="apple-row-block space-y-1.5">
                <p className="text-base font-semibold tracking-tight">
                  Local network and system monitor for Windows
                </p>
                <p className="text-sm leading-relaxed text-[var(--color-muted-foreground)]">
                  Bandwidth, latency, application traffic, CPU, memory, disks, power events, and
                  thermal sensors, stored in a local SQLite database and served from 127.0.0.1.
                </p>
              </div>
              <Row label="License">
                <span className="text-sm text-[var(--color-muted-foreground)]">MIT</span>
              </Row>
              <Row label="Source">
                <a
                  className="text-sm text-[var(--color-primary)] underline-offset-2 hover:underline"
                  href="https://github.com/armindashti/alamut"
                  target="_blank"
                  rel="noreferrer"
                >
                  github.com/armindashti/alamut
                </a>
              </Row>
            </Group>
            <Group title="Author">
              <div className="apple-row-block space-y-1">
                <p className="text-sm font-medium">Armin Dashti</p>
                <p className="text-xs text-[var(--color-muted-foreground)]">
                  Software engineer · Network monitoring and systems tooling
                </p>
              </div>
            </Group>
          </>
        );

      default:
        return null;
    }
  };

  return (
    <div className="flex h-[min(82vh,760px)] w-full flex-col overflow-hidden sm:flex-row">
      <nav
        aria-label="Settings sections"
        className="flex shrink-0 flex-col border-b border-[var(--color-border)] bg-[var(--color-muted)]/20 sm:w-60 sm:border-b-0 sm:border-r"
      >
        <div className="hidden items-center gap-2.5 px-4 pb-4 pt-5 sm:flex">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-primary)]/12 text-[var(--color-primary)]">
            <SlidersHorizontal className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="text-sm font-semibold leading-tight">Settings</div>
            <div className="truncate text-[11px] text-[var(--color-muted-foreground)]">
              Alamut preferences
            </div>
          </div>
        </div>
        <div className="flex gap-1 overflow-x-auto px-2 py-2 sm:flex-1 sm:flex-col sm:gap-0.5 sm:overflow-y-auto sm:overflow-x-hidden sm:px-2">
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            const isActive = active === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setActive(s.id)}
                aria-current={isActive ? "page" : undefined}
                title={s.label}
                className={cn(
                  "apple-press group relative flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors sm:w-full",
                  isActive
                    ? "bg-[var(--color-primary)]/12 font-medium text-[var(--color-foreground)]"
                    : "text-[var(--color-muted-foreground)] hover:bg-[var(--color-muted)]/60 hover:text-[var(--color-foreground)]",
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0 transition-colors",
                    isActive ? "text-[var(--color-primary)]" : "opacity-80",
                  )}
                />
                <span className="truncate">{s.label}</span>
                {sectionDirty(s.id) && (
                  <span
                    className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-primary)]"
                    aria-label="Unsaved changes"
                  />
                )}
              </button>
            );
          })}
        </div>
        <div className="hidden shrink-0 border-t border-[var(--color-border)] px-4 py-3 sm:block">
          <p className="text-[11px] leading-relaxed text-[var(--color-muted-foreground)]">
            <kbd className="rounded border border-[var(--color-border)] bg-[var(--color-muted)] px-1 font-sans">
              Ctrl
            </kbd>
            {" + "}
            <kbd className="rounded border border-[var(--color-border)] bg-[var(--color-muted)] px-1 font-sans">
              S
            </kbd>{" "}
            saves · Esc closes
          </p>
        </div>
      </nav>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--color-border)] px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-base font-semibold tracking-tight">
                {activeSection.title}
              </h2>
              {sectionDirty(activeSection.id) && (
                <span className="rounded-full bg-[var(--color-primary)]/12 px-2 py-0.5 text-[10px] font-medium text-[var(--color-primary)]">
                  Modified
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--color-muted-foreground)]">
              {activeSection.description}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {dirty ? (
              <span className="rounded-full bg-[var(--color-muted)] px-2.5 py-1 text-[11px] font-medium text-[var(--color-muted-foreground)]">
                {pendingCount} unsaved
              </span>
            ) : (
              <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-400">
                <Check className="h-3.5 w-3.5" />
                Saved
              </span>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close settings"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-muted)] hover:text-[var(--color-foreground)]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </header>

        <div className="apple-scroll min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          <div
            key={activeSection.id}
            className="apple-panel mx-auto w-full max-w-3xl space-y-6"
          >
            {renderSectionBody(activeSection.id)}
          </div>
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--color-border)] px-5 py-3 sm:px-6">
          <div className="min-w-0 truncate text-xs text-[var(--color-muted-foreground)]">
            {status ?? (dirty ? "You have unsaved changes." : "Everything is up to date.")}
          </div>
          <div className="flex shrink-0 gap-2">
            <Button type="button" variant="ghost" onClick={discard} disabled={!dirty || busy}>
              Discard
            </Button>
            <Button
              type="button"
              variant={dirty ? "default" : "secondary"}
              onClick={() => void save()}
              disabled={!dirty || busy}
            >
              {busy ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
