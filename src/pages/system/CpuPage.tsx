import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import ReactECharts from "echarts-for-react";
import { HwVendorLogo } from "@/components/HwVendorLogo";
import { matchHwVendor } from "@/lib/hwVendor";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LatencyPeriodGrid } from "@/components/LatencyPeriodGrid";
import {
  rpc,
  type CpuSnapshot,
  type HardwareInventory,
  type HistoryRange,
  type MetricSummary,
  type SystemMetricPoint,
  type ThermalSensor,
  type ThermalSnapshot,
} from "@/lib/api";
import { aggregateGrid, buildPeriodColumns } from "@/lib/latencyPeriod";
import { formatPercent, summarizeSeries } from "@/lib/systemMetrics";
import { formatCelsius, groupByHardware, kindLabel, pickCpuSensor } from "@/lib/thermal";
import { cn } from "@/lib/utils";

const CHART_RANGES: { id: HistoryRange; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "week", label: "7D" },
  { id: "months", label: "30D" },
];

const THEME_FALLBACK = {
  primary: "#3d9cf0",
  warning: "#e6b84d",
  border: "#243049",
  muted: "#8b9bb4",
  card: "#121a2b",
  foreground: "#e8eef8",
} as const;

const emptySummary = (): MetricSummary => ({
  avg: null,
  min: null,
  max: null,
  sample_count: 0,
});

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function formatBrand(brand: string): string {
  return brand.replace(/\(R\)/gi, "®").replace(/\(TM\)/gi, "™");
}

function formatFrequency(mhz: number | null): string {
  if (mhz == null || !Number.isFinite(mhz)) return "—";
  if (mhz >= 1000) {
    return `${(mhz / 1000).toFixed(2).replace(/\.?0+$/, "")} GHz`;
  }
  return `${Math.round(mhz)} MHz`;
}

function utilState(value: number): { label: string; tone: string } {
  const pct = clampPct(value);
  if (pct <= 10) {
    return { label: "Idle", tone: "bg-[var(--color-success)]/15 text-[var(--color-success)]" };
  }
  if (pct <= 40) {
    return { label: "Light", tone: "bg-[var(--color-primary)]/15 text-[var(--color-primary)]" };
  }
  if (pct <= 75) {
    return {
      label: "Busy",
      tone: "bg-[var(--color-muted)] text-[var(--color-foreground)]",
    };
  }
  return {
    label: "Heavy",
    tone: "bg-[var(--color-destructive)]/15 text-[var(--color-destructive)]",
  };
}

function coreGridClass(count: number): string {
  if (count > 16) {
    return "grid-cols-4 sm:grid-cols-4 md:grid-cols-8 xl:grid-cols-5";
  }
  return "grid-cols-4 sm:grid-cols-4 md:grid-cols-8 xl:grid-cols-4";
}

