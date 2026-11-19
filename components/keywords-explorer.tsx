"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Bookmark,
  BookmarkCheck,
  Compass,
  ExternalLink,
  Flame,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { SiteNav } from "@/components/site-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCompact, formatRatio, titleCase } from "@/lib/utils";

type RelatedKeyword = {
  keyword: string;
  count: number;
  avgViews: number;
  score: number;
};

type VideoSummary = {
  title: string;
  url: string;
  thumbnail: string | null;
  durationText: string | null;
  views: number;
  viewsText: string | null;
  uploadText: string | null;
  uploadedAt: string | null;
  ageHours: number | null;
  channelName: string | null;
  channelUrl: string | null;
  subscribers: number | null;
  outlierRatio: number | null;
  isLast24h: boolean;
  position: number;
};

type SnapshotDetail = {
  id: string;
  keyword: string;
  category: string;
  cpmTier: string;
  cpmMultiplier: number;
  resultCount: number;
  competitionScore: number;
  competitionLevel: string;
  velocity: number;
  saturation24h: number;
  avgViews: number;
  medianViews: number;
  avgOutlierRatio: number;
  maxOutlierRatio: number;
  smallChannelWins: number;
  opportunityScore: number;
  relatedKeywords: RelatedKeyword[];
  topVideos: VideoSummary[];
  recentVideos: VideoSummary[];
  supplyMode: string;
  createdAt: string;
};

type HistoryPoint = {
  id: string;
  createdAt: string;
  opportunityScore: number;
  avgViews: number;
  saturation24h: number;
  velocity: number;
  competitionScore: number;
};

type WatchItem = {
  id: string;
  keyword: string;
  category: string;
  cpmTier: string;
  opportunityScore: number;
  velocity: number;
  saturation24h: number;
  avgViews: number;
  maxOutlierRatio: number;
  competitionLevel: string;
  updatedAt: string;
};

type TrendingItem = {
  id: string;
  keyword: string;
  source: string;
  category: string;
  cpmTier: string;
  cpmMultiplier: number;
  velocity: number;
  traffic: number;
  mentions: number;
  saturation24h: number | null;
  avgViews: number | null;
  maxOutlierRatio: number | null;
  resultCount: number | null;
  competitionLevel: string;
  opportunityScore: number;
  supplyKnown: boolean;
  fetchedAt: string;
};

