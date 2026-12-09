import { useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";
import { CountryBadge } from "@/components/CountryBadge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  formatAsn,
  isPublicIpv4,
  looksLikeIpv4,
  type IpInfo,
} from "@/lib/ipInfo";
import { formatPeakHourLabel, peakHourFromSeries } from "@/lib/usageStats";
import { formatTs, formatUsageGb } from "@/lib/utils";

export type DetailPoint = {
  hour_ts: number;
  process_name: string;
  remote_ip: string | null;
  host: string | null;
  bytes_in: number;
  bytes_out: number;
};

export type DetailKind = "ip" | "host";

export type HourlyBucket = { label: string; bytes: number };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  kind: DetailKind;
  points: DetailPoint[];
  /** Traffic per heatmap column, in display order. */
  hourly: HourlyBucket[];
  /** `undefined` = lookup in flight, `null` = nothing found. */
  info: IpInfo | null | undefined;
};

function InfoRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 px-3 py-2">
      <span className="text-xs text-[var(--color-muted-foreground)]">{label}</span>
      <span className="text-right text-sm">{children}</span>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-muted)]/40 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-[var(--color-muted-foreground)]">
        {label}
      </div>
      <div className="mt-0.5 text-sm font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function HourlyBars({ hourly }: { hourly: HourlyBucket[] }) {
  const max = Math.max(0, ...hourly.map((b) => b.bytes));
  const hasData = max > 0;
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between text-xs font-medium">
        <span>Traffic over time</span>
        <span className="font-normal text-[var(--color-muted-foreground)]">
          peak {formatUsageGb(max)}
        </span>
      </div>
      {hasData ? (
        <div className="flex h-16 items-end gap-px">
          {hourly.map((b, i) => {
            const height = max > 0 ? Math.max(2, (b.bytes / max) * 100) : 0;
            return (
              <div
                key={`${b.label}-${i}`}
                className="group relative flex h-full flex-1 items-end"
                title={`${b.label}: ${formatUsageGb(b.bytes)}`}
              >
                <div
                  className="w-full rounded-t-sm bg-blue-500/70 group-hover:bg-blue-400"
                  style={{ height: `${height}%` }}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-[var(--color-muted-foreground)]">No traffic recorded</p>
      )}
      {hasData && hourly.length > 1 && (
        <div className="mt-1 flex justify-between text-[10px] text-[var(--color-muted-foreground)]">
          <span>{hourly[0]?.label}</span>
          <span>{hourly[hourly.length - 1]?.label}</span>
        </div>
      )}
    </div>
  );
}

export function HostDetailDialog({
  open,
  onOpenChange,
  label,
  kind,
  points,
  hourly,
  info,
}: Props) {
  const [copied, setCopied] = useState(false);

  const stats = useMemo(() => {
    let bytesIn = 0;
    let bytesOut = 0;
    let first: number | null = null;
    let last: number | null = null;
    const hours = new Set<number>();

    for (const p of points) {
      bytesIn += p.bytes_in;
      bytesOut += p.bytes_out;
      if (first == null || p.hour_ts < first) first = p.hour_ts;
      if (last == null || p.hour_ts > last) last = p.hour_ts;
      hours.add(p.hour_ts);
    }

    return {
      bytesIn,
      bytesOut,
      total: bytesIn + bytesOut,
      first,
      last,
      hours: hours.size,
      samples: points.length,
      peak: peakHourFromSeries(points),
    };
  }, [points]);

  const isIp = kind === "ip";
  const publicIp = isIp && looksLikeIpv4(label) && isPublicIpv4(label);

  const copy = async () => {
    try {
      await navigator.clipboard?.writeText(label);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable — ignore */
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} className="max-w-md">
      <DialogHeader>
        <DialogTitle className="break-all font-mono text-base">{label}</DialogTitle>
        <DialogDescription>
          {isIp ? "Remote IP address" : "Host / URL"} · usage in the selected range
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          <Metric label="Total" value={formatUsageGb(stats.total)} />
          <Metric label="In" value={formatUsageGb(stats.bytesIn)} />
          <Metric label="Out" value={formatUsageGb(stats.bytesOut)} />
        </div>

        <div className="divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)]">
          {isIp && (
            <>
              <InfoRow label="Country">
                {!looksLikeIpv4(label) ? (
                  "—"
                ) : !publicIp ? (
                  <span className="text-[var(--color-muted-foreground)]">
                    Private / local address
                  </span>
                ) : info === undefined ? (
                  <span className="text-[var(--color-muted-foreground)]">Looking up…</span>
                ) : (
                  <CountryBadge country={info?.country} />
                )}
              </InfoRow>
              <InfoRow label="Network">
                {!publicIp ? (
                  "—"
                ) : info === undefined ? (
                  <span className="text-[var(--color-muted-foreground)]">…</span>
                ) : (
                  <span className="break-all">{formatAsn(info)}</span>
                )}
              </InfoRow>
              <InfoRow label="ASN">{info?.asn != null ? `AS${info.asn}` : "—"}</InfoRow>
            </>
          )}
          <InfoRow label="Active hours">
            {stats.hours} hour{stats.hours === 1 ? "" : "s"}
          </InfoRow>
          <InfoRow label="Peak hour">
            {stats.peak ? formatPeakHourLabel(stats.peak.hour) : "—"}
          </InfoRow>
          <InfoRow label="First seen">
            {stats.first != null ? formatTs(stats.first) : "—"}
          </InfoRow>
          <InfoRow label="Last seen">
            {stats.last != null ? formatTs(stats.last) : "—"}
          </InfoRow>
          <InfoRow label="Samples">{stats.samples}</InfoRow>
        </div>

        <HourlyBars hourly={hourly} />
      </div>

      <DialogFooter>
        <Button variant="outline" size="sm" onClick={() => void copy()}>
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button size="sm" onClick={() => onOpenChange(false)}>
          Close
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
