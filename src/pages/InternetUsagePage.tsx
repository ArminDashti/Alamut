import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowDownUp,
  ChevronDown,
  ChevronRight,
  Pause,
  Play,
  Radio,
} from "lucide-react";
import { AppProcessIcon } from "@/components/AppProcessIcon";
import { SummaryCard } from "@/components/SummaryCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  rpc,
  type LiveAppUsage,
  type LiveInternetUsage,
} from "@/lib/api";
import { cn, formatSpeedMb, formatUsageGb } from "@/lib/utils";

type SortKey = "download" | "upload" | "app" | "session";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "download", label: "Download" },
  { key: "upload", label: "Upload" },
  { key: "session", label: "Session total" },
  { key: "app", label: "App" },
];

/** Bytes/sec → house speed label (formatSpeedMb takes bits/sec). */
function formatRate(bytesPerSec: number): string {
  return formatSpeedMb(bytesPerSec * 8);
}

export function InternetUsagePage() {
  const [snapshot, setSnapshot] = useState<LiveInternetUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [sort, setSort] = useState<SortKey>("download");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [session, setSession] = useState<Record<string, { down: number; up: number }>>({});
  const inflight = useRef(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (inflight.current || pausedRef.current) return;
      inflight.current = true;
      try {
        const r = await rpc<{ type: "LiveInternetUsage"; data: LiveInternetUsage }>({
          method: "GetLiveInternetUsage",
        });
        if (!alive) return;
        setSnapshot(r.data);
        setError(null);
        if (r.data.window_secs > 0) {
          const w = r.data.window_secs;
          setSession((prev) => {
            const next = { ...prev };
            for (const app of r.data.apps) {
              const cur = next[app.process_name] ?? { down: 0, up: 0 };
              next[app.process_name] = {
                down: cur.down + app.download_bytes_per_sec * w,
                up: cur.up + app.upload_bytes_per_sec * w,
              };
            }
            return next;
          });
        }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      } finally {
        inflight.current = false;
      }
    };
    void load();
    const id = setInterval(() => void load(), 1000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const apps = useMemo(() => {
    const list = [...(snapshot?.apps ?? [])];
    // Server already sorts by download; re-sort here so Session/App work too.
    switch (sort) {
      case "upload":
        list.sort((a, b) => b.upload_bytes_per_sec - a.upload_bytes_per_sec);
        break;
      case "session":
        list.sort(
          (a, b) =>
            (session[b.process_name]?.down ?? 0) - (session[a.process_name]?.down ?? 0),
        );
        break;
      case "app":
        list.sort((a, b) => a.process_name.localeCompare(b.process_name));
        break;
      default:
        list.sort((a, b) => b.download_bytes_per_sec - a.download_bytes_per_sec);
    }
    return list;
  }, [snapshot, sort, session]);

  const totals = useMemo(() => {
    const down = apps.reduce((s, a) => s + a.download_bytes_per_sec, 0);
    const up = apps.reduce((s, a) => s + a.upload_bytes_per_sec, 0);
    const sessionDown = Object.values(session).reduce((s, v) => s + v.down, 0);
    const connections = apps.reduce((s, a) => s + a.connections.length, 0);
    return { down, up, sessionDown, connections };
  }, [apps, session]);

  const maxDown = Math.max(0, ...apps.map((a) => a.download_bytes_per_sec));

  const toggle = (name: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  return (
    <div className="flex h-[calc(100dvh-2.5rem)] min-h-0 flex-col gap-4 overflow-hidden">
      {error && (
        <div className="shrink-0 rounded-md border border-[var(--color-destructive)]/40 bg-[var(--color-destructive)]/10 px-3 py-2 text-sm">
          {error}
        </div>
      )}

      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard
          label="Download now"
          value={formatRate(totals.down)}
          icon={ArrowDown}
          iconClass="bg-emerald-500/15 text-emerald-400"
        />
        <SummaryCard
          label="Upload now"
          value={formatRate(totals.up)}
          icon={ArrowUp}
          iconClass="bg-amber-500/15 text-amber-400"
        />
        <SummaryCard
          label="Downloaded this session"
          value={formatUsageGb(totals.sessionDown)}
          sub="While this page is open"
          icon={ArrowDownUp}
          iconClass="bg-violet-500/15 text-violet-400"
        />
        <SummaryCard
          label="Active apps"
          value={String(apps.length)}
          sub={`${totals.connections} connection${totals.connections === 1 ? "" : "s"}`}
          icon={Activity}
          iconClass="bg-blue-500/15 text-blue-400"
        />
      </div>

      <Card className="flex min-h-0 flex-1 flex-col">
        <CardHeader className="shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle className="flex items-center gap-2">
              <Radio className={cn("h-5 w-5 text-emerald-400", !paused && "animate-pulse")} />
              Internet usage
            </CardTitle>
            <span className="text-xs text-[var(--color-muted-foreground)] tabular-nums">
              {paused
                ? "Paused"
                : snapshot
                  ? `Live · ${snapshot.window_secs.toFixed(1)}s window · ${new Date(
                      snapshot.ts * 1000,
                    ).toLocaleTimeString()}`
                  : "Live · connecting…"}
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <span className="text-xs text-[var(--color-muted-foreground)]">Sort by</span>
              {SORTS.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSort(key)}
                  className={cn(
                    "rounded-md px-2 py-1 text-xs transition-colors",
                    sort === key
                      ? "bg-[var(--color-muted)] font-medium text-[var(--color-foreground)]"
                      : "text-[var(--color-muted-foreground)] hover:bg-[var(--color-muted)] hover:text-[var(--color-foreground)]",
                  )}
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-muted)] hover:text-[var(--color-foreground)]"
              >
                {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {paused ? "Resume" : "Pause"}
              </button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-auto p-0">
          {apps.length === 0 ? (
            <p className="p-4 text-sm text-[var(--color-muted-foreground)]">
              {snapshot && snapshot.window_secs === 0
                ? "Warming up — first sample in about a second…"
                : "No internet activity right now."}
            </p>
          ) : (
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-y border-[var(--color-border)] text-left text-xs text-[var(--color-muted-foreground)]">
                  <th className="px-4 py-2 font-medium">#</th>
                  <th className="px-2 py-2 font-medium">App</th>
                  <th className="px-2 py-2 font-medium">Download</th>
                  <th className="px-2 py-2 text-right font-medium">Upload</th>
                  <th className="px-2 py-2 text-right font-medium">Downloaded</th>
                  <th className="px-2 py-2 text-right font-medium">Uploaded</th>
                  <th className="px-4 py-2 text-right font-medium">Conns</th>
                </tr>
              </thead>
              <tbody>
                {apps.map((app, i) => (
                  <AppRow
                    key={app.process_name}
                    app={app}
                    rank={i + 1}
                    maxDown={maxDown}
                    sessionDown={session[app.process_name]?.down ?? 0}
                    sessionUp={session[app.process_name]?.up ?? 0}
                    open={expanded.has(app.process_name)}
                    onToggle={() => toggle(app.process_name)}
                  />
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <p className="shrink-0 text-[11px] text-[var(--color-muted-foreground)]">
        Per-app TCP (IPv4) traffic from Windows ESTATS — the same source as the Apps page,
        sampled every second instead of hourly.
      </p>
    </div>
  );
}

function AppRow({
  app,
  rank,
  maxDown,
  sessionDown,
  sessionUp,
  open,
  onToggle,
}: {
  app: LiveAppUsage;
  rank: number;
  maxDown: number;
  sessionDown: number;
  sessionUp: number;
  open: boolean;
  onToggle: () => void;
}) {
  const pct = maxDown > 0 ? (app.download_bytes_per_sec / maxDown) * 100 : 0;
  return (
    <>
      <tr className="border-b border-[var(--color-border)]/50 align-middle">
        <td className="px-4 py-2.5 tabular-nums text-[var(--color-muted-foreground)]">
          {rank}
        </td>
        <td className="px-2 py-2.5">
          <button
            type="button"
            onClick={onToggle}
            className="flex min-w-0 items-center gap-2 text-left"
            aria-expanded={open}
          >
            {open ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-[var(--color-muted-foreground)]" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-muted-foreground)]" />
            )}
            <AppProcessIcon name={app.process_name} />
            <span className="truncate font-medium">{app.process_name}</span>
          </button>
        </td>
        <td className="px-2 py-2.5">
          <div className="tabular-nums font-medium text-[var(--color-success)]">
            {formatRate(app.download_bytes_per_sec)}
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-muted)]">
            <div
              className="h-full rounded-full transition-[width] duration-700"
              style={{ width: `${Math.max(0, Math.min(100, pct))}%`, backgroundColor: "var(--color-success)" }}
            />
          </div>
        </td>
        <td className="px-2 py-2.5 text-right tabular-nums text-[var(--color-warning)]">
          {formatRate(app.upload_bytes_per_sec)}
        </td>
        <td className="px-2 py-2.5 text-right tabular-nums">
          {formatUsageGb(sessionDown)}
        </td>
        <td className="px-2 py-2.5 text-right tabular-nums">
          {formatUsageGb(sessionUp)}
        </td>
        <td className="px-4 py-2.5 text-right tabular-nums text-[var(--color-muted-foreground)]">
          {app.connections.length}
        </td>
      </tr>
      {open && (
        <tr className="border-b border-[var(--color-border)]/50 bg-[var(--color-muted)]/30">
          <td colSpan={7} className="px-4 py-2">
            <table className="w-full text-xs">
              <tbody>
                {app.connections.map((c) => (
                  <tr key={c.remote_addr}>
                    <td className="py-1 pr-4 font-mono text-[var(--color-muted-foreground)]">
                      {c.remote_addr}
                    </td>
                    <td className="py-1 pr-4 text-right tabular-nums text-[var(--color-success)]">
                      ↓ {formatRate(c.download_bytes_per_sec)}
                    </td>
                    <td className="py-1 text-right tabular-nums text-[var(--color-warning)]">
                      ↑ {formatRate(c.upload_bytes_per_sec)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}
