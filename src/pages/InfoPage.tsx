import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  CircuitBoard,
  Cpu,
  Gpu,
  HardDrive,
  Monitor,
  MemoryStick,
  Server,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { HwVendorLogo } from "@/components/HwVendorLogo";
import { matchHwVendor } from "@/lib/hwVendor";
import {
  rpc,
  type CpuSnapshot,
  type EnvVar,
  type GpuInfo,
  type HardwareInventory,
  type PowerEvent,
  type ThermalSnapshot,
} from "@/lib/api";
import { formatBytes, formatPercent } from "@/lib/systemMetrics";
import { formatCelsius, pickGpuSensors } from "@/lib/thermal";
import { cn } from "@/lib/utils";

type Accent = {
  icon: string;
  bar: string;
};

const ACCENT = {
  cpu: {
    icon: "bg-sky-500/15 text-sky-400",
    bar: "bg-sky-500",
  },
  memory: {
    icon: "bg-violet-500/15 text-violet-400",
    bar: "bg-violet-500",
  },
  storage: {
    icon: "bg-emerald-500/15 text-emerald-400",
    bar: "bg-emerald-500",
  },
  gpu: {
    icon: "bg-blue-500/15 text-blue-400",
    bar: "bg-blue-500",
  },
  board: {
    icon: "bg-amber-500/15 text-amber-400",
    bar: "bg-amber-500",
  },
  os: {
    icon: "bg-rose-500/15 text-rose-400",
    bar: "bg-rose-500",
  },
  system: {
    icon: "bg-teal-500/15 text-teal-400",
    bar: "bg-teal-500",
  },
} satisfies Record<string, Accent>;

const CARDS_PER_ROW = 3;
const MAX_PAGES = 3;

function formatMhz(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1000) return `${(value / 1000).toFixed(2)} GHz`;
  return `${value} MHz`;
}

function formatMemMhz(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  return `${value} MHz`;
}

