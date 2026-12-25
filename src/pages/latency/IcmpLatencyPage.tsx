import { useEffect, useMemo, useState } from "react";
import ReactECharts from "echarts-for-react";
import { HistoryFilter, customToTs } from "@/components/HistoryFilter";
import { LatencyPeriodGrid } from "@/components/LatencyPeriodGrid";
import { Pager } from "@/components/Pager";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  rpc,
  type AppSettings,
  type HistoryRange,
  type NicInfo,
  type PingLogEntry,
} from "@/lib/api";
import { aggregateGrid, buildPeriodColumns } from "@/lib/latencyPeriod";

type PingPoint = {
  ts: number;
  rtt_ms: number | null;
  target: string;
  success: boolean;
};

const SERIES_COLORS = ["#3d9cf0", "#3ecf8e", "#e6b84d", "#bd93f9", "#f14c4c", "#7eb6ff"];
const RECENT_PAGE_SIZE = 10;

function formatMs(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(1)} ms`;
}

function firstErrorLine(error: string | null): string {
  if (!error) return "";
  const lines = error
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const meaningful = lines.find((line) =>
    /(fail|timed out|unreachable|refused|error)/i.test(line),
  );
  const text = meaningful ?? lines[0] ?? "";
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
}

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <CardContent className="py-4">
        <div className="text-[11px] uppercase tracking-wide text-[var(--color-muted-foreground)]">
          {label}
        </div>
        <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
        {hint && (
          <div className="mt-0.5 text-[11px] text-[var(--color-muted-foreground)]">{hint}</div>
        )}
      </CardContent>
    </Card>
  );
}

export function IcmpLatencyPage() {
  const [range, setRange] = useState<HistoryRange>("today");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [nics, setNics] = useState<NicInfo[]>([]);
  const [nicId, setNicId] = useState("");
  const [pingHist, setPingHist] = useState<PingPoint[]>([]);
  const [recent, setRecent] = useState<PingLogEntry[]>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [newHost, setNewHost] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [recentPage, setRecentPage] = useState(0);

  const loadSettings = async () => {
    const r = await rpc<{ type: "Settings"; data: AppSettings }>({ method: "GetSettings" });
    setSettings({
      ...r.data,
      strip_slot: r.data.strip_slot ?? "widgets_start",
      strip_offset_px: r.data.strip_offset_px ?? 0,
    });
    setTargets(r.data.ping_targets);
  };

  useEffect(() => {
    rpc<{ type: "Nics"; data: NicInfo[] }>({ method: "ListNics" }).then((r) => {
      setNics(r.data.filter((n) => n.media_type !== "Loopback"));
    });
    loadSettings().catch(console.error);
  }, []);

  useEffect(() => {
    let alive = true;
    const start_ts = range === "custom" ? customToTs(customStart) : null;
    const end_ts = range === "custom" ? customToTs(customEnd) : null;
    const load = () => {
      rpc<{ type: "PingHistory"; data: PingPoint[] }>({
        method: "GetPingHistory",
        params: { nic_id: nicId || null, range, start_ts, end_ts },
      })
        .then((p) => {
          if (alive) setPingHist(p.data);
        })
        .catch(console.error);
    };
    load();
    const id = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [range, customStart, customEnd, nicId]);

  useEffect(() => {
    let alive = true;
    const load = () => {
      rpc<{ type: "RecentPings"; data: PingLogEntry[] }>({
        method: "GetRecentPings",
        params: { limit: 100 },
      })
        .then((r) => {
          if (alive) setRecent(r.data);
        })
        .catch(console.error);
    };
    load();
    const id = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    setRecentPage(0);
  }, [nicId]);

  const columns = useMemo(
    () => buildPeriodColumns(range, customStart, customEnd),
    [range, customStart, customEnd],
  );

  const rows = useMemo(() => {
    const fromHist = [...new Set(pingHist.map((p) => p.target))];
    return targets.length ? targets : fromHist;
  }, [targets, pingHist]);

  const cells = useMemo(
    () =>
      aggregateGrid(
        rows,
        columns,
        pingHist.map((p) => ({
          ts: p.ts,
          value: p.rtt_ms,
          rowKey: p.target,
        })),
      ),
    [rows, columns, pingHist],
  );

  const seriesTargets = useMemo(
    () => [...new Set(pingHist.map((p) => p.target))],
    [pingHist],
  );

  const chartOption = useMemo(
    () => ({
      backgroundColor: "transparent",
      textStyle: { color: "#8b9bb4" },
      grid: { left: 52, right: 16, top: 34, bottom: 28 },
      legend: {
        top: 0,
        right: 8,
        textStyle: { color: "#8b9bb4" },
        data: seriesTargets,
      },
      tooltip: {
        trigger: "axis",
        valueFormatter: (value: unknown) =>
          value == null || !Number.isFinite(Number(value))
            ? "—"
            : `${Number(value).toFixed(1)} ms`,
      },
      xAxis: {
        type: "time",
        axisLabel: { color: "#8b9bb4", hideOverlap: true },
        axisLine: { lineStyle: { color: "#243049" } },
        splitLine: { show: false },
      },
      yAxis: {
        type: "value",
        name: "ms",
        min: 0,
        axisLabel: {
          color: "#8b9bb4",
          formatter: (value: number) => value.toFixed(1),
        },
        splitLine: { lineStyle: { color: "#243049" } },
      },
      series: seriesTargets.map((target, index) => ({
        name: target,
        type: "line",
        smooth: true,
        showSymbol: false,
        connectNulls: false,
        color: SERIES_COLORS[index % SERIES_COLORS.length],
        data: pingHist
          .filter((p) => p.target === target)
          .map((p) => [p.ts * 1000, p.rtt_ms]),
      })),
    }),
    [pingHist, seriesTargets],
  );

  const seriesSummary = useMemo(() => {
    const values = pingHist
      .map((p) => p.rtt_ms)
      .filter((v): v is number => v != null && Number.isFinite(v));
    if (values.length === 0) return { avg: null as number | null, max: null as number | null };
    return {
      avg: values.reduce((sum, v) => sum + v, 0) / values.length,
      max: Math.max(...values),
    };
  }, [pingHist]);

  const recentFiltered = useMemo(
    () => recent.filter((r) => !nicId || r.nic_id === nicId),
    [recent, nicId],
  );

  const recentTotalPages = Math.max(1, Math.ceil(recentFiltered.length / RECENT_PAGE_SIZE));
  const recentCurrentPage = Math.min(recentPage, recentTotalPages - 1);
  const pagedRecent = recentFiltered.slice(
    recentCurrentPage * RECENT_PAGE_SIZE,
    recentCurrentPage * RECENT_PAGE_SIZE + RECENT_PAGE_SIZE,
  );

  const recentOk = recentFiltered.filter((r) => r.success).length;
  const recentStats = {
    ok: recentOk,
    total: recentFiltered.length,
    rate: recentFiltered.length ? (recentOk / recentFiltered.length) * 100 : null,
  };

  const addHost = async () => {
    if (!settings) return;
    const host = newHost.trim();
    if (!host) return;
    if (settings.ping_targets.includes(host)) {
      setMsg("Host already in the list");
      return;
    }
    const next: AppSettings = {
      ...settings,
      ping_targets: [...settings.ping_targets, host],
    };
    try {
      await rpc({ method: "SetSettings", params: { settings: next } });
      setSettings(next);
      setTargets(next.ping_targets);
      setNewHost("");
      setModalOpen(false);
      setMsg(`Added ${host}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const removeHost = async (host: string) => {
    if (!settings) return;
    const next: AppSettings = {
      ...settings,
      ping_targets: settings.ping_targets.filter((t) => t !== host),
    };
    await rpc({ method: "SetSettings", params: { settings: next } });
    setSettings(next);
    setTargets(next.ping_targets);
  };

  return (
    <div className="flex h-[calc(100dvh-2.5rem)] min-h-0 flex-col gap-4 overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">ICMP latency</h1>
          <p className="mt-1 text-sm text-[var(--color-muted-foreground)]">
            Scheduled pings through each routable adapter, with hourly averages and the latest
            probe results.
          </p>
        </div>
        <Button onClick={() => setModalOpen(true)}>Add host</Button>
      </div>

      {msg && (
        <div className="shrink-0 rounded-md border border-[var(--color-border)] bg-[var(--color-muted)] px-3 py-2 text-sm">
          {msg}
        </div>
      )}

      <Card className="shrink-0">
        <CardHeader className="flex-row items-center justify-between py-3">
          <CardTitle className="text-base">Ping targets</CardTitle>
          <span className="text-xs text-[var(--color-muted-foreground)]">
            {targets.length} configured
          </span>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {targets.map((t) => (
            <span
              key={t}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--color-border)] bg-[var(--color-muted)] px-2.5 py-1 text-xs"
            >
              {t}
              <button
                type="button"
                className="text-[var(--color-muted-foreground)] hover:text-[var(--color-destructive)]"
                onClick={() => removeHost(t).catch(console.error)}
                aria-label={`Remove ${t}`}
              >
                ×
              </button>
            </span>
          ))}
          {targets.length === 0 && (
            <span className="text-sm text-[var(--color-muted-foreground)]">
              No targets yet — add a host to start monitoring.
            </span>
          )}
        </CardContent>
      </Card>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <select
          className="h-9 rounded-md border border-[var(--color-border)] bg-[var(--color-muted)] px-2 text-sm"
          value={nicId}
          onChange={(e) => setNicId(e.target.value)}
          aria-label="Filter by adapter"
        >
          <option value="">All adapters</option>
          {nics.map((n) => (
            <option key={n.id} value={n.id}>
              {n.name}
            </option>
          ))}
        </select>
        <HistoryFilter
          value={range}
          onChange={setRange}
          customStart={customStart}
          customEnd={customEnd}
          onCustomStart={setCustomStart}
          onCustomEnd={setCustomEnd}
        />
      </div>

      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Recent replies"
          value={
            recentStats.total
              ? `${recentStats.ok} / ${recentStats.total}`
              : "—"
          }
          hint={
            recentStats.rate != null ? `${recentStats.rate.toFixed(1)}% success` : "No probes yet"
          }
        />
        <StatCard label="Average RTT" value={formatMs(seriesSummary.avg)} hint="In range" />
        <StatCard label="Peak RTT" value={formatMs(seriesSummary.max)} hint="In range" />
        <StatCard
          label="Targets"
          value={String(rows.length)}
          hint={nicId ? "Filtered adapter" : "All adapters"}
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-h-0 flex-col gap-4">
          <Card className="flex min-h-0 flex-1 flex-col">
            <CardHeader className="flex shrink-0 flex-row items-center justify-between py-3">
              <CardTitle className="text-base">Round-trip time</CardTitle>
              <span className="text-xs text-[var(--color-muted-foreground)]">ms</span>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col">
              {seriesTargets.length === 0 ? (
                <p className="py-10 text-center text-sm text-[var(--color-muted-foreground)]">
                  No samples for this range yet.
                </p>
              ) : (
                <div className="min-h-0 flex-1">
                  <ReactECharts
                    option={chartOption}
                    style={{ height: "100%", width: "100%" }}
                  />
                </div>
              )}
            </CardContent>
          </Card>

          <div className="max-h-[240px] shrink-0 overflow-auto">
            <LatencyPeriodGrid rows={rows} columns={columns} cells={cells} unit="ms" />
          </div>
        </div>

        <Card className="flex min-h-0 flex-1 flex-col">
          <CardHeader className="flex shrink-0 flex-row items-center justify-between py-3">
            <CardTitle className="text-base">Recent probes</CardTitle>
            <span className="text-xs text-[var(--color-muted-foreground)]">
              Latest {recentFiltered.length}
              {recentFiltered.length < recent.length ? ` of ${recent.length}` : ""}
            </span>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col p-0">
            <div className="min-h-0 flex-1 overflow-y-auto">
              {recentFiltered.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-[var(--color-muted-foreground)]">
                  No probes recorded yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-[11px] uppercase tracking-wide text-[var(--color-muted-foreground)]">
                        <th className="px-4 py-2 font-medium">Time</th>
                        <th className="px-4 py-2 font-medium">Target</th>
                        <th className="px-4 py-2 font-medium">Adapter</th>
                        <th className="px-4 py-2 text-right font-medium">RTT</th>
                        <th className="px-4 py-2 font-medium">Result</th>
                        <th className="px-4 py-2 font-medium">Detail</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedRecent.map((r, index) => (
                        <tr
                          key={`${r.ts}-${r.target}-${r.nic_id ?? "none"}-${index}`}
                          className="border-t border-[var(--color-border)]"
                        >
                          <td className="whitespace-nowrap px-4 py-2 tabular-nums text-[var(--color-muted-foreground)]">
                            {new Date(r.ts * 1000).toLocaleString()}
                          </td>
                          <td className="px-4 py-2">{r.target}</td>
                          <td
                            className="max-w-[220px] truncate px-4 py-2 text-[var(--color-muted-foreground)]"
                            title={r.nic_name ?? r.nic_id ?? "Default route"}
                          >
                            {r.nic_name ?? (r.nic_id ? r.nic_id : "Default route")}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {formatMs(r.rtt_ms)}
                          </td>
                          <td className="px-4 py-2">
                            <span
                              className={
                                r.success
                                  ? "rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-400"
                                  : "rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-medium text-red-400"
                              }
                            >
                              {r.success ? "OK" : "Failed"}
                            </span>
                          </td>
                          <td
                            className="max-w-[360px] truncate px-4 py-2 text-xs text-red-400"
                            title={r.error ?? ""}
                          >
                            {r.success ? "" : firstErrorLine(r.error)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="shrink-0 border-t border-[var(--color-border)] px-4 py-2">
              <Pager
                page={recentCurrentPage}
                pageSize={RECENT_PAGE_SIZE}
                total={recentFiltered.length}
                onPageChange={setRecentPage}
              />
            </div>
          </CardContent>
        </Card>
      </div>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogHeader>
          <DialogTitle>Add host to ping</DialogTitle>
          <DialogDescription>
            Host or IP address added to scheduled ICMP monitoring.
          </DialogDescription>
        </DialogHeader>
        <Input
          placeholder="8.8.8.8 or example.com"
          value={newHost}
          onChange={(e) => setNewHost(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") addHost().catch(console.error);
          }}
          autoFocus
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => setModalOpen(false)}>
            Cancel
          </Button>
          <Button onClick={() => addHost().catch(console.error)}>Add</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}
