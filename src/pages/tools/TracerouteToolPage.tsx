import { useCallback, useState } from "react";
import { Activity, Clock, Waypoints } from "lucide-react";
import { CountryBadge } from "@/components/CountryBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { fetchIpInfo, formatAsn, isPublicIpv4, type IpInfo } from "@/lib/ipInfo";
import { SortableTh, useSortableRows } from "@/lib/sortable";
import { runTracerouteLive } from "@/lib/tools";
import { formatMs } from "@/lib/utils";

type HopRow = {
  hop: number;
  address: string | null;
  rtt_ms: number | null;
  geo: IpInfo | null | undefined;
};

export function TracerouteToolPage() {
  const [target, setTarget] = useState("1.1.1.1");
  const [hops, setHops] = useState<HopRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const getHopValue = useCallback(
    (row: HopRow, key: "hop" | "ip" | "rtt" | "country" | "asn") => {
      switch (key) {
        case "hop":
          return row.hop;
        case "ip":
          return row.address ?? "";
        case "rtt":
          return row.rtt_ms;
        case "country":
          return row.geo?.country ?? "";
        case "asn":
          return formatAsn(row.geo);
      }
    },
    [],
  );
  const { sorted: sortedHops, sort, toggle } = useSortableRows(hops, getHopValue);

  const rtts = hops
    .map((h) => h.rtt_ms)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const maxRtt = rtts.length ? Math.max(...rtts) : 0;
  const minRtt = rtts.length ? Math.min(...rtts) : null;
  const avgRtt = rtts.length
    ? rtts.reduce((sum, v) => sum + v, 0) / rtts.length
    : null;

  const run = async () => {
    setBusy(true);
    setError(null);
    setHops([]);
    setShowAll(false);
    try {
      await runTracerouteLive({
        target,
        maxHops: 20,
        onHop: (p) => {
          if (p.phase !== "hop" || p.hop == null) return;
          const row: HopRow = {
            hop: p.hop,
            address: p.address,
            rtt_ms: p.rtt_ms,
            geo: undefined,
          };
          setHops((prev) => {
            const next = [...prev.filter((h) => h.hop !== row.hop), row];
            next.sort((a, b) => a.hop - b.hop);
            return next;
          });
          if (isPublicIpv4(p.address)) {
            const ip = p.address!;
            const hopNum = p.hop;
            fetchIpInfo(ip).then((info) => {
              setHops((prev) =>
                prev.map((h) => (h.hop === hopNum && h.address === ip ? { ...h, geo: info } : h)),
              );
            });
          } else {
            setHops((prev) => prev.map((h) => (h.hop === p.hop ? { ...h, geo: null } : h)));
          }
        },
      });
    } catch {
      setError("The traceroute could not be completed. Check the target and try again.");
    } finally {
      setBusy(false);
    }
  };

  const visibleHops = showAll ? sortedHops : sortedHops.slice(0, 10);
  const canShowMore = sortedHops.length > 10;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <Card className="shrink-0">
        <CardHeader>
          <CardTitle>Traceroute</CardTitle>
        </CardHeader>
        <CardContent className="flex gap-2">
          <Input value={target} onChange={(e) => setTarget(e.target.value)} />
          <Button disabled={busy} onClick={() => void run()}>
            {busy ? "Tracing…" : "Trace"}
          </Button>
        </CardContent>
      </Card>

      {error && (
        <div className="shrink-0 rounded-md border border-[var(--color-destructive)]/40 bg-[var(--color-destructive)]/10 px-3 py-2 text-sm">
          {error}
        </div>
      )}

      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { icon: Waypoints, label: "Target", value: target || "—" },
          { icon: Activity, label: "Hops", value: String(hops.length) },
          { icon: Clock, label: "Min / Avg RTT", value: `${formatMs(minRtt)} / ${formatMs(avgRtt)}` },
          { icon: Clock, label: "Max RTT", value: formatMs(maxRtt || null) },
        ].map(({ icon: Icon, label, value }) => (
          <div
            key={label}
            className="flex items-center gap-2.5 rounded-lg border border-[var(--color-border)]/60 bg-[var(--color-muted)]/40 px-3 py-2.5"
          >
            <Icon className="h-4 w-4 shrink-0 text-[var(--color-accent)]" />
            <span className="text-sm text-[var(--color-muted-foreground)]">{label}</span>
            <span className="ml-auto max-w-[160px] truncate text-right text-sm font-medium">
              {value}
            </span>
          </div>
        ))}
      </div>

      <Card className="flex min-h-0 flex-1 flex-col">
        <CardHeader className="shrink-0">
          <CardTitle>Hops</CardTitle>
        </CardHeader>
        <CardContent className="min-h-0 flex-1 overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[var(--color-muted-foreground)]">
                <SortableTh
                  label="#"
                  active={sort.key === "hop"}
                  dir={sort.dir}
                  onClick={() => toggle("hop")}
                />
                <SortableTh
                  label="IP"
                  active={sort.key === "ip"}
                  dir={sort.dir}
                  onClick={() => toggle("ip")}
                />
                <SortableTh
                  label="RTT"
                  active={sort.key === "rtt"}
                  dir={sort.dir}
                  onClick={() => toggle("rtt")}
                />
                <SortableTh
                  label="Country"
                  active={sort.key === "country"}
                  dir={sort.dir}
                  onClick={() => toggle("country")}
                />
                <SortableTh
                  label="ASN"
                  active={sort.key === "asn"}
                  dir={sort.dir}
                  onClick={() => toggle("asn")}
                />
              </tr>
            </thead>
            <tbody>
              {visibleHops.map((h) => {
                const pct = maxRtt > 0 && h.rtt_ms != null ? Math.max(2, (h.rtt_ms / maxRtt) * 100) : 0;
                return (
                  <tr key={h.hop} className="border-t border-[var(--color-border)]">
                    <td className="py-1.5 pr-2 font-mono text-xs">{h.hop}</td>
                    <td className="pr-2 font-mono text-xs">{h.address ?? "*"}</td>
                    <td className="pr-2">
                      <div className="font-mono text-xs">{formatMs(h.rtt_ms)}</div>
                      <div className="mt-1 h-1 w-24 overflow-hidden rounded-full bg-[var(--color-muted)]">
                        <div
                          className="h-full rounded-full bg-[var(--color-primary)]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </td>
                    <td className="pr-2">
                      <CountryBadge
                        country={h.geo?.country}
                        empty={h.geo === undefined ? "…" : "—"}
                      />
                    </td>
                    <td className="text-xs text-[var(--color-muted-foreground)]">
                      {formatAsn(h.geo)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {hops.length === 0 && (
            <p className="py-4 text-sm text-[var(--color-muted-foreground)]">
              {busy
                ? "Tracing the route. Hops will appear as they arrive."
                : "Enter a target and run a trace to see the hops."}
            </p>
          )}
          {canShowMore ? (
            <div className="flex justify-center pt-3">
              <Button size="sm" variant="outline" onClick={() => setShowAll((s) => !s)}>
                {showAll ? "Show less" : `Show all ${sortedHops.length}`}
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
