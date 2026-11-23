"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, Info, RefreshCw } from "lucide-react";
import { SiteNav } from "@/components/site-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SlotCell, TimingScope } from "@/lib/timing/analyze";
import type { TimingResponse } from "@/lib/timing/service";
import { DAY_SHORT, formatClock, projectToZone } from "@/lib/timing/zones";

const SCOPES: Array<{ id: TimingScope; label: string }> = [
  { id: "all", label: "All data" },
  { id: "competitors", label: "Competitors" },
  { id: "keywords", label: "Keyword scans" },
  { id: "mine", label: "My channel only" },
];

// Monday-first rows read more naturally for an upload schedule.
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export function confidenceClass(confidence: string): string {
  if (confidence === "high") return "border-lime/50 text-lime";
  if (confidence === "medium") return "border-amber/50 text-amber";
  if (confidence === "low") return "border-line text-muted";
  return "border-rose/40 text-rose";
}

function cellStyle(cell: SlotCell | undefined, minSample: number): React.CSSProperties {
  if (!cell || cell.n === 0 || cell.score === null) return { background: "rgba(147,163,148,0.06)" };
  const faded = cell.n < minSample ? 0.45 : 1;
  const delta = Math.max(-1, Math.min(1, (cell.score - 1) / 0.6));
  if (delta >= 0) return { background: `rgba(198,242,90,${(0.12 + 0.75 * delta) * faded})` };
  return { background: `rgba(251,113,133,${(0.12 + 0.55 * -delta) * faded})` };
}

