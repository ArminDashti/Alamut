import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { rpc } from "@/lib/api";
import { runPingLive } from "@/lib/tools";
import { cn, formatMs } from "@/lib/utils";

type Mode = "icmp" | "http";

type IcmpSample = {
  seq: number;
  time_ms: number;
  ttl: number | null;
};

type HttpResult = {
  dns_ms: number | null;
  connect_ms: number | null;
  tls_ms: number | null;
  ttfb_ms: number | null;
  total_ms: number | null;
  status_code: number | null;
  error: string | null;
};

function parsePingLine(line: string): { time_ms: number; ttl: number | null } | null {
  const text = line.trim();
  const less = /time\s*<\s*1\s*ms/i.test(text);
  const match = /time\s*[=]\s*([\d.]+)\s*ms/i.exec(text);
  if (!less && !match) return null;
  const time_ms = less ? 1 : Number(match?.[1]);
  if (!Number.isFinite(time_ms)) return null;
  const ttlMatch = /ttl\s*[=\s]\s*(\d+)/i.exec(text);
  const ttl = ttlMatch ? Number(ttlMatch[1]) : null;
  return { time_ms, ttl };
}

function Sparkline({ values }: { values: number[] }) {
  if (values.length === 0) {
    return <span className="text-xs text-[var(--color-muted-foreground)]">—</span>;
  }
  const width = 132;
  const height = 28;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const points = values
    .map((v, i) => {
      const x = values.length > 1 ? (i / (values.length - 1)) * width : width / 2;
      const y = height - 2 - ((v - min) / span) * (height - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="text-[var(--color-primary)]"
      role="img"
      aria-label="RTT sparkline"
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

function statusBadgeClass(code: number | null): string {
  if (code == null) return "bg-[var(--color-muted)] text-[var(--color-muted-foreground)]";
  if (code >= 200 && code < 300) return "bg-emerald-500/15 text-emerald-400";
  if (code >= 300 && code < 400) return "bg-sky-500/15 text-sky-400";
  if (code >= 400 && code < 500) return "bg-amber-500/15 text-amber-400";
  return "bg-rose-500/15 text-rose-400";
}

export function LatencyToolPage() {
  const [mode, setMode] = useState<Mode>("icmp");

  const [target, setTarget] = useState("1.1.1.1");
  const [packetSize, setPacketSize] = useState(32);
  const [count, setCount] = useState(4);
  const [samples, setSamples] = useState<IcmpSample[]>([]);
  const [unparsed, setUnparsed] = useState(0);
  const [pingBusy, setPingBusy] = useState(false);
  const [pingError, setPingError] = useState<string | null>(null);
  const [showAllPing, setShowAllPing] = useState(false);

  const [url, setUrl] = useState("https://www.google.com/generate_204");
  const [httpResult, setHttpResult] = useState<HttpResult | null>(null);
  const [httpError, setHttpError] = useState<string | null>(null);
  const [httpBusy, setHttpBusy] = useState(false);

  const runPing = async () => {
    setPingBusy(true);
    setPingError(null);
    setSamples([]);
    setUnparsed(0);
    setShowAllPing(false);
    try {
      await runPingLive({
        target,
        count: Math.max(1, count),
        packetSize: Math.max(0, packetSize),
        onLine: (p) => {
          if (p.phase !== "line" || p.line == null) return;
          const parsed = parsePingLine(p.line);
          if (!parsed) {
            setUnparsed((n) => n + 1);
            return;
          }
          setSamples((prev) => [
            ...prev,
            { seq: prev.length + 1, time_ms: parsed.time_ms, ttl: parsed.ttl },
          ]);
        },
      });
    } catch {
      setPingError("The ping could not be completed. Check the address and try again.");
    } finally {
      setPingBusy(false);
    }
  };

  const runHttp = async () => {
    setHttpBusy(true);
    setHttpError(null);
    setHttpResult(null);
    try {
      const r = await rpc<{ type: "HttpLatencyResult"; data: HttpResult }>({
        method: "RunHttpLatency",
        params: { url, nic_id: null },
      });
      setHttpResult(r.data);
    } catch {
      setHttpError("The request did not complete. Check the URL and try again.");
    } finally {
      setHttpBusy(false);
    }
  };

  const sent = Math.max(count, samples.length);
  const received = samples.length;
  const lossPct = sent > 0 ? Math.max(0, ((sent - received) / sent) * 100) : 0;
  const rtts = samples.map((s) => s.time_ms);
  const min = rtts.length ? Math.min(...rtts) : null;
  const max = rtts.length ? Math.max(...rtts) : null;
  const avg = rtts.length ? rtts.reduce((a, b) => a + b, 0) / rtts.length : null;
  const visibleSamples = showAllPing ? samples : samples.slice(0, 10);
  const canShowMore = samples.length > 10;

  const phases = [
    { label: "DNS", value: httpResult?.dns_ms ?? null },
    { label: "Connect", value: httpResult?.connect_ms ?? null },
    { label: "TLS", value: httpResult?.tls_ms ?? null },
    { label: "TTFB", value: httpResult?.ttfb_ms ?? null },
    { label: "Total", value: httpResult?.total_ms ?? null },
  ];
  const maxPhase = Math.max(1, ...phases.map((p) => p.value ?? 0));

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0 gap-1">
        <Button
          size="sm"
          variant={mode === "icmp" ? "default" : "outline"}
          onClick={() => setMode("icmp")}
        >
          ICMP
        </Button>
        <Button
          size="sm"
          variant={mode === "http" ? "default" : "outline"}
          onClick={() => setMode("http")}
        >
          HTTP
        </Button>
      </div>

      {mode === "icmp" && (
        <>
          <Card className="shrink-0">
            <CardHeader>
              <CardTitle>Ping</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-end gap-3">
                <label className="min-w-[12rem] flex-1 text-sm">
                  <span className="text-[var(--color-muted-foreground)]">Address</span>
                  <Input
                    className="mt-1"
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    placeholder="1.1.1.1 or host.example"
                  />
                </label>
                <label className="w-[8.5rem] shrink-0 text-sm">
                  <span className="text-[var(--color-muted-foreground)]">Packet size (bytes)</span>
                  <Input
                    className="mt-1"
                    type="number"
                    min={0}
                    max={65500}
                    value={packetSize}
                    onChange={(e) => setPacketSize(Number(e.target.value) || 0)}
                  />
                </label>
                <label className="w-[8.5rem] shrink-0 text-sm">
                  <span className="text-[var(--color-muted-foreground)]">Number of packets</span>
                  <Input
                    className="mt-1"
                    type="number"
                    min={1}
                    max={100}
                    value={count}
                    onChange={(e) => setCount(Number(e.target.value) || 1)}
                  />
                </label>
                <Button className="shrink-0" disabled={pingBusy} onClick={() => void runPing()}>
                  {pingBusy ? "Pinging…" : "Ping"}
                </Button>
              </div>
            </CardContent>
          </Card>

          {pingError && (
            <div className="shrink-0 rounded-md border border-[var(--color-destructive)]/40 bg-[var(--color-destructive)]/10 px-3 py-2 text-sm">
              {pingError}
            </div>
          )}

          <div className="grid shrink-0 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {[
              { label: "Sent", value: String(sent) },
              { label: "Received", value: String(received) },
              { label: "Loss", value: `${lossPct.toFixed(0)}%` },
              { label: "Min", value: formatMs(min) },
              { label: "Avg", value: formatMs(avg) },
              { label: "Max", value: formatMs(max) },
            ].map((tile) => (
              <div
                key={tile.label}
                className="rounded-lg border border-[var(--color-border)]/60 bg-[var(--color-muted)]/40 px-3 py-2"
              >
                <div className="text-[11px] uppercase tracking-wide text-[var(--color-muted-foreground)]">
                  {tile.label}
                </div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums">{tile.value}</div>
              </div>
            ))}
          </div>

          <Card className="flex min-h-0 flex-1 flex-col">
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle>Replies</CardTitle>
              <Sparkline values={rtts} />
            </CardHeader>
            <CardContent className="min-h-0 flex-1 overflow-auto">
              {samples.length === 0 ? (
                <p className="py-4 text-sm text-[var(--color-muted-foreground)]">
                  {pingBusy
                    ? "Waiting for replies…"
                    : "Run a ping to see sequence, time, and TTL for each reply."}
                </p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-[var(--color-muted-foreground)]">
                      <th className="py-1.5 pr-2 font-medium">#</th>
                      <th className="py-1.5 pr-2 font-medium">Time</th>
                      <th className="py-1.5 font-medium">TTL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSamples.map((s) => (
                      <tr key={s.seq} className="border-t border-[var(--color-border)]">
                        <td className="py-1.5 pr-2 font-mono text-xs">{s.seq}</td>
                        <td className="py-1.5 pr-2 font-mono text-xs">{formatMs(s.time_ms)}</td>
                        <td className="py-1.5 font-mono text-xs">{s.ttl ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {canShowMore ? (
                <div className="flex justify-center pt-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShowAllPing((s) => !s)}
                  >
                    {showAllPing ? "Show less" : `Show all ${samples.length}`}
                  </Button>
                </div>
              ) : null}
              {unparsed > 0 ? (
                <p className="pt-2 text-xs text-[var(--color-muted-foreground)]">
                  {unparsed} {unparsed === 1 ? "line was" : "lines were"} not a reply and
                  {" "}were ignored.
                </p>
              ) : null}
            </CardContent>
          </Card>
        </>
      )}

      {mode === "http" && (
        <>
          <Card className="shrink-0">
            <CardHeader>
              <CardTitle>HTTP latency</CardTitle>
            </CardHeader>
            <CardContent className="flex gap-2">
              <Input value={url} onChange={(e) => setUrl(e.target.value)} />
              <Button disabled={httpBusy} onClick={() => void runHttp()}>
                {httpBusy ? "Probing…" : "Probe"}
              </Button>
            </CardContent>
          </Card>

          {httpError && (
            <div className="shrink-0 rounded-md border border-[var(--color-destructive)]/40 bg-[var(--color-destructive)]/10 px-3 py-2 text-sm">
              {httpError}
            </div>
          )}

          <Card className="min-h-0 flex-1">
            <CardHeader className="flex-row items-center justify-between space-y-0">
              <CardTitle>Timings</CardTitle>
              {httpResult?.status_code != null ? (
                <span
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                    statusBadgeClass(httpResult.status_code),
                  )}
                >
                  HTTP {httpResult.status_code}
                </span>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-3">
              {httpResult?.error ? (
                <p className="text-sm text-[var(--color-destructive)]">
                  The request did not complete. Check the URL and try again.
                </p>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
                {phases.map((phase) => {
                  const pct = phase.value != null ? Math.max(2, (phase.value / maxPhase) * 100) : 0;
                  return (
                    <div
                      key={phase.label}
                      className="rounded-lg border border-[var(--color-border)]/60 bg-[var(--color-muted)]/40 px-3 py-2"
                    >
                      <div className="text-[11px] uppercase tracking-wide text-[var(--color-muted-foreground)]">
                        {phase.label}
                      </div>
                      <div className="mt-0.5 text-sm font-semibold tabular-nums">
                        {formatMs(phase.value)}
                      </div>
                      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[var(--color-muted)]">
                        <div
                          className="h-full rounded-full bg-[var(--color-primary)]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              {!httpResult && !httpBusy ? (
                <p className="text-sm text-[var(--color-muted-foreground)]">
                  Run a probe to see DNS, connection, TLS, TTFB, and total timings.
                </p>
              ) : null}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
