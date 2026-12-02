"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Radar, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { NicheDrawer } from "@/components/niche-drawer";
import { GrowthDesk } from "@/components/growth-desk";
import { SiteNav } from "@/components/site-nav";
import { formatRatio, titleCase } from "@/lib/utils";

type NicheRow = {
  id: string;
  keyword: string;
  category: string;
  velocity: number;
  saturation24h: number;
  maxOutlierRatio: number;
  cpmTier: string;
  cpmMultiplier: number;
  opportunityScore: number;
  alertSent: boolean;
  createdAt: string;
  videoCount: number;
  runTrigger: string;
  smallChannelWins: number;
  supplyMode?: string;
};

type LogLine = { id: string; level: string; message: string; createdAt: string };
type Run = {
  id: string;
  status: string;
  trigger: string;
  startedAt: string | null;
  finishedAt: string | null;
  trendCount: number;
  nicheCount: number;
  videoCount: number;
  alertCount: number;
  error: string | null;
  createdAt: string;
};

const EMPTY_FILTERS = {
  q: "",
  cpmTier: "all",
  category: "all",
  minScore: "0",
  from: "",
  to: "",
  sort: "score",
};

export function Dashboard() {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [niches, setNiches] = useState<NicheRow[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [listError, setListError] = useState<string | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [run, setRun] = useState<Run | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (filters.q) params.set("q", filters.q);
    if (filters.cpmTier !== "all") params.set("cpmTier", filters.cpmTier);
    if (filters.category !== "all") params.set("category", filters.category);
    if (filters.minScore && filters.minScore !== "0") params.set("minScore", filters.minScore);
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    params.set("sort", filters.sort);
    return params.toString();
  }, [filters]);

  const loadNiches = useCallback(async () => {
    setListLoading(true);
    try {
      const response = await fetch(`/api/niches?${query}`, { cache: "no-store" });
      const body = (await response.json()) as { niches?: NicheRow[]; total?: number; categories?: string[]; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not load niches.");
      setNiches(body.niches ?? []);
      setTotal(body.total ?? 0);
      setCategories(body.categories ?? []);
      setListError(null);
    } catch (error) {
      setListError(error instanceof Error ? error.message : "Could not load niches.");
    } finally {
      setListLoading(false);
    }
  }, [query]);

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/pipeline/status", { cache: "no-store" });
      const body = (await response.json()) as { run?: Run | null; logs?: LogLine[]; error?: string; active?: boolean };
      if (!response.ok) throw new Error(body.error || "Could not read pipeline status.");
      setRun(body.run ?? null);
      setLogs(body.logs ?? []);
      setStatusError(null);
      return Boolean(body.active);
    } catch (error) {
      setStatusError(error instanceof Error ? error.message : "Could not read pipeline status.");
      return false;
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadNiches();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadNiches]);

  useEffect(() => {
    let timer = 0;
    let stopped = false;
    const tick = async () => {
      const active = await loadStatus();
      if (stopped) return;
      timer = window.setTimeout(tick, active ? 1200 : 5000);
    };
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [loadStatus]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [logs]);

  const previousStatus = useRef<string | null>(null);
  useEffect(() => {
    const status = run?.status ?? null;
    if (previousStatus.current && previousStatus.current !== status && (status === "completed" || status === "blocked" || status === "failed")) {
      void loadNiches();
    }
    previousStatus.current = status;
  }, [run?.status, loadNiches]);

  async function runNow() {
    setStarting(true);
    setStatusError(null);
    try {
      const response = await fetch("/api/pipeline/run", { method: "POST" });
      const body = (await response.json()) as { error?: string; reason?: string; started?: boolean };
      if (!response.ok && response.status !== 409) throw new Error(body.error || body.reason || "Could not start the pipeline.");
      if (response.status === 409) setStatusError(body.reason || "A pipeline run is already in progress.");
      await loadStatus();
    } catch (error) {
      setStatusError(error instanceof Error ? error.message : "Could not start the pipeline.");
    } finally {
      setStarting(false);
    }
  }

  const active = run?.status === "queued" || run?.status === "running";
  const top = niches[0];
  const hot = niches.filter((niche) => niche.opportunityScore >= 80).length;
  const sample = niches.some((niche) => niche.runTrigger === "seed");

  return (
    <main className="relative mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-6">
      <SiteNav />
      <header className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-lime">
            <Radar className="h-5 w-5" />
            <p className="text-xs font-semibold uppercase tracking-[0.22em]">Rumble Radar</p>
          </div>
          <h1 className="max-w-2xl text-3xl font-semibold tracking-tight md:text-4xl">
            High-CPM topics, before the shelf fills up.
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Trends from Google and the news desks, checked against the videos already sitting on Rumble. The score is math. The model only classifies and writes titles.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/start" className="rounded-full border border-line px-4 py-2 text-sm text-ink">Start here</Link>
          <Link href="/setup" className="rounded-full border border-line px-4 py-2 text-sm text-ink">Setup</Link>
          <button
            type="button"
            className="rounded-full border border-line px-4 py-2 text-sm text-ink"
            onClick={() => {
              void fetch("/api/logout", { method: "POST" }).then(() => {
                window.location.href = "/login";
              });
            }}
          >
            Sign out
          </button>
          <Button type="button" onClick={() => void runNow()} disabled={starting || active}>
          <RefreshCw className={active || starting ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
          {active ? "Pipeline running" : "Run pipeline now"}
          </Button>
        </div>
      </header>

      {run?.status === "blocked" ? (
        <div className="rounded-2xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">
          <p className="font-semibold">Rumble blocked this scan.</p>
          <p className="mt-1">
            Scores marked trend-only used the news velocity only. On a home connection, set RUMBLE_HEADLESS=false, run npm run rumble:login once, and try again.
            If you are on a datacenter or VPN, put a residential proxy in SCRAPER_PROXY or a comma-separated SCRAPER_PROXIES list. The scan stops after one retry so it does not keep hitting the check page.
          </p>
        </div>
      ) : null}

      {sample ? (
        <p className="rounded-2xl border border-amber/30 bg-amber/10 px-4 py-3 text-sm text-amber">
          Some rows are a local sample so the desk is readable before Rumble answers. Sample supply is badged. A live run replaces those numbers with a fresh scan.
        </p>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Top score" value={top ? String(Math.round(top.opportunityScore)) : "—"} detail={top ? titleCase(top.keyword) : "No niches yet"} />
        <Stat label="On the board" value={String(total)} detail={listLoading ? "Refreshing" : "Matching the filters"} />
        <Stat label="Alert line" value={String(hot)} detail="Scores of 80 or higher in view" />
        <Stat label="Last scan" value={run ? labelStatus(run.status) : "Idle"} detail={run ? `${run.trendCount} trends · ${run.videoCount} videos` : "Waiting for the first run"} />
      </section>

      <section className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <aside className="flex h-[420px] flex-col rounded-2xl border border-line bg-panel/90 lg:sticky lg:top-4 lg:h-[calc(100vh-2rem)]">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <div>
              <p className="text-sm font-semibold">Live log</p>
              <p className="text-xs text-muted">{run ? `${labelStatus(run.status)} · ${run.trigger}` : "No runs yet"}</p>
            </div>
            {run?.alertCount ? <Badge className="text-lime">{run.alertCount} alerts</Badge> : null}
          </div>
          <div ref={logRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3 font-mono text-xs leading-5">
            {statusError ? <p className="text-rose">{statusError}</p> : null}
            {logs.length === 0 ? <p className="text-muted">Logs appear here as soon as a run starts.</p> : null}
            {logs.map((line) => (
              <p key={line.id} className={line.level === "error" ? "text-rose" : line.level === "warn" ? "text-amber" : "text-ink/90"}>
                <span className="text-muted">{line.createdAt.slice(11, 19)} </span>
                {line.message}
              </p>
            ))}
          </div>
          {run?.error ? <p className="border-t border-line px-4 py-3 text-xs text-amber">{run.error}</p> : null}
        </aside>

        <div className="space-y-3">
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-6">
            <Input
              className="xl:col-span-2"
              placeholder="Filter keywords"
              value={filters.q}
              onChange={(event) => setFilters((current) => ({ ...current, q: event.target.value }))}
              aria-label="Filter keywords"
            />
            <Select
              value={filters.cpmTier}
              onChange={(event) => setFilters((current) => ({ ...current, cpmTier: event.target.value }))}
              aria-label="CPM tier"
            >
              <option value="all">All CPM tiers</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </Select>
            <Select
              value={filters.category}
              onChange={(event) => setFilters((current) => ({ ...current, category: event.target.value }))}
              aria-label="Category"
            >
              <option value="all">All categories</option>
              {categories.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </Select>
            <Input
              type="number"
              min={0}
              max={100}
              value={filters.minScore}
              onChange={(event) => setFilters((current) => ({ ...current, minScore: event.target.value }))}
              aria-label="Minimum score"
            />
            <Select
              value={filters.sort}
              onChange={(event) => setFilters((current) => ({ ...current, sort: event.target.value }))}
              aria-label="Sort"
            >
              <option value="score">Sort by score</option>
              <option value="velocity">Sort by velocity</option>
              <option value="saturation">Sort by saturation</option>
              <option value="outlier">Sort by outlier</option>
              <option value="newest">Sort by newest</option>
            </Select>
            <Input type="date" value={filters.from} onChange={(event) => setFilters((current) => ({ ...current, from: event.target.value }))} aria-label="From date" />
            <Input type="date" value={filters.to} onChange={(event) => setFilters((current) => ({ ...current, to: event.target.value }))} aria-label="To date" />
          </div>

          {listError ? (
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose/40 bg-rose/10 px-4 py-3 text-sm text-rose">
              <span>{listError}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => void loadNiches()}>
                Retry
              </Button>
            </div>
          ) : null}

          {listLoading && niches.length === 0 ? (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="h-16 animate-pulse rounded-2xl border border-line bg-panel/70" />
              ))}
            </div>
          ) : null}

          {!listLoading && niches.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center">
              <p className="text-lg font-semibold">No niches on this filter.</p>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted">
                Run the pipeline to score today&apos;s trends against Rumble supply, or widen the filters.
              </p>
            </div>
          ) : null}

          <div className="hidden overflow-hidden rounded-2xl border border-line md:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-panel text-xs uppercase tracking-[0.14em] text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Score</th>
                  <th className="px-4 py-3 font-medium">Keyword</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">CPM</th>
                  <th className="px-4 py-3 font-medium">Velocity</th>
                  <th className="px-4 py-3 font-medium">24h</th>
                  <th className="px-4 py-3 font-medium">Outlier</th>
                </tr>
              </thead>
              <tbody>
                {niches.map((niche) => (
                  <tr
                    key={niche.id}
                    className="cursor-pointer border-t border-line hover:bg-panel-2"
                    onClick={() => setSelectedId(niche.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") setSelectedId(niche.id);
                    }}
                    tabIndex={0}
                    role="button"
                  >
                    <td className="px-4 py-3 font-mono text-lg text-lime">{Math.round(niche.opportunityScore)}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium">{titleCase(niche.keyword)}</div>
                      <div className="text-xs text-muted">
                        {niche.videoCount} videos
                        {niche.runTrigger === "seed" ? " · sample" : ""}
                        {niche.supplyMode && niche.supplyMode !== "live" ? ` · ${niche.supplyMode}` : ""}
                        {niche.alertSent ? " · alerted" : ""}
                      </div>
                    </td>
                    <td className="px-4 py-3">{niche.category}</td>
                    <td className="px-4 py-3">
                      {niche.cpmTier} {niche.cpmMultiplier.toFixed(1)}x
                    </td>
                    <td className="px-4 py-3 font-mono">{Math.round(niche.velocity)}</td>
                    <td className="px-4 py-3 font-mono">{niche.saturation24h}</td>
                    <td className="px-4 py-3 font-mono">{formatRatio(niche.maxOutlierRatio)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid gap-2 md:hidden">
            {niches.map((niche) => (
              <button
                key={niche.id}
                type="button"
                onClick={() => setSelectedId(niche.id)}
                className="rounded-2xl border border-line bg-panel/80 p-4 text-left"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{titleCase(niche.keyword)}</p>
                    <p className="text-xs text-muted">
                      {niche.category} · {niche.cpmTier} {niche.cpmMultiplier.toFixed(1)}x
                    </p>
                  </div>
                  <p className="font-mono text-2xl text-lime">{Math.round(niche.opportunityScore)}</p>
                </div>
                <p className="mt-2 text-xs text-muted">
                  Velocity {Math.round(niche.velocity)} · {niche.saturation24h} in 24h · {formatRatio(niche.maxOutlierRatio)} outlier
                </p>
              </button>
            ))}
          </div>
        </div>
      </section>

      <GrowthDesk />
      <NicheDrawer nicheId={selectedId} onOpenChange={(open) => { if (!open) setSelectedId(null); }} />
    </main>
  );
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-line bg-panel/85 px-4 py-3">
      <p className="text-xs uppercase tracking-[0.16em] text-muted">{label}</p>
      <p className="mt-1 font-mono text-2xl text-ink">{value}</p>
      <p className="truncate text-xs text-muted">{detail}</p>
    </div>
  );
}

function labelStatus(status: string): string {
  if (status === "queued") return "Queued";
  if (status === "running") return "Running";
  if (status === "completed") return "Completed";
  if (status === "blocked") return "Blocked";
  if (status === "failed") return "Failed";
  return status;
}