export function KeywordsExplorer() {
  const [queryInput, setQueryInput] = useState("");
  const [activeTab, setActiveTab] = useState<"explorer" | "trending">("explorer");
  const [videoTab, setVideoTab] = useState<"top" | "recent">("top");
  const [current, setCurrent] = useState<SnapshotDetail | null>(null);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [watchlist, setWatchlist] = useState<WatchItem[]>([]);
  const [trending, setTrending] = useState<TrendingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);

  const loadData = useCallback(async (keyword?: string) => {
    setLoading(true);
    try {
      const qs = keyword ? `?q=${encodeURIComponent(keyword)}` : "";
      const response = await fetch(`/api/keywords${qs}`, { cache: "no-store" });
      const body = (await response.json()) as {
        selectedKeyword?: string;
        current?: SnapshotDetail | null;
        history?: HistoryPoint[];
        watchlist?: WatchItem[];
        trending?: TrendingItem[];
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || "Could not load Keyword Explorer.");
      setCurrent(body.current ?? null);
      setHistory(body.history ?? []);
      setWatchlist(body.watchlist ?? []);
      setTrending(body.trending ?? []);
      if (body.selectedKeyword && !keyword) {
        setQueryInput(body.selectedKeyword);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Keyword Explorer.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function scanKeyword(targetKeyword?: string) {
    const kw = (targetKeyword ?? queryInput).trim();
    if (!kw) return;
    setQueryInput(kw);
    setScanning(true);
    setError(null);
    setNotice(null);
    setBlocked(null);
    try {
      const response = await fetch("/api/keywords", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "scan", keyword: kw }),
      });
      const body = (await response.json()) as {
        current?: SnapshotDetail | null;
        history?: HistoryPoint[];
        blocked?: string | null;
        workerWarning?: string | null;
        error?: string;
      };
      if (!response.ok) throw new Error(body.error || "Keyword scan failed.");
      setCurrent(body.current ?? null);
      setHistory(body.history ?? []);
      setBlocked(body.blocked ?? null);
      setNotice(body.workerWarning ?? null);
      setActiveTab("explorer");
      await loadData(kw);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Keyword scan failed.");
    } finally {
      setScanning(false);
    }
  }

  async function toggleWatch(keyword: string) {
    const isWatched = watchlist.some(
      (item) => item.keyword.toLowerCase() === keyword.trim().toLowerCase(),
    );
    try {
      await fetch("/api/keywords", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: isWatched ? "unwatch" : "watch",
          keyword,
        }),
      });
      await loadData(current?.keyword || keyword);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update watchlist.");
    }
  }

  const isCurrentWatched = Boolean(
    current &&
      watchlist.some((w) => w.keyword.toLowerCase() === current.keyword.toLowerCase()),
  );

  const chartData = history.map((point, index) => ({
    label: `${point.createdAt.slice(5, 10)} #${index + 1}`,
    score: point.opportunityScore,
    avgViews: point.avgViews,
    saturation24h: point.saturation24h,
  }));

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-6">
      <SiteNav />

      <header className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-lime">
            <Compass className="h-5 w-5" />
            <p className="text-xs font-semibold uppercase tracking-[0.22em]">
              Keyword &amp; Trend Explorer
            </p>
          </div>
          <h1 className="max-w-2xl text-3xl font-semibold tracking-tight md:text-4xl">
            Rumble supply, outlier ratio, and demand in one read.
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Inspect any keyword on Rumble: result count, competition, 24h upload saturation, views/followers outlier ratio, related keywords mined from competing titles, and trending RSS topics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("explorer")}
            className={`rounded-full px-4 py-2 text-sm font-medium transition ${
              activeTab === "explorer"
                ? "bg-lime text-bg font-semibold"
                : "border border-line text-ink hover:bg-panel-2"
            }`}
          >
            Keyword Deep-Dive
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("trending")}
            className={`flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition ${
              activeTab === "trending"
                ? "bg-lime text-bg font-semibold"
                : "border border-line text-ink hover:bg-panel-2"
            }`}
          >
            <Flame className="h-4 w-4" />
            Trending Topics ({trending.length})
          </button>
        </div>
      </header>

      <section className="rounded-2xl border border-line bg-panel/90 p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void scanKeyword();
          }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <div className="relative flex-1">
            <Input
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder="Type any keyword or topic (e.g. federal reserve rate cut, bitcoin, senate election)..."
              aria-label="Keyword search"
              className="w-full"
            />
          </div>
          <Button type="submit" disabled={scanning || !queryInput.trim()}>
            {scanning ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <Search className="h-4 w-4" />
            )}
            {scanning ? "Scanning Rumble..." : "Explore Keyword"}
          </Button>
          {current ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void toggleWatch(current.keyword)}
            >
              {isCurrentWatched ? (
                <>
                  <BookmarkCheck className="h-4 w-4 text-lime" />
                  Watched
                </>
              ) : (
                <>
                  <Bookmark className="h-4 w-4" />
                  Watch Keyword
                </>
              )}
            </Button>
          ) : null}
          {current ? (
            <Link
              href={`/generate?q=${encodeURIComponent(current.keyword)}`}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-full border border-lime/40 bg-lime/10 px-4 text-sm font-medium text-lime transition hover:bg-lime/20"
            >
              <Sparkles className="h-4 w-4" />
              Generate Titles &amp; Tags
            </Link>
          ) : null}
        </form>

        {watchlist.length > 0 ? (
          <div className="mt-4 border-t border-line pt-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-muted">
              Saved Keywords Watchlist ({watchlist.length})
            </p>
            <div className="flex flex-wrap gap-2">
              {watchlist.map((item) => {
                const isSelected =
                  current?.keyword.toLowerCase() === item.keyword.toLowerCase();
                return (
                  <div
                    key={item.id}
                    className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs transition ${
                      isSelected
                        ? "border-lime bg-lime/15 text-ink"
                        : "border-line bg-bg/60 text-muted hover:border-lime/40 hover:text-ink"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setQueryInput(item.keyword);
                        setActiveTab("explorer");
                        void loadData(item.keyword);
                      }}
                      className="flex items-center gap-1.5 text-left"
                    >
                      <span className="font-mono font-semibold text-lime">
                        {item.opportunityScore}
                      </span>
                      <span className="font-medium text-ink">
                        {titleCase(item.keyword)}
                      </span>
                      <span className="text-[11px] text-muted">
                        · {item.saturation24h} in 24h
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleWatch(item.keyword)}
                      className="text-muted hover:text-rose"
                      aria-label={`Remove ${item.keyword} from watchlist`}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      {blocked ? (
        <div className="rounded-2xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">
          <p className="font-semibold">Cloudflare challenge detected on Rumble</p>
          <p className="mt-1">
            {blocked} Showing stored/fallback supply below. Configure <code className="font-mono">SCRAPER_PROXY</code> or run <code className="font-mono">npm run rumble:login</code> on a desktop session.
          </p>
        </div>
      ) : null}

      {notice ? (
        <div className="rounded-2xl border border-lime/30 bg-lime/10 px-4 py-3 text-sm text-lime">
          {notice}
        </div>
      ) : null}

      {error ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose/40 bg-rose/10 px-4 py-3 text-sm text-rose">
          <span>{error}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadData()}>
            Retry
          </Button>
        </div>
      ) : null}

      {loading && !current ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 animate-pulse rounded-2xl border border-line bg-panel/70"
            />
          ))}
        </div>
      ) : null}

      {activeTab === "explorer" && current ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <MetricCard
              label="Opportunity Score"
              value={String(Math.round(current.opportunityScore))}
              sub={`${current.category} · ${current.cpmTier} (${current.cpmMultiplier.toFixed(1)}x CPM)`}
              highlight
            />
            <MetricCard
              label="Competition"
              value={current.competitionLevel}
              sub={`Score ${Math.round(current.competitionScore)}/100 · ~${formatCompact(current.resultCount)} results`}
            />
            <MetricCard
              label="24h Saturation"
              value={`${current.saturation24h} uploads`}
              sub={
                current.saturation24h <= 2
                  ? "Open shelf in last 24h"
                  : current.saturation24h <= 5
                    ? "Moderate 24h volume"
                    : "Crowded 24h shelf"
              }
            />
            <MetricCard
              label="Outlier Ratio"
              value={formatRatio(current.maxOutlierRatio)}
              sub={`Avg ${formatRatio(current.avgOutlierRatio)} views/followers`}
            />
            <MetricCard
              label="Avg / Median Views"
              value={formatCompact(current.avgViews)}
              sub={`Median ${formatCompact(current.medianViews)} · ${current.smallChannelWins} small wins`}
            />
            <MetricCard
              label="Trend Velocity"
              value={String(Math.round(current.velocity))}
              sub={`Supply mode: ${current.supplyMode}`}
            />
          </section>

          <section className="grid gap-4 lg:grid-cols-[1.25fr_0.75fr]">
            <div className="rounded-2xl border border-line bg-panel/85 p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                    Snapshot History
                  </p>
                  <h2 className="text-lg font-semibold">
                    {titleCase(current.keyword)} — Opportunity &amp; Supply Over Time
                  </h2>
                </div>
                <Badge>{history.length} snapshots</Badge>
              </div>
              {chartData.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted">
                  Scan this keyword again later to build a multi-point history chart.
                </p>
              ) : (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData}>
                      <defs>
                        <linearGradient id="kwScoreGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#c6f25a" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#c6f25a" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(198,214,176,0.1)" strokeDasharray="3 3" />
                      <XAxis dataKey="label" stroke="#93a394" fontSize={11} />
                      <YAxis stroke="#93a394" fontSize={11} domain={[0, 100]} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#121812",
                          border: "1px solid rgba(198,214,176,0.2)",
                          borderRadius: "12px",
                          fontSize: "12px",
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="score"
                        name="Opportunity Score"
                        stroke="#c6f25a"
                        strokeWidth={2}
                        fillOpacity={1}
                        fill="url(#kwScoreGrad)"
                      />
                      <Area
                        type="monotone"
                        dataKey="saturation24h"
                        name="24h Uploads"
                        stroke="#f5c451"
                        strokeWidth={2}
                        fillOpacity={0}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-line bg-panel/85 p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                    Mined from Competing Titles
                  </p>
                  <h2 className="text-lg font-semibold">Related Keywords</h2>
                </div>
                <Badge>{current.relatedKeywords.length} phrases</Badge>
              </div>
              {current.relatedKeywords.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted">
                  No competing title phrases mined yet.
                </p>
              ) : (
                <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                  {current.relatedKeywords.map((rel) => (
                    <div
                      key={rel.keyword}
                      className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg/60 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{rel.keyword}</p>
                        <p className="text-[11px] text-muted">
                          In {rel.count} result{rel.count === 1 ? "" : "s"} · avg{" "}
                          {formatCompact(rel.avgViews)} views
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="rounded-full bg-lime/15 px-2 py-0.5 font-mono text-[11px] text-lime">
                          {rel.score}
                        </span>
                        <button
                          type="button"
                          onClick={() => void scanKeyword(rel.keyword)}
                          className="rounded-full border border-line px-2 py-0.5 text-[11px] text-ink hover:border-lime"
                        >
                          Explore
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-panel/85 p-4">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                  Rumble SERP Breakdown
                </p>
                <h2 className="text-lg font-semibold">
                  Competing Videos for &ldquo;{titleCase(current.keyword)}&rdquo;
                </h2>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setVideoTab("top")}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                    videoTab === "top"
                      ? "bg-lime text-bg font-semibold"
                      : "border border-line text-muted hover:text-ink"
                  }`}
                >
                  Top Videos by Views ({current.topVideos.length})
                </button>
                <button
                  type="button"
                  onClick={() => setVideoTab("recent")}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                    videoTab === "recent"
                      ? "bg-lime text-bg font-semibold"
                      : "border border-line text-muted hover:text-ink"
                  }`}
                >
                  Most Recent Uploads ({current.recentVideos.length})
                </button>
              </div>
            </div>

            {(videoTab === "top" ? current.topVideos : current.recentVideos).length === 0 ? (
              <p className="py-10 text-center text-sm text-muted">
                No Rumble videos stored for this keyword yet. Click &ldquo;Explore Keyword&rdquo; with the worker running to scrape live results.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line text-xs uppercase tracking-[0.14em] text-muted">
                    <tr>
                      <th className="px-3 py-2.5">Video Title</th>
                      <th className="px-3 py-2.5">Channel</th>
                      <th className="px-3 py-2.5">Followers</th>
                      <th className="px-3 py-2.5">Views</th>
                      <th className="px-3 py-2.5">Outlier</th>
                      <th className="px-3 py-2.5">Upload Age</th>
                      <th className="px-3 py-2.5">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(videoTab === "top" ? current.topVideos : current.recentVideos).map(
                      (video) => (
                        <tr
                          key={`${video.url}-${video.position}`}
                          className="border-t border-line/70 hover:bg-panel-2/60"
                        >
                          <td className="max-w-md px-3 py-3">
                            <a
                              href={video.url}
                              target="_blank"
                              rel="noreferrer"
                              className="font-medium text-ink hover:text-lime"
                            >
                              {video.title}
                            </a>
                            <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                              {video.durationText ? <span>{video.durationText}</span> : null}
                              {video.isLast24h ? (
                                <span className="rounded bg-lime/15 px-1.5 py-0.5 text-[10px] font-semibold text-lime">
                                  Last 24h
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-xs text-muted">
                            {video.channelUrl ? (
                              <a
                                href={video.channelUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="hover:text-lime hover:underline"
                              >
                                {video.channelName || "Channel"}
                              </a>
                            ) : (
                              video.channelName || "—"
                            )}
                          </td>
                          <td className="px-3 py-3 font-mono text-xs text-muted">
                            {video.subscribers ? formatCompact(video.subscribers) : "—"}
                          </td>
                          <td className="px-3 py-3 font-mono text-sm text-ink">
                            {formatCompact(video.views)}
                          </td>
                          <td className="px-3 py-3 font-mono text-xs">
                            {video.outlierRatio ? (
                              <span
                                className={
                                  video.outlierRatio >= 2
                                    ? "font-semibold text-lime"
                                    : "text-muted"
                                }
                              >
                                {formatRatio(video.outlierRatio)}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="px-3 py-3 text-xs text-muted">
                            {video.uploadText ||
                              (video.ageHours !== null ? `${video.ageHours}h ago` : "—")}
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-2">
                              <Link
                                href={`/generate?q=${encodeURIComponent(video.title)}`}
                                className="text-xs text-lime underline"
                              >
                                Spin Title
                              </Link>
                              <a
                                href={video.url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-muted hover:text-ink"
                                aria-label="Open on Rumble"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            </div>
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}

      {activeTab === "explorer" && !loading && !current ? (
        <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center">
          <p className="text-lg font-semibold">No keyword selected yet.</p>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted">
            Type any keyword above and click &ldquo;Explore Keyword&rdquo;, or pick a topic from the Trending Topics tab.
          </p>
        </div>
      ) : null}

      {activeTab === "trending" ? (
        <section className="rounded-2xl border border-line bg-panel/85 p-4">
          <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                Google Trends RSS + News Desks + Optional X
              </p>
              <h2 className="text-xl font-semibold">
                Trending Topics Overlaid with Rumble Supply &amp; Demand
              </h2>
            </div>
            <Badge>{trending.length} active trends</Badge>
          </div>

          {trending.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted">
              No trend rows stored yet. Run <code className="font-mono">npm run seed:demo</code> or click &ldquo;Run pipeline now&rdquo; on the Research Desk.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-xs uppercase tracking-[0.14em] text-muted">
                  <tr>
                    <th className="px-3 py-2.5">Opportunity</th>
                    <th className="px-3 py-2.5">Trending Topic</th>
                    <th className="px-3 py-2.5">Source / Demand</th>
                    <th className="px-3 py-2.5">Category &amp; CPM</th>
                    <th className="px-3 py-2.5">Rumble 24h Supply</th>
                    <th className="px-3 py-2.5">Avg Views / Outlier</th>
                    <th className="px-3 py-2.5">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {trending.map((item) => (
                    <tr
                      key={item.id}
                      className="border-t border-line/70 hover:bg-panel-2/60"
                    >
                      <td className="px-3 py-3 font-mono text-lg font-semibold text-lime">
                        {item.opportunityScore}
                      </td>
                      <td className="px-3 py-3">
                        <p className="font-medium text-ink">{titleCase(item.keyword)}</p>
                        <p className="text-xs text-muted">
                          Competition: {item.competitionLevel}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-xs text-muted">
                        <div className="font-mono text-ink">
                          Velocity {item.velocity} · {item.mentions} mention
                          {item.mentions === 1 ? "" : "s"}
                        </div>
                        <div className="truncate max-w-[200px]">{item.source}</div>
                      </td>
                      <td className="px-3 py-3 text-xs">
                        <span className="text-ink">{item.category}</span> ·{" "}
                        <span className="text-muted">
                          {item.cpmTier} ({item.cpmMultiplier.toFixed(1)}x)
                        </span>
                      </td>
                      <td className="px-3 py-3 font-mono text-xs">
                        {item.saturation24h !== null ? (
                          <span className="text-ink">{item.saturation24h} in 24h</span>
                        ) : (
                          <span className="text-muted">Not scanned yet</span>
                        )}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs">
                        {item.avgViews !== null ? (
                          <span>
                            {formatCompact(item.avgViews)} avg ·{" "}
                            {item.maxOutlierRatio ? formatRatio(item.maxOutlierRatio) : "—"}
                          </span>
                        ) : (
                          <span className="text-muted">Trend-only estimate</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void scanKeyword(item.keyword)}
                          >
                            Inspect Supply
                          </Button>
                          <Link
                            href={`/generate?q=${encodeURIComponent(item.keyword)}`}
                            className="inline-flex h-8 items-center rounded-full border border-lime/40 px-3 text-xs text-lime hover:bg-lime/10"
                          >
                            Generate SEO
                          </Link>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </main>
  );
}

function MetricCard({
  label,
  value,
  sub,
  highlight,
}: {
  label: string;
  value: string;
  sub: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border px-4 py-3 ${
        highlight ? "border-lime/50 bg-panel" : "border-line bg-panel/85"
      }`}
    >
      <p className="text-[11px] uppercase tracking-[0.15em] text-muted">{label}</p>
      <p className={`mt-1 font-mono text-2xl ${highlight ? "text-lime font-semibold" : "text-ink"}`}>
        {value}
      </p>
      <p className="mt-0.5 truncate text-xs text-muted">{sub}</p>
    </div>
  );
}