export function UploadTiming() {
  const [scope, setScope] = useState<TimingScope>("all");
  const [niche, setNiche] = useState("");
  const [appliedNiche, setAppliedNiche] = useState("");
  const [channels, setChannels] = useState<string[]>([]);
  const [minSample, setMinSample] = useState(3);
  const [zone, setZone] = useState<string | null>(null);
  const [data, setData] = useState<TimingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ scope, minSample: String(minSample) });
    if (appliedNiche.trim()) params.set("niche", appliedNiche.trim());
    if (channels.length && scope !== "mine") params.set("channels", channels.join(","));
    try {
      const res = await fetch(`/api/timing?${params.toString()}`, { cache: "no-store" });
      const body = (await res.json()) as TimingResponse & { error?: string };
      if (!res.ok) throw new Error(body.error || "Could not load upload timing.");
      setData(body);
      setZone((current) => current ?? body.zones[0]?.zone ?? "Asia/Kolkata");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load upload timing.");
    } finally {
      setLoading(false);
    }
  }, [scope, appliedNiche, channels, minSample]);

  // Niche is applied on submit, so typing does not refetch on every key.
  useEffect(() => {
    void load();
  }, [load]);

  const activeZone = zone ?? data?.zones[0]?.zone ?? "Asia/Kolkata";
  const grid = useMemo(() => {
    if (!data) return null;
    return projectToZone(data.cells.map((c) => ({ slot: c.slot, value: c })), activeZone, new Date(data.generatedAt));
  }, [data, activeZone]);
  const zoneAbbrev = data?.zones.find((z) => z.zone === activeZone)?.abbrev ?? activeZone;
  const topSet = new Set(data?.topSlots.map((s) => s.slot) ?? []);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-6">
      <SiteNav />

      <header className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-lime">
            <CalendarClock className="h-5 w-5" />
            <p className="text-xs font-semibold uppercase tracking-[0.22em]">Best Upload Time</p>
          </div>
          <h1 className="max-w-2xl text-3xl font-semibold tracking-tight md:text-4xl">When to publish for more views.</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Estimated from the competitor, keyword-scan, and my-channel videos this tool has already stored. Times are shown in your zone and in US Eastern, where most of Rumble&apos;s audience is.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={loading ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
          Refresh
        </Button>
      </header>

      <section className="flex flex-col gap-3 rounded-2xl border border-line bg-panel/90 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">Data</span>
          {SCOPES.map((s) => (
            <Button key={s.id} type="button" size="sm" variant={scope === s.id ? "default" : "outline"} onClick={() => setScope(s.id)}>
              {s.label}
            </Button>
          ))}
        </div>
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-center"
          onSubmit={(e) => {
            e.preventDefault();
            if (niche.trim() === appliedNiche.trim()) void load();
            else setAppliedNiche(niche.trim());
          }}
        >
          <input
            list="timing-niches"
            value={niche}
            onChange={(e) => setNiche(e.target.value)}
            placeholder="Filter by niche or keyword (optional)"
            className="h-9 w-full rounded-full border border-line bg-bg/60 px-4 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-lime/60 sm:max-w-sm"
          />
          <datalist id="timing-niches">
            {data?.options.niches.map((n) => <option key={n} value={n} />)}
          </datalist>
          <Button type="submit" size="sm">Apply</Button>
          {niche ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => { setNiche(""); setAppliedNiche(""); }}>
              Clear
            </Button>
          ) : null}
          <label className="flex items-center gap-2 text-xs text-muted sm:ml-auto">
            Min videos per slot
            <select
              value={minSample}
              onChange={(e) => setMinSample(Number(e.target.value))}
              className="h-8 rounded-full border border-line bg-bg/60 px-3 text-xs text-ink"
            >
              {[2, 3, 5, 8].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </form>
        {scope !== "mine" && scope !== "keywords" && data && data.options.competitors.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted">Competitor set:</span>
            <Button type="button" size="sm" variant={channels.length === 0 ? "default" : "outline"} onClick={() => setChannels([])}>
              All
            </Button>
            {data.options.competitors.map((c) => {
              const on = channels.includes(c.key);
              return (
                <Button
                  key={c.key}
                  type="button"
                  size="sm"
                  variant={on ? "default" : "outline"}
                  onClick={() => setChannels((cur) => (on ? cur.filter((k) => k !== c.key) : [...cur, c.key]))}
                >
                  {c.name}
                </Button>
              );
            })}
          </div>
        ) : null}
      </section>

      {error ? <p className="rounded-xl border border-rose/40 bg-rose/10 px-3 py-2 text-sm text-rose">{error}</p> : null}

      {data && !data.enough ? (
        <section className="rounded-2xl border border-amber/40 bg-amber/5 p-4">
          <p className="font-medium text-amber">{data.emptyMessage}</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
            {data.guidance.map((g) => <li key={g}>{g}</li>)}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline"><Link href="/competitors">Track competitors</Link></Button>
            <Button asChild size="sm" variant="outline"><Link href="/keywords">Run a keyword scan</Link></Button>
            <Button asChild size="sm" variant="outline"><Link href="/my-channel">Sync my channel</Link></Button>
          </div>
        </section>
      ) : null}

      {data && data.topSlots.length > 0 ? (
        <section>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-lime">Top recommended slots</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {data.topSlots.map((slot, i) => (
              <div key={slot.slot} className={cn("rounded-2xl border bg-panel/85 p-4", i === 0 ? "border-lime/50" : "border-line")}>
                <p className="text-[11px] uppercase tracking-[0.15em] text-muted">#{i + 1}</p>
                <p className={cn("mt-1 font-semibold leading-snug", i === 0 ? "text-lime" : "text-ink")}>{slot.label}</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <Badge className={confidenceClass(slot.confidence)}>{slot.confidence} confidence</Badge>
                  <Badge>{slot.n} videos · {slot.channels} ch</Badge>
                </div>
                <p className="mt-2 text-xs text-muted">
                  {slot.liftPct !== null ? `${slot.liftPct >= 0 ? "+" : ""}${slot.liftPct}% vs a channel's typical video` : ""}
                </p>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {data && grid ? (
        <section className="rounded-2xl border border-line bg-panel/90 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">Heatmap · publish day × hour ({zoneAbbrev})</p>
            <div className="flex flex-wrap gap-1.5">
              {data.zones.map((z) => (
                <Button key={z.zone} type="button" size="sm" variant={activeZone === z.zone ? "default" : "outline"} onClick={() => setZone(z.zone)}>
                  {z.abbrev}
                </Button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto">
            <div className="grid min-w-[760px] gap-[3px] text-[10px]" style={{ gridTemplateColumns: "40px repeat(24, minmax(0, 1fr))" }}>
              <div />
              {Array.from({ length: 24 }, (_, h) => (
                <div key={`h${h}`} className="truncate text-center text-muted">{h % 3 === 0 ? formatClock(h, 0).replace(":00", "") : ""}</div>
              ))}
              {DAY_ORDER.map((d) => [
                <div key={`d${d}`} className="flex items-center justify-end pr-1 text-xs text-muted">{DAY_SHORT[d]}</div>,
                ...grid[d].map((entry, h) => {
                  const cell = entry?.value;
                  const title = entry && cell
                    ? `${entry.local.label} ${zoneAbbrev} · ${cell.n} videos${cell.score !== null ? ` · score ${cell.score.toFixed(2)}` : ""} · ${cell.confidence}`
                    : `${DAY_SHORT[d]} ${formatClock(h, 0)} · no data`;
                  return (
                    <div
                      key={`${d}-${h}`}
                      title={title}
                      style={cellStyle(cell, data.minSample)}
                      className={cn(
                        "flex h-7 items-center justify-center rounded-md font-mono text-ink/80",
                        entry && topSet.has(entry.slot) ? "ring-2 ring-lime" : "",
                      )}
                    >
                      {cell && cell.n > 0 ? cell.n : ""}
                    </div>
                  );
                }),
              ])}
            </div>
          </div>
          <p className="mt-2 text-xs text-muted">
            Green = videos published then did better than their channel&apos;s norm, red = worse. Numbers are videos per slot; faded cells have fewer than {data.minSample}. Outlined cells are the recommendations.
            {zoneAbbrev === "IST" ? " IST is UTC+5:30, so each IST hour column starts at :30." : ""}
          </p>
        </section>
      ) : null}

      {data ? (
        <section className="grid gap-3 md:grid-cols-2">
          <div className="rounded-2xl border border-line bg-panel/85 p-4 text-sm">
            <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-lime"><Info className="h-4 w-4" />How this is calculated</p>
            <p className="leading-6 text-muted">{data.method}</p>
            <p className="mt-2 leading-6 text-muted">{data.disclaimer}</p>
          </div>
          <div className="rounded-2xl border border-line bg-panel/85 p-4 text-sm">
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-lime">Data used</p>
            <ul className="space-y-1 text-muted">
              <li>{data.totals.analyzed} of {data.totals.videos} videos scored, from {data.totals.channels} channels.</li>
              <li>Competitor videos: {data.totals.bySource.competitor} · keyword-scan videos: {data.totals.bySource.keyword} · my uploads: {data.totals.myUploads}{data.myWeightApplied ? " (weighted 2x)" : ""}.</li>
              <li>Scored by first-48h speed: {data.totals.earlyVelocity} · by age-adjusted views: {data.totals.outlierAge}.</li>
              <li>Skipped: {data.totals.skippedImprecise} without an exact publish hour, {data.totals.skippedTooYoung} too new.</li>
              <li>View snapshots stored: {data.counts.snapshots}.</li>
            </ul>
            {data.enough && data.guidance.length > 0 ? (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
                {data.guidance.map((g) => <li key={g}>{g}</li>)}
              </ul>
            ) : null}
          </div>
        </section>
      ) : null}
    </main>
  );
}