function formatUptime(secs: number | null | undefined): string {
  if (secs == null || !Number.isFinite(secs) || secs < 0) return "—";
  const d = Math.floor(secs / 86_400);
  const h = Math.floor((secs % 86_400) / 3_600);
  const m = Math.floor((secs % 3_600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function brandModel(brand: string, model: string): string {
  const b = brand.trim();
  const m = model.trim();
  if (b && m) {
    if (m.toLowerCase().includes(b.toLowerCase())) return m;
    return `${b} ${m}`;
  }
  return b || m || "—";
}

function orDash(value: string | null | undefined): string {
  const v = value?.trim();
  return v ? v : "—";
}

function countText(value: number | null | undefined): string {
  return value != null && value > 0 ? String(value) : "—";
}

function gpuMemoryKind(gpu: GpuInfo): "Shared" | "Dedicated" {
  const s = `${gpu.brand} ${gpu.model}`.toLowerCase();
  if (/\barc\b|rtx|gtx|radeon rx|geforce|quadro/.test(s)) return "Dedicated";
  if (/uhd|iris|intel|radeon\(tm\) graphics/.test(s)) return "Shared";
  return "Dedicated";
}

function envLookup(vars: EnvVar[], name: string): string | null {
  const found = vars.find((v) => v.name.toLowerCase() === name.toLowerCase());
  const value = found?.value?.trim();
  return value ? value : null;
}

function VendorLogo({ brand, model }: { brand: string; model: string }) {
  return (
    <HwVendorLogo
      vendor={matchHwVendor(brand, model)}
      className="ml-auto h-10 w-auto max-w-[6rem] object-contain"
    />
  );
}

function DetailCard({
  icon: Icon,
  accent,
  title,
  rows,
  action,
  logo,
}: {
  icon: LucideIcon;
  accent: Accent;
  title: string;
  rows: { label: string; value: ReactNode }[];
  action?: { to: string; label: string };
  logo?: ReactNode;
}) {
  return (
    <Card className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-4 pt-4">
        <div className={cn("flex h-8 w-8 items-center justify-center rounded-lg", accent.icon)}>
          <Icon className="h-4 w-4" aria-hidden />
        </div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {logo}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
        {rows.map((row) => (
          <div
            key={row.label}
            className="flex items-center justify-between gap-3 border-b border-[var(--color-border)]/70 py-2 text-sm last:border-b-0"
          >
            <span className="text-[var(--color-muted-foreground)]">{row.label}</span>
            <span className="text-right font-medium">{row.value}</span>
          </div>
        ))}
      </div>
      {action ? (
        <div className="shrink-0 p-3 pt-1">
          <Link
            to={action.to}
            className="flex h-9 items-center justify-center rounded-md border border-[var(--color-border)] bg-transparent text-sm font-medium text-[var(--color-primary)] transition-colors hover:bg-[var(--color-muted)]"
          >
            {action.label}
          </Link>
        </div>
      ) : null}
    </Card>
  );
}

export function InfoPage() {
  const [inv, setInv] = useState<HardwareInventory | null>(null);
  const [gpuTemps, setGpuTemps] = useState<{ label: string; value: string }[]>([]);
  const [cpuTemp, setCpuTemp] = useState("—");
  const [cpuUtil, setCpuUtil] = useState<number | null>(null);
  const [uptimeSecs, setUptimeSecs] = useState<number | null>(null);
  const [host, setHost] = useState("—");
  const [user, setUser] = useState("—");
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    rpc<{ type: "HardwareInventory"; data: HardwareInventory }>({
      method: "GetHardwareInventory",
    })
      .then((r) => {
        if (!alive) return;
        setInv(r.data);
        setError(null);
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    Promise.allSettled([
      rpc<{ type: "EnvVars"; data: EnvVar[] }>({
        method: "ListEnvVars",
        params: { scope: "user" },
      }),
      rpc<{ type: "EnvVars"; data: EnvVar[] }>({
        method: "ListEnvVars",
        params: { scope: "system" },
      }),
    ]).then((results) => {
      if (!alive) return;
      const vars = results.flatMap((r) => (r.status === "fulfilled" ? r.value.data : []));
      setHost(envLookup(vars, "COMPUTERNAME") ?? "—");
      setUser(envLookup(vars, "USERNAME") ?? "—");
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    rpc<{ type: "PowerEvents"; data: { uptime_secs: number; events: PowerEvent[] } }>({
      method: "GetPowerEvents",
      params: { range: "today", start_ts: null, end_ts: null },
    })
      .then((r) => {
        if (alive) setUptimeSecs(r.data.uptime_secs);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const loadLive = () => {
      rpc<{ type: "ThermalSnapshot"; data: ThermalSnapshot }>({
        method: "GetThermalSnapshot",
      })
        .then((r) => {
          if (!alive) return;
          setGpuTemps(
            pickGpuSensors(r.data.sensors).map((s) => ({
              label: s.hardware_name,
              value: formatCelsius(s.celsius),
            })),
          );
          const cpu = r.data.sensors.find((s) => s.hardware_kind === "cpu" && s.celsius != null);
          setCpuTemp(formatCelsius(cpu?.celsius));
        })
        .catch(() => {
          if (alive) setGpuTemps([]);
        });
      rpc<{ type: "CpuSnapshot"; data: CpuSnapshot }>({ method: "GetCpuSnapshot" })
        .then((r) => {
          if (alive) setCpuUtil(r.data.utilization);
        })
        .catch(() => {});
    };
    loadLive();
    const id = setInterval(loadLive, 2000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  const os = inv?.os;
  const cpu = inv?.cpu;
  const mem = inv?.memory;
  const mb = inv?.motherboard;
  const disks = inv?.disks ?? [];
  const gpus = inv?.gpus ?? [];

  const cards = useMemo(() => {
    const next: { key: string; node: ReactNode }[] = [];
    const hostName = host && host !== "—" ? host : orDash(os?.name);

    next.push({
      key: "system",
      node: (
        <DetailCard
          icon={Server}
          accent={ACCENT.system}
          title="System"
          rows={[
            { label: "Host", value: hostName },
            { label: "User", value: user },
            { label: "Uptime", value: formatUptime(uptimeSecs) },
            {
              label: "CPU Utilization",
              value: cpuUtil != null ? formatPercent(cpuUtil, 0) : "—",
            },
            { label: "CPU Temperature", value: cpuTemp },
          ]}
        />
      ),
    });

    next.push({
      key: "os",
      node: (
        <DetailCard
          icon={Monitor}
          accent={ACCENT.os}
          title="Operating System"
          logo={
            <HwVendorLogo
              vendor="microsoft"
              className="ml-auto h-10 w-auto max-w-[6rem] object-contain"
            />
          }
          rows={[
            { label: "Name", value: orDash(os?.name) },
            { label: "Version", value: orDash(os?.version) },
            { label: "Build", value: orDash(os?.kernel_version) },
            { label: "Architecture", value: orDash(os?.architecture) },
          ]}
        />
      ),
    });

    next.push({
      key: "cpu",
      node: (
        <DetailCard
          icon={Cpu}
          accent={ACCENT.cpu}
          title="Processor"
          logo={<VendorLogo brand={cpu?.brand ?? ""} model={cpu?.model ?? ""} />}
          rows={[
            { label: "Brand", value: orDash(cpu?.brand) },
            { label: "Model", value: orDash(cpu?.model) },
            { label: "Base Clock", value: formatMhz(cpu?.base_speed_mhz) },
            { label: "Physical Cores", value: countText(cpu?.physical_cores) },
            { label: "Logical Processors", value: countText(cpu?.logical_processors) },
            {
              label: "Utilization",
              value: cpuUtil != null ? formatPercent(cpuUtil, 0) : "—",
            },
            {
              label: "Temperature",
              value:
                cpuTemp === "—" ? (
                  "—"
                ) : (
                  <span className="rounded-full bg-sky-500/20 px-2.5 py-0.5 text-xs font-medium text-sky-300">
                    {cpuTemp}
                  </span>
                ),
            },
          ]}
        />
      ),
    });

    next.push({
      key: "memory",
      node: (
        <DetailCard
          icon={MemoryStick}
          accent={ACCENT.memory}
          title="Memory"
          logo={<VendorLogo brand={mem?.brand ?? ""} model={mem?.model ?? ""} />}
          action={{ to: "/system/memory", label: "View Memory Details" }}
          rows={[
            { label: "Total Size", value: mem ? formatBytes(mem.size_bytes) : "—" },
            { label: "Type", value: orDash(mem?.memory_type) },
            { label: "Form Factor", value: orDash(mem?.form_factor) },
            { label: "Modules", value: countText(mem?.modules) },
            {
              label: "Capacity per Module",
              value: mem?.module_size_bytes != null ? formatBytes(mem.module_size_bytes) : "—",
            },
            { label: "Configured Speed", value: formatMemMhz(mem?.configured_speed_mhz) },
            { label: "Rated Speed", value: formatMemMhz(mem?.speed_mhz) },
          ]}
        />
      ),
    });

    if (disks.length === 0) {
      next.push({
        key: "storage-empty",
        node: (
          <DetailCard
            icon={HardDrive}
            accent={ACCENT.storage}
            title="Storage"
            rows={[
              { label: "Model", value: "—" },
              { label: "Capacity", value: "—" },
            ]}
          />
        ),
      });
    } else {
      disks.forEach((d, i) => {
        next.push({
          key: `storage-${i}-${d.model}`,
          node: (
            <DetailCard
              icon={HardDrive}
              accent={ACCENT.storage}
              title={disks.length > 1 ? `Storage ${i + 1}` : "Storage"}
              logo={<VendorLogo brand={d.brand} model={d.model} />}
              action={{
                to: "/system/storage",
                label: "View Storage Details",
              }}
              rows={[
                { label: "Model", value: brandModel(d.brand, d.model) },
                { label: "Type", value: d.kind.toUpperCase() },
                { label: "Capacity", value: formatBytes(d.capacity_bytes) },
                { label: "Interface", value: orDash(d.interface_type) },
                {
                  label: "Partitions",
                  value: d.partitions != null ? String(d.partitions) : "—",
                },
                { label: "Media Type", value: orDash(d.media_type) },
                { label: "Firmware", value: orDash(d.firmware_revision) },
                { label: "Serial Number", value: orDash(d.serial_number) },
              ]}
            />
          ),
        });
      });
    }

    if (gpus.length === 0) {
      next.push({
        key: "gpu-empty",
        node: (
          <DetailCard
            icon={Gpu}
            accent={ACCENT.gpu}
            title="Graphics"
            rows={[{ label: "Adapter", value: "No GPU detected" }]}
          />
        ),
      });
    } else {
      gpus.forEach((g, i) => {
        const kind = gpuMemoryKind(g);
        const memText = g.memory_bytes != null ? formatBytes(g.memory_bytes) : "—";
        next.push({
          key: `gpu-${i}-${g.model}`,
          node: (
            <DetailCard
              icon={Gpu}
              accent={ACCENT.gpu}
              title={gpus.length > 1 ? `Graphics ${i + 1}` : "Graphics"}
              logo={<VendorLogo brand={g.brand} model={g.model} />}
              rows={[
                { label: "Adapter", value: brandModel(g.brand, g.model) },
                { label: "Dedicated Memory", value: kind === "Dedicated" ? memText : "—" },
                { label: "Shared Memory", value: kind === "Shared" ? memText : "—" },
                {
                  label: "CUDA Cores",
                  value: g.cuda_cores != null ? g.cuda_cores.toLocaleString() : "—",
                },
                {
                  label: "Tensor Cores",
                  value: g.tensor_cores != null ? g.tensor_cores.toLocaleString() : "—",
                },
                { label: "Temperature", value: gpuTemps[i]?.value ?? "—" },
              ]}
            />
          ),
        });
      });
    }

    next.push({
      key: "motherboard",
      node: (
        <DetailCard
          icon={CircuitBoard}
          accent={ACCENT.board}
          title="Motherboard"
          logo={<VendorLogo brand={mb?.brand ?? ""} model={mb?.model ?? ""} />}
          rows={[
            { label: "Brand", value: orDash(mb?.brand) },
            { label: "Model", value: orDash(mb?.model) },
            { label: "RAM Slots", value: mb?.ram_slots != null ? String(mb.ram_slots) : "—" },
            { label: "Total Memory", value: mem ? formatBytes(mem.size_bytes) : "—" },
            { label: "Used Slots", value: countText(mem?.modules) },
          ]}
        />
      ),
    });

    return next;
  }, [cpu, cpuTemp, cpuUtil, disks, gpus, gpuTemps, host, mb, mem, os, uptimeSecs, user]);

  // Split the cards over at most three pages, balanced so no page is left with a
  // single orphan card (7 cards → 3 / 2 / 2, 13 cards → 5 / 4 / 4).
  const pages = useMemo(() => {
    const total = cards.length;
    const count = Math.min(MAX_PAGES, Math.max(1, Math.ceil(total / CARDS_PER_ROW)));
    const base = Math.floor(total / count);
    const remainder = total % count;
    const out: (typeof cards)[] = [];
    let offset = 0;
    for (let i = 0; i < count; i += 1) {
      const size = base + (i < remainder ? 1 : 0);
      out.push(cards.slice(offset, offset + size));
      offset += size;
    }
    return out;
  }, [cards]);

  const totalPages = pages.length;
  const currentPage = Math.min(page, totalPages - 1);
  const visible = pages[currentPage] ?? [];
  const pageStart = pages
    .slice(0, currentPage)
    .reduce((sum, chunk) => sum + chunk.length, 0);
  const multiRow = pages.some((chunk) => chunk.length > CARDS_PER_ROW);

  return (
    <div className="flex h-[calc(100dvh-2.5rem)] min-h-0 flex-col gap-4 overflow-hidden">
      {error ? <p className="shrink-0 text-sm text-red-400">{error}</p> : null}

      <div
        className={cn(
          "grid min-h-0 flex-1 auto-rows-fr gap-4",
          "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
          multiRow && "lg:grid-rows-2",
        )}
      >
        {visible.map((card) => (
          <div key={card.key} className="min-h-0">
            {card.node}
          </div>
        ))}
      </div>

      {totalPages > 1 ? (
        <div className="flex shrink-0 flex-wrap items-center gap-3 text-xs text-[var(--color-muted-foreground)]">
          <span className="tabular-nums">
            {pageStart + 1}-{pageStart + visible.length} of {cards.length}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={currentPage === 0}
              onClick={() => setPage(Math.max(0, currentPage - 1))}
              className="gap-1"
            >
              <ChevronLeft className="h-4 w-4" />
              Prev
            </Button>
            <span className="tabular-nums">
              Page {currentPage + 1} of {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={currentPage >= totalPages - 1}
              onClick={() => setPage(Math.min(totalPages - 1, currentPage + 1))}
              className="gap-1"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