function readCssVar(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function withAlpha(color: string, alpha: number): string {
  const hex = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(hex)) {
    const r = Number.parseInt(hex.slice(1, 3), 16);
    const g = Number.parseInt(hex.slice(3, 5), 16);
    const b = Number.parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (/^#[0-9a-f]{3}$/i.test(hex)) {
    const r = Number.parseInt(hex[1]! + hex[1]!, 16);
    const g = Number.parseInt(hex[2]! + hex[2]!, 16);
    const b = Number.parseInt(hex[3]! + hex[3]!, 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return hex;
}

function axisBounds(range: HistoryRange): { min?: number; max?: number } {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86_400_000;
  if (range === "today") return { min: startOfToday, max: now.getTime() };
  if (range === "yesterday") return { min: startOfToday - day, max: startOfToday };
  if (range === "week") return { min: startOfToday - 7 * day, max: now.getTime() };
  if (range === "months") return { min: startOfToday - 30 * day, max: now.getTime() };
  return {};
}

function seriesWithGaps(points: SystemMetricPoint[], range: HistoryRange) {
  const gapMs =
    range === "today" || range === "yesterday"
      ? 20 * 60 * 1000
      : range === "week"
        ? 6 * 60 * 60 * 1000
        : 36 * 60 * 60 * 1000;
  const data: [number, number | null][] = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i]!;
    const prev = points[i - 1];
    if (prev && (point.ts - prev.ts) * 1000 > gapMs) {
      data.push([prev.ts * 1000 + 1000, null]);
    }
    data.push([point.ts * 1000, Number(point.value.toFixed(2))]);
  }
  return data;
}

function chartOption(
  points: SystemMetricPoint[],
  range: HistoryRange,
  tempPoints: SystemMetricPoint[],
) {
  const primary = readCssVar("--color-primary", THEME_FALLBACK.primary);
  const warning = readCssVar("--color-warning", THEME_FALLBACK.warning);
  const border = readCssVar("--color-border", THEME_FALLBACK.border);
  const muted = readCssVar("--color-muted-foreground", THEME_FALLBACK.muted);
  const card = readCssVar("--color-card", THEME_FALLBACK.card);
  const foreground = readCssVar("--color-foreground", THEME_FALLBACK.foreground);
  const bounds = axisBounds(range);

  const series: Record<string, unknown>[] = [
    {
      name: "CPU",
      type: "line",
      smooth: true,
      showSymbol: false,
      connectNulls: false,
      data: seriesWithGaps(points, range),
      lineStyle: { width: 2, color: primary },
      itemStyle: { color: primary },
      areaStyle: {
        color: {
          type: "linear",
          x: 0,
          y: 0,
          x2: 0,
          y2: 1,
          colorStops: [
            { offset: 0, color: withAlpha(primary, 0.35) },
            { offset: 1, color: withAlpha(primary, 0) },
          ],
        },
      },
      tooltip: { valueFormatter: (value: number) => formatPercent(value, 1) },
    },
  ];

  const yAxis: Record<string, unknown>[] = [
    {
      type: "value",
      min: 0,
      max: 100,
      interval: 25,
      axisLabel: {
        color: muted,
        fontSize: 10,
        formatter: (value: number) => `${value}%`,
      },
      splitLine: { lineStyle: { color: withAlpha(border, 0.8) } },
    },
  ];

  if (tempPoints.length > 0) {
    series.push({
      name: "Temp",
      type: "line",
      yAxisIndex: 1,
      smooth: true,
      showSymbol: false,
      connectNulls: false,
      data: seriesWithGaps(tempPoints, range),
      lineStyle: { width: 1.5, color: warning, opacity: 0.9 },
      itemStyle: { color: warning },
      tooltip: { valueFormatter: (value: number) => `${Math.round(value)}°C` },
    });
    yAxis.push({
      type: "value",
      scale: true,
      axisLabel: {
        color: muted,
        fontSize: 10,
        formatter: (value: number) => `${value}°`,
      },
      splitLine: { show: false },
    });
  }

  return {
    backgroundColor: "transparent",
    animationDuration: 300,
    textStyle: { color: muted, fontSize: 11 },
    grid: {
      left: 42,
      right: tempPoints.length > 0 ? 40 : 12,
      top: 12,
      bottom: 24,
    },
    tooltip: {
      trigger: "axis",
      axisPointer: {
        type: "line",
        lineStyle: { color: withAlpha(primary, 0.45), width: 1 },
      },
      backgroundColor: card,
      borderColor: border,
      borderWidth: 1,
      textStyle: { color: foreground, fontSize: 11 },
      padding: [6, 8],
    },
    xAxis: {
      type: "time",
      min: bounds.min,
      max: bounds.max,
      axisLabel: {
        color: muted,
        fontSize: 10,
        hideOverlap: true,
        formatter: (value: number) => {
          const d = new Date(value);
          if (range === "today" || range === "yesterday") {
            return `${String(d.getHours()).padStart(2, "0")}:00`;
          }
          if (range === "week") {
            return d.toLocaleDateString(undefined, { weekday: "short" });
          }
          return String(d.getDate());
        },
      },
      axisLine: { lineStyle: { color: border } },
      axisTick: { show: false },
      splitLine: { show: false },
    },
    yAxis,
    series,
  };
}

function loadHistory(range: HistoryRange) {
  return rpc<{
    type: "CpuHistory";
    data: { series: SystemMetricPoint[]; summary: MetricSummary };
  }>({
    method: "GetCpuHistory",
    params: { range, start_ts: null, end_ts: null },
  });
}

function loadTempHistory(range: HistoryRange) {
  return rpc<{
    type: "CpuTempHistory";
    data: { series: SystemMetricPoint[]; summary: MetricSummary };
  }>({
    method: "GetCpuTempHistory",
    params: { range, start_ts: null, end_ts: null },
  });
}

function ProcessorMark({ brand, vendor }: { brand: string; vendor: string }) {
  return (
    <HwVendorLogo
      vendor={matchHwVendor(brand, vendor)}
      className="h-9 w-12 shrink-0 object-contain"
    />
  );
}

function Sparkline({ points }: { points: number[] }) {
  if (points.length < 2) {
    return (
      <div className="flex h-16 w-full items-center justify-center rounded-md border border-[var(--color-border)]/60 bg-[var(--color-muted)]/15 text-[11px] text-[var(--color-muted-foreground)]">
        Collecting utilization samples…
      </div>
    );
  }

  const w = 600;
  const h = 64;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min;
  const yFor = (value: number) => {
    const norm = span === 0 ? 0.5 : (value - min) / span;
    return h - norm * (h - 8) - 4;
  };
  const line = points
    .map((value, index) => {
      const x = (index / (points.length - 1)) * w;
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${yFor(value).toFixed(1)}`;
    })
    .join(" ");
  const area = `${line} L${w},${h} L0,${h} Z`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="h-16 w-full"
      aria-hidden
    >
      <defs>
        <linearGradient id="cpu-spark-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0.35" />
          <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#cpu-spark-fill)" />
      <path
        d={line}
        fill="none"
        stroke="var(--color-primary)"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function Kpi({
  label,
  value,
  sub,
  title,
}: {
  label: string;
  value: string;
  sub?: string;
  title?: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-[var(--color-border)] bg-[var(--color-muted)]/25 px-2.5 py-2">
      <div className="truncate text-[10px] font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]">
        {label}
      </div>
      <div
        className="mt-0.5 truncate text-base font-semibold tabular-nums"
        title={title ?? value}
      >
        {value}
      </div>
      {sub && (
        <div className="truncate text-[10px] text-[var(--color-muted-foreground)]" title={sub}>
          {sub}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]">
        {label}
      </div>
      <div className="truncate text-sm font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function CoreTile({ index, value }: { index: number; value: number }) {
  const pct = clampPct(value);
  const tone =
    pct > 60 ? "text-[var(--color-foreground)]" : "text-[var(--color-muted-foreground)]";
  return (
    <div
      title={`Core ${index}: ${formatPercent(pct, 0)}`}
      className="relative flex min-h-[42px] flex-col justify-between overflow-hidden rounded-md border border-[var(--color-border)]/70 px-1.5 py-1"
    >
      <span
        aria-hidden
        className="absolute inset-0 bg-[var(--color-primary)]"
        style={{ opacity: 0.06 + (pct / 100) * 0.39 }}
      />
      <span className={cn("relative text-[9px] leading-none tabular-nums", tone)}>C{index}</span>
      <span
        className={cn(
          "relative text-[11px] font-semibold leading-none tabular-nums",
          pct > 60 ? "text-[var(--color-foreground)]" : "text-[var(--color-foreground)]/80",
        )}
      >
        {Math.round(pct)}%
      </span>
    </div>
  );
}

export function CpuPage() {
  const [snap, setSnap] = useState<CpuSnapshot | null>(null);
  const [baseMhz, setBaseMhz] = useState<number | null>(null);
  const [cpuTemp, setCpuTemp] = useState("—");
  const [sensors, setSensors] = useState<ThermalSensor[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<HistoryRange>("today");
  const [series, setSeries] = useState<SystemMetricPoint[]>([]);
  const [tempSeries, setTempSeries] = useState<SystemMetricPoint[]>([]);
  const [todaySummary, setTodaySummary] = useState<MetricSummary>(emptySummary);
  const [todaySeries, setTodaySeries] = useState<SystemMetricPoint[]>([]);
  const [yesterdayAvg, setYesterdayAvg] = useState<number | null>(null);
  const [chartWidth, setChartWidth] = useState(0);
  const [chartHeight, setChartHeight] = useState(0);
  const [processListHeight, setProcessListHeight] = useState(0);
  const [thermalListHeight, setThermalListHeight] = useState(0);
  const chartWrapRef = useRef<HTMLDivElement | null>(null);
  const processListRef = useRef<HTMLDivElement | null>(null);
  const thermalListRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = chartWrapRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? element.clientWidth;
      const height = entries[0]?.contentRect.height ?? element.clientHeight;
      const roundedWidth = Math.floor(width);
      const roundedHeight = Math.floor(height);
      setChartWidth((current) => (current === roundedWidth ? current : roundedWidth));
      setChartHeight((current) => (current === roundedHeight ? current : roundedHeight));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let alive = true;
    rpc<{ type: "HardwareInventory"; data: HardwareInventory }>({
      method: "GetHardwareInventory",
    })
      .then((r) => {
        if (alive) setBaseMhz(r.data.cpu.base_speed_mhz);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [r, t] = await Promise.all([
          rpc<{ type: "CpuSnapshot"; data: CpuSnapshot }>({
            method: "GetCpuSnapshot",
          }),
          rpc<{ type: "ThermalSnapshot"; data: ThermalSnapshot }>({
            method: "GetThermalSnapshot",
          }),
        ]);
        if (!alive) return;
        setSnap(r.data);
        setSensors(t.data.sensors);
        setCpuTemp(formatCelsius(pickCpuSensor(t.data.sensors)?.celsius));
        setError(null);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    };
    load();
    const id = setInterval(load, 2000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [selected, temp] = await Promise.all([
          loadHistory(range),
          loadTempHistory(range).catch(() => null),
        ]);
        if (!alive) return;
        setSeries(selected.data.series);
        setTempSeries(temp?.data.series ?? []);
        if (range === "today") {
          setTodaySeries(selected.data.series);
          setTodaySummary(selected.data.summary);
        } else {
          const today = await loadHistory("today");
          if (!alive) return;
          setTodaySeries(today.data.series);
          setTodaySummary(today.data.summary);
        }
        if (range === "yesterday") {
          setYesterdayAvg(selected.data.summary.avg);
        } else {
          const yday = await loadHistory("yesterday");
          if (alive) setYesterdayAvg(yday.data.summary.avg);
        }
      } catch (e) {
        console.error(e);
      }
    };
    load();
    const id = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [range]);

  const columns = useMemo(() => buildPeriodColumns(range), [range]);
  const cells = useMemo(
    () =>
      aggregateGrid(
        ["CPU"],
        columns,
        series.map((p) => ({ ts: p.ts, value: p.value, rowKey: "CPU" })),
      ),
    [columns, series],
  );
  const option = useMemo(
    () => chartOption(series, range, tempSeries),
    [series, range, tempSeries],
  );
  const chartSummary = useMemo(
    () => summarizeSeries(series.map((point) => ({ value: point.value }))),
    [series],
  );
  const tempGroups = useMemo(() => {
    const order: Record<string, number> = {
      cpu: 0,
      gpu: 1,
      motherboard: 2,
      memory: 3,
      storage: 4,
      other: 5,
    };
    return groupByHardware(sensors)
      .map((g) => ({
        ...g,
        sensors: g.sensors.filter((s) => {
          const name = s.sensor_name.toLowerCase();
          return (
            !name.includes("distance to tjmax") &&
            !name.includes("resolution") &&
            !name.includes("limit") &&
            !name.includes("warning temperature") &&
            !name.includes("critical temperature")
          );
        }),
      }))
      .filter((g) => g.sensors.length > 0)
      .sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9));
  }, [sensors]);

  const cpuSensor = useMemo(() => pickCpuSensor(sensors), [sensors]);

  const thermalPerColumn = clampInt((thermalListHeight - 56) / 21, 2, 12);
  const thermalShown = thermalPerColumn * 2;

  const thermalView = useMemo(() => {
    const excludeId = cpuSensor?.id;
    const groups = tempGroups
      .map((group) => ({
        ...group,
        sensors: group.sensors.filter((sensor) => sensor.id !== excludeId),
      }))
      .filter((group) => group.sensors.length > 0);

    const totalFiltered = groups.reduce((sum, group) => sum + group.sensors.length, 0);

    const rows = groups
      .flatMap((group) => group.sensors.map((sensor) => ({ sensor, group })))
      .sort((a, b) => (b.sensor.celsius ?? -Infinity) - (a.sensor.celsius ?? -Infinity));

    const buildGroups = (rowsToShow: typeof rows) => {
      const ids = new Set(rowsToShow.map((row) => row.sensor.id));
      return groups
        .map((group) => ({
          ...group,
          sensors: group.sensors.filter((sensor) => ids.has(sensor.id)),
        }))
        .filter((group) => group.sensors.length > 0);
    };

    let limit = Math.min(thermalShown, rows.length);
    let shownGroups = buildGroups(rows.slice(0, limit));
    while (limit > 0 && limit + shownGroups.length > thermalShown) {
      limit -= 1;
      shownGroups = buildGroups(rows.slice(0, limit));
    }

    const shown = shownGroups.reduce((sum, group) => sum + group.sensors.length, 0);

    return {
      shownGroups,
      total: totalFiltered,
      shown,
      hidden: Math.max(0, totalFiltered - shown),
    };
  }, [tempGroups, cpuSensor, thermalShown]);

  const brand = formatBrand(snap?.brand || "—");
  const vendor = snap?.vendor_id || "—";
  const mhz = baseMhz ?? snap?.frequency_mhz ?? null;
  const frequencyLabel = formatFrequency(mhz);
  const coreSpec = snap ? `${snap.physical_cores ?? "—"}C / ${snap.logical_cores}T` : "— / —";
  const meta = mhz != null ? `${coreSpec} · ${frequencyLabel} base` : coreSpec;

  const liveAvg = todaySummary.avg;
  const delta = liveAvg != null && yesterdayAvg != null ? liveAvg - yesterdayAvg : null;
  const deltaText =
    delta == null ? "—" : `${delta > 0 ? "+" : ""}${delta.toFixed(1)}%`;
  const deltaTone =
    delta == null
      ? "text-[var(--color-muted-foreground)]"
      : delta <= 0
        ? "text-[var(--color-success)]"
        : "text-[var(--color-destructive)]";

  const spark = useMemo(() => todaySeries.slice(-60).map((point) => point.value), [todaySeries]);
  const cores = snap?.per_core ?? [];
  let busiestIndex = -1;
  let busiestValue = -1;
  for (let i = 0; i < cores.length; i++) {
    const value = cores[i]!;
    if (value > busiestValue) {
      busiestValue = value;
      busiestIndex = i;
    }
  }

  const topProcesses = snap?.top_processes ?? [];
  const topProcess = topProcesses[0];
  const processRows = clampInt(processListHeight / 30, 3, 20);
  const visibleProcesses = topProcesses.slice(0, processRows);
  const hiddenProcesses = topProcesses.length - visibleProcesses.length;
  const maxProcess = visibleProcesses.reduce(
    (max, process) => Math.max(max, clampPct(process.cpu_percent)),
    0,
  );
  const status = utilState(snap?.utilization ?? 0);
  const activeRangeLabel =
    CHART_RANGES.find((entry) => entry.id === range)?.label ?? "Today";

  useEffect(() => {
    const processEl = processListRef.current;
    const thermalEl = thermalListRef.current;
    if (!processEl && !thermalEl) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const height = Math.floor(entry.contentRect.height);
        if (entry.target === processEl) {
          setProcessListHeight((current) => (current === height ? current : height));
        } else if (entry.target === thermalEl) {
          setThermalListHeight((current) => (current === height ? current : height));
        }
      }
    });
    if (processEl) observer.observe(processEl);
    if (thermalEl) observer.observe(thermalEl);
    return () => observer.disconnect();
  }, [topProcesses.length, sensors.length]);

  return (
    <div className="flex h-[calc(100dvh-2.5rem)] min-h-0 flex-col gap-3 overflow-hidden">
      {error && <p className="text-sm text-[var(--color-destructive)]">{error}</p>}

      <div className="grid min-h-0 flex-1 grid-cols-12 grid-rows-[auto_minmax(0,1.3fr)_minmax(0,1fr)_auto] gap-3">
      <Card className="col-span-12 min-h-0 overflow-hidden">
        <CardContent className="min-h-0 px-4 py-3">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-stretch">
            <div className="flex min-w-0 flex-col justify-between gap-3 xl:w-[31%]">
              <div className="flex items-center gap-3">
                <ProcessorMark brand={snap?.brand ?? ""} vendor={vendor} />
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold" title={brand}>
                    {brand}
                  </div>
                  <div
                    className="mt-0.5 truncate text-[11px] text-[var(--color-muted-foreground)]"
                    title={meta}
                  >
                    {meta}
                  </div>
                </div>
              </div>
              <div className="flex items-end gap-3">
                <div className="text-4xl font-semibold leading-none tabular-nums xl:text-5xl">
                  {formatPercent(snap?.utilization, 1)}
                </div>
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
                    status.tone,
                  )}
                >
                  {status.label}
                </span>
              </div>
            </div>

            <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]">
                  Today · utilization
                </span>
                <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-[var(--color-muted-foreground)]">
                  <span className="relative flex h-1.5 w-1.5" aria-hidden>
                    <span className="absolute inline-flex h-full w-full animate-pulse rounded-full bg-[var(--color-success)] opacity-70" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[var(--color-success)]" />
                  </span>
                  Live · 2s
                </span>
              </div>
              <Sparkline points={spark} />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-[var(--color-muted-foreground)]">
                <span>
                  Peak{" "}
                  <span className="font-semibold tabular-nums text-[var(--color-foreground)]">
                    {formatPercent(todaySummary.max, 0)}
                  </span>
                </span>
                <span>
                  Avg{" "}
                  <span className="font-semibold tabular-nums text-[var(--color-foreground)]">
                    {formatPercent(todaySummary.avg, 1)}
                  </span>
                </span>
                <span>
                  Δ{" "}
                  <span className={cn("font-semibold tabular-nums", deltaTone)}>
                    {deltaText}
                  </span>{" "}
                  vs yesterday
                </span>
              </div>
            </div>

            <div className="grid min-w-0 grid-cols-3 gap-2 xl:w-[34%]">
              <Kpi
                label="Temperature"
                value={cpuTemp}
                sub={cpuSensor?.sensor_name}
                title={cpuSensor?.sensor_name ?? cpuTemp}
              />
              <Kpi label="Frequency" value={frequencyLabel} sub="base clock" />
              <Kpi
                label="Top process"
                value={topProcess ? formatPercent(topProcess.cpu_percent, 1) : "—"}
                sub={topProcess?.process_name ?? "No samples"}
                title={topProcess?.process_name}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="col-span-12 flex min-h-0 min-w-0 flex-col overflow-hidden xl:col-span-8">
        <CardHeader className="flex flex-col gap-2 px-4 py-3 pb-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <CardTitle className="text-sm font-medium">Load history</CardTitle>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-[10px] text-[var(--color-muted-foreground)]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-1.5 w-1.5 rounded-full bg-[var(--color-primary)]"
                  aria-hidden
                />
                Utilization
              </span>
              {tempSeries.length > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-[var(--color-warning)]"
                    aria-hidden
                  />
                  Temperature
                </span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5 self-start rounded-md border border-[var(--color-border)] bg-[var(--color-muted)]/40 p-0.5 sm:self-auto">
            {CHART_RANGES.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => setRange(entry.id)}
                aria-pressed={range === entry.id}
                className={cn(
                  "rounded px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]",
                  range === entry.id
                    ? "bg-[var(--color-primary)] text-[var(--color-primary-foreground)]"
                    : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]",
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="flex min-h-0 min-w-0 flex-1 flex-col px-4 py-3 pt-1">
          <div
            ref={chartWrapRef}
            className="flex-1 min-h-[120px] min-w-0"
            role="img"
            aria-label="CPU utilization and temperature over time"
          >
            {series.length === 0 ? (
              <div className="flex h-full min-h-[120px] items-center justify-center text-sm text-[var(--color-muted-foreground)]">
                No samples for this range yet.
              </div>
            ) : chartWidth > 0 ? (
              <ReactECharts
                key={`${chartWidth}x${chartHeight}`}
                option={option}
                notMerge
                lazyUpdate
                style={{ width: chartWidth, height: Math.max(chartHeight, 120) }}
              />
            ) : null}
          </div>
          <div className="mt-2 grid grid-cols-4 gap-2 border-t border-[var(--color-border)] pt-2">
            <Stat label="Avg" value={formatPercent(chartSummary.avg, 1)} />
            <Stat label="Peak" value={formatPercent(chartSummary.max, 0)} />
            <Stat label="Min" value={formatPercent(chartSummary.min, 0)} />
            <Stat label="Samples" value={String(chartSummary.sample_count)} />
          </div>
        </CardContent>
      </Card>

      <Card className="col-span-12 flex min-h-0 flex-col overflow-hidden xl:col-span-4">
        <CardHeader className="flex-row items-center justify-between gap-2 px-4 py-3 pb-1">
          <CardTitle className="text-sm font-medium">Cores</CardTitle>
          <div className="text-right text-[10px] leading-tight text-[var(--color-muted-foreground)]">
            <div>
              {cores.length} {cores.length === 1 ? "thread" : "threads"}
            </div>
            {busiestIndex >= 0 && (
              <div>
                Busiest C{busiestIndex} · {formatPercent(busiestValue, 0)}
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col px-4 py-3 pt-1">
          {cores.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-6 text-sm text-[var(--color-muted-foreground)]">
              No per-core samples yet.
            </div>
          ) : (
            <div
              className={cn(
                "grid min-h-0 flex-1 auto-rows-fr gap-1.5 overflow-hidden",
                coreGridClass(cores.length),
              )}
            >
              {cores.map((value, index) => (
                <CoreTile key={index} index={index} value={value} />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="col-span-12 flex min-h-0 flex-col overflow-hidden xl:col-span-7">
        <CardHeader className="flex-row items-center justify-between gap-2 px-4 py-3 pb-1">
          <CardTitle className="text-sm font-medium">Top processes</CardTitle>
          <span className="text-[10px] text-[var(--color-muted-foreground)]">
            {topProcesses.length} {topProcesses.length === 1 ? "process" : "processes"}
          </span>
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col px-4 py-3 pt-1">
          {topProcesses.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-6 text-sm text-[var(--color-muted-foreground)]">
              No process samples yet.
            </div>
          ) : (
            <div ref={processListRef} className="flex min-h-0 flex-1 flex-col">
              <ul className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {visibleProcesses.map((process, index) => {
                  const pct = clampPct(process.cpu_percent);
                  const width = maxProcess > 0 ? (pct / maxProcess) * 100 : 0;
                  return (
                    <li
                      key={`${process.process_name}-${index}`}
                      className="flex min-h-0 flex-1 items-center gap-2 text-sm"
                    >
                      <span className="w-4 shrink-0 text-right text-[10px] tabular-nums text-[var(--color-muted-foreground)]">
                        {index + 1}
                      </span>
                      <span
                        className="min-w-0 flex-1 truncate"
                        title={process.process_name}
                      >
                        {process.process_name}
                      </span>
                      <div className="relative h-[3px] flex-1 overflow-hidden rounded-full bg-[var(--color-muted)]">
                        <div
                          className="h-full rounded-full bg-[var(--color-primary)]"
                          style={{ width: `${width}%` }}
                        />
                      </div>
                      <span className="w-12 shrink-0 text-right font-medium tabular-nums">
                        {formatPercent(pct, 1)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {hiddenProcesses > 0 && (
                <p className="mt-1 text-[10px] text-[var(--color-muted-foreground)]">
                  +{hiddenProcesses} more processes
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="col-span-12 flex min-h-0 flex-col overflow-hidden xl:col-span-5">
        <CardHeader className="flex-row items-center justify-between gap-2 px-4 py-3 pb-1">
          <CardTitle className="text-sm font-medium">Thermals</CardTitle>
          <span className="text-[10px] text-[var(--color-muted-foreground)]">
            {thermalView.total} {thermalView.total === 1 ? "sensor" : "sensors"}
          </span>
        </CardHeader>
        <CardContent className="flex min-h-0 flex-1 flex-col px-4 py-3 pt-1">
          {sensors.length === 0 ? (
            <div className="flex flex-1 items-center justify-center py-4 text-center text-sm text-[var(--color-muted-foreground)]">
              No temperature sensors reported. Alamut tried LibreHardwareMonitor and the native
              Windows ACPI thermal interface, but this machine did not expose a readable sensor.
            </div>
          ) : (
            <div ref={thermalListRef} className="flex min-h-0 flex-1 flex-col gap-2">
              <div className="flex items-end justify-between gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-muted)]/25 px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate text-[10px] font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]">
                    {cpuSensor?.hardware_name || "CPU"}
                  </div>
                  <div
                    className="truncate text-xs text-[var(--color-foreground)]/80"
                    title={cpuSensor?.sensor_name}
                  >
                    {cpuSensor?.sensor_name || "No CPU sensor"}
                  </div>
                </div>
                <div className="shrink-0 text-3xl font-semibold leading-none tabular-nums text-[var(--color-warning)]">
                  {formatCelsius(cpuSensor?.celsius)}
                </div>
              </div>

              {thermalView.shownGroups.length > 0 && (
                <div className="min-h-0 flex-1 overflow-hidden columns-2 gap-x-6">
                  {thermalView.shownGroups.map((group) => (
                    <Fragment key={group.key}>
                      <div className="mt-1 mb-0.5 flex items-baseline justify-between gap-2 border-b border-[var(--color-border)] pb-0.5 break-inside-avoid first:mt-0">
                        <span
                          className="truncate text-[10px] font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]"
                          title={group.hardwareName}
                        >
                          {group.hardwareName}
                        </span>
                        <span className="shrink-0 text-[9px] uppercase tracking-wide text-[var(--color-muted-foreground)]">
                          {kindLabel(group.kind)}
                        </span>
                      </div>
                      {group.sensors.map((sensor) => (
                        <div
                          key={sensor.id}
                          className="flex justify-between gap-2 py-0.5 text-xs break-inside-avoid"
                        >
                          <span
                            className="truncate text-[var(--color-muted-foreground)]"
                            title={sensor.sensor_name}
                          >
                            {sensor.sensor_name}
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {formatCelsius(sensor.celsius)}
                          </span>
                        </div>
                      ))}
                    </Fragment>
                  ))}
                </div>
              )}

              {thermalView.hidden > 0 && (
                <p className="text-[10px] text-[var(--color-muted-foreground)]">
                  +{thermalView.hidden} more sensors
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="col-span-12 flex min-h-0 flex-col overflow-hidden">
        <CardHeader className="flex-row items-center justify-between px-4 py-2 pb-1">
          <CardTitle className="text-sm font-medium">
            Period averages · {activeRangeLabel}
          </CardTitle>
        </CardHeader>
        <CardContent className="min-h-0 px-4 py-2 pt-1">
          <LatencyPeriodGrid
            rows={["CPU"]}
            columns={columns}
            cells={cells}
            unit="%"
            rowHeader="Metric"
          />
        </CardContent>
      </Card>
      </div>
    </div>
  );
}
