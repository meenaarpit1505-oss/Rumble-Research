"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowUpDown,
  CheckCircle2,
  ExternalLink,
  Lightbulb,
  LineChart,
  Lock,
  RefreshCw,
  Save,
  Sparkles,
} from "lucide-react";
import { SiteNav } from "@/components/site-nav";
import { BestTimeWidget } from "@/components/best-time-widget";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCompact, formatRatio } from "@/lib/utils";

type DayBucket = {
  day: string;
  shortDay: string;
  uploads: number;
  avgViews: number;
  totalViews: number;
};

type HourBucket = {
  hour: number;
  label: string;
  uploads: number;
  avgViews: number;
};

type TopicPerf = {
  topic: string;
  videoCount: number;
  avgViews: number;
  totalViews: number;
  multiplier: number;
};

type MyVideoRow = {
  url: string;
  title: string;
  thumbnail: string | null;
  durationText: string | null;
  views: number;
  viewsText: string | null;
  uploadText: string | null;
  uploadedAt: string | null;
  ageDays: number;
  viewsPerDay: number;
  outlierScore: number;
  topic: string;
  trackedStatus: string | null;
  trackedId: string | null;
};

type SnapshotPoint = {
  id: string;
  followers: number;
  totalViews: number;
  videoCount: number;
  avgViews: number;
  createdAt: string;
};

type ProfilePayload = {
  id: string;
  channelUrl: string;
  name: string;
  handle: string;
  avatarUrl: string | null;
  description: string | null;
  followers: number;
  totalViews: number;
  videoCount: number;
  avgViews: number;
  portfolioChannelId: string | null;
  manualRevenue: number | null;
  manualCtr: number | null;
  manualWatchHours: number | null;
  manualRpm: number | null;
  manualUpdatedAt: string | null;
  studioSyncStatus: string;
  lastSyncedAt: string | null;
  lastError: string | null;
  growth: {
    followers7d: number;
    followers7dPct: number;
    followers30d: number;
    followers30dPct: number;
    views7d: number;
    views7dPct: number;
    views30d: number;
    views30dPct: number;
  };
  cadence: {
    cadencePerWeek: number;
    bestDay: string | null;
    bestHour: number | null;
    bestHourLabel: string | null;
    dayBreakdown: DayBucket[];
    hourBreakdown: HourBucket[];
  };
  topTopics: TopicPerf[];
  recommendations: string[];
  outliers: MyVideoRow[];
  snapshots: SnapshotPoint[];
  videos: MyVideoRow[];
};

type PortfolioSummary = {
  id: string;
  name: string;
  slug: string;
  rumbleUrl: string | null;
  keywords: string[];
  estimatedRpm: number;
  trackedCount: number;
  velocity: number;
  recommendation: "Kill" | "Scale" | "Hold";
  reason: string;
};

export function MyChannelDashboard() {
  const [profile, setProfile] = useState<ProfilePayload | null>(null);
  const [portfolioChannels, setPortfolioChannels] = useState<PortfolioSummary[]>([]);
  const [sessionFileExists, setSessionFileExists] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [manualRevenue, setManualRevenue] = useState("");
  const [manualCtr, setManualCtr] = useState("");
  const [manualWatchHours, setManualWatchHours] = useState("");
  const [manualRpm, setManualRpm] = useState("");
  const [sortBy, setSortBy] = useState<"views" | "viewsPerDay" | "ageDays" | "outlierScore">("views");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/my-channel", { cache: "no-store" });
      const body = (await res.json()) as {
        sessionFileExists?: boolean;
        profile?: ProfilePayload | null;
        portfolio?: { channels: PortfolioSummary[] };
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Could not load My Channel dashboard.");
      setSessionFileExists(Boolean(body.sessionFileExists));
      setPortfolioChannels(body.portfolio?.channels ?? []);
      const prof = body.profile ?? null;
      setProfile(prof);
      if (prof) {
        setUrlInput(prof.channelUrl);
        setNameInput(prof.name);
        setManualRevenue(prof.manualRevenue !== null ? String(prof.manualRevenue) : "");
        setManualCtr(prof.manualCtr !== null ? String(prof.manualCtr) : "");
        setManualWatchHours(prof.manualWatchHours !== null ? String(prof.manualWatchHours) : "");
        setManualRpm(prof.manualRpm !== null ? String(prof.manualRpm) : "");
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load My Channel dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function saveChannelUrl(e?: React.FormEvent, tryStudioSession = false) {
    if (e) e.preventDefault();
    if (!urlInput.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/my-channel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_url",
          channelUrl: urlInput.trim(),
          name: nameInput.trim() || undefined,
          tryStudioSession,
        }),
      });
      const body = (await res.json()) as {
        blocked?: string | null;
        workerWarning?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Could not save Rumble channel URL.");
      setNotice(
        body.blocked ||
          body.workerWarning ||
          "Channel synced and public videos imported.",
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save Rumble channel URL.");
    } finally {
      setBusy(false);
    }
  }

  async function saveManualStudioMetrics(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/my-channel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "manual_metrics",
          manualRevenue: manualRevenue === "" ? null : Number(manualRevenue),
          manualCtr: manualCtr === "" ? null : Number(manualCtr),
          manualWatchHours: manualWatchHours === "" ? null : Number(manualWatchHours),
          manualRpm: manualRpm === "" ? null : Number(manualRpm),
        }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(body.error || "Could not save manual metrics.");
      setNotice("Studio metrics saved locally in Postgres and synced with Portfolio RPM.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save manual metrics.");
    } finally {
      setBusy(false);
    }
  }

  async function trackVideoInAb(video: MyVideoRow) {
    setBusy(true);
    try {
      const res = await fetch("/api/my-channel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "track_video",
          videoUrl: video.url,
          title: video.title,
        }),
      });
      const body = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(body.error || "Could not register video for A/B tracking.");
      setNotice(`Registered "${video.title}" in the A/B watchdog.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not register video.");
    } finally {
      setBusy(false);
    }
  }

  const sortedVideos = useMemo(() => {
    const list = [...(profile?.videos ?? [])];
    list.sort((a, b) => {
      const valA = a[sortBy];
      const valB = b[sortBy];
      return sortDir === "desc" ? valB - valA : valA - valB;
    });
    return list;
  }, [profile?.videos, sortBy, sortDir]);

  function toggleSort(col: "views" | "viewsPerDay" | "ageDays" | "outlierScore") {
    if (sortBy === col) {
      setSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(col);
      setSortDir(col === "ageDays" ? "asc" : "desc");
    }
  }

  const snapshotChartData = (profile?.snapshots ?? []).map((s) => ({
    date: s.createdAt.slice(5, 10),
    followers: s.followers,
    totalViews: s.totalViews,
    avgViews: s.avgViews,
  }));

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-6">
      <SiteNav />

      <header className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-lime">
            <LineChart className="h-5 w-5" />
            <p className="text-xs font-semibold uppercase tracking-[0.22em]">
              My Channel Stats Dashboard
            </p>
          </div>
          <h1 className="max-w-2xl text-3xl font-semibold tracking-tight md:text-4xl">
            {profile ? `${profile.name} (${profile.handle})` : "Your Rumble channel analytics & recommendations."}
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Enter your Rumble channel URL once. Automatically imports all public videos, tracks followers and views over time, surfaces your best-performing topics and upload windows, and integrates with your Portfolio &amp; A/B Watchdog.
          </p>
        </div>

        {profile ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={() => void saveChannelUrl(undefined, false)}
              disabled={busy}
            >
              <RefreshCw className={busy ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
              Sync Public Channel
            </Button>
          </div>
        ) : null}
      </header>

      <BestTimeWidget scope="all" />

      <section className="rounded-2xl border border-line bg-panel/90 p-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-[0.16em] text-lime">
          Channel Settings (Enter Once to Auto-Import &amp; Track)
        </p>
        <form onSubmit={(e) => void saveChannelUrl(e, false)} className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://rumble.com/c/YourChannel or /user/YourHandle"
            aria-label="My Rumble channel URL"
            className="flex-1"
          />
          <Input
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Channel display name (optional)"
            aria-label="Channel display name"
            className="sm:w-56"
          />
          <Button type="submit" disabled={busy || !urlInput.trim()}>
            <Save className="h-4 w-4" />
            {profile ? "Update & Sync" : "Save & Import Videos"}
          </Button>
        </form>
      </section>

      {notice ? (
        <div className="rounded-2xl border border-lime/30 bg-lime/10 px-4 py-3 text-sm text-lime">
          {notice}
        </div>
      ) : null}

      {error ? (
        <div className="rounded-2xl border border-rose/40 bg-rose/10 px-4 py-3 text-sm text-rose">
          {error}
        </div>
      ) : null}

      {loading && !profile ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-2xl border border-line bg-panel/70" />
          ))}
        </div>
      ) : null}

      {!loading && !profile ? (
        <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center">
          <p className="text-lg font-semibold">No channel URL configured yet.</p>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted">
            Paste your Rumble channel URL (<code className="font-mono">/c/...</code> or <code className="font-mono">/user/...</code>) above and click &ldquo;Save &amp; Import Videos&rdquo;, or run <code className="font-mono">npm run seed:demo</code> to inspect a full sample channel.
          </p>
        </div>
      ) : null}

      {profile ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label="Followers"
              value={formatCompact(profile.followers)}
              sub={`7d: +${formatCompact(profile.growth.followers7d)} (${profile.growth.followers7dPct}%) · 30d: +${formatCompact(profile.growth.followers30d)} (${profile.growth.followers30dPct}%)`}
              highlight
            />
            <KpiCard
              label="Total Views"
              value={formatCompact(profile.totalViews)}
              sub={`7d: +${formatCompact(profile.growth.views7d)} (${profile.growth.views7dPct}%) · 30d: +${formatCompact(profile.growth.views30d)}`}
            />
            <KpiCard
              label="Avg Views / Video"
              value={formatCompact(profile.avgViews)}
              sub={`${profile.videoCount} public videos · ${profile.cadence.cadencePerWeek}/wk cadence`}
            />
            <KpiCard
              label="Outliers & Best Slot"
              value={`${profile.outliers.length} outliers`}
              sub={
                profile.cadence.bestDay
                  ? `Best slot: ${profile.cadence.bestDay} ${profile.cadence.bestHourLabel ?? ""}`
                  : "Upload more to unlock window stats"
              }
            />
          </section>

          <section className="rounded-2xl border border-lime/40 bg-panel p-4">
            <div className="mb-3 flex items-center gap-2 text-lime">
              <Lightbulb className="h-4 w-4" />
              <p className="text-xs font-semibold uppercase tracking-[0.18em]">
                Plain-English Channel Recommendations
              </p>
            </div>
            <ul className="grid gap-2.5 md:grid-cols-2">
              {profile.recommendations.map((rec, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2.5 rounded-xl border border-line bg-bg/65 p-3 text-sm leading-6 text-ink"
                >
                  <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-lime" />
                  <span>{rec}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-line bg-panel/85 p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                    Channel Growth Over Time
                  </p>
                  <h2 className="text-lg font-semibold">
                    Followers &amp; Total Views History
                  </h2>
                </div>
                <Badge>{profile.snapshots.length} snapshots</Badge>
              </div>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={snapshotChartData}>
                    <defs>
                      <linearGradient id="myFollowersGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#c6f25a" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#c6f25a" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(198,214,176,0.1)" strokeDasharray="3 3" />
                    <XAxis dataKey="date" stroke="#93a394" fontSize={11} />
                    <YAxis yAxisId="left" stroke="#c6f25a" fontSize={11} />
                    <YAxis yAxisId="right" orientation="right" stroke="#f5c451" fontSize={11} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#121812",
                        border: "1px solid rgba(198,214,176,0.2)",
                        borderRadius: "12px",
                        fontSize: "12px",
                      }}
                    />
                    <Area
                      yAxisId="left"
                      type="monotone"
                      dataKey="followers"
                      name="Followers"
                      stroke="#c6f25a"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#myFollowersGrad)"
                    />
                    <Area
                      yAxisId="right"
                      type="monotone"
                      dataKey="totalViews"
                      name="Total Views"
                      stroke="#f5c451"
                      strokeWidth={2}
                      fillOpacity={0}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-2xl border border-line bg-panel/85 p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                    Best-Performing Topics &amp; Upload Days
                  </p>
                  <h2 className="text-lg font-semibold">
                    Topic Multiplier vs Channel Baseline
                  </h2>
                </div>
                {profile.cadence.bestDay ? (
                  <Badge className="text-lime">
                    Best: {profile.cadence.bestDay} {profile.cadence.bestHourLabel ?? ""}
                  </Badge>
                ) : null}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  {profile.topTopics.slice(0, 5).map((topic) => (
                    <div
                      key={topic.topic}
                      className="flex items-center justify-between rounded-xl border border-line bg-bg/60 px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-medium text-ink">{topic.topic}</p>
                        <p className="text-[11px] text-muted">
                          {topic.videoCount} video{topic.videoCount === 1 ? "" : "s"} ·{" "}
                          {formatCompact(topic.avgViews)} avg
                        </p>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-xs font-semibold ${
                          topic.multiplier >= 1.2
                            ? "bg-lime/20 text-lime"
                            : "bg-panel text-muted"
                        }`}
                      >
                        {formatRatio(topic.multiplier)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={profile.cadence.dayBreakdown}>
                      <CartesianGrid stroke="rgba(198,214,176,0.1)" strokeDasharray="3 3" />
                      <XAxis dataKey="shortDay" stroke="#93a394" fontSize={11} />
                      <YAxis stroke="#93a394" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#121812",
                          border: "1px solid rgba(198,214,176,0.2)",
                          borderRadius: "12px",
                          fontSize: "12px",
                        }}
                      />
                      <Bar dataKey="avgViews" name="Avg Views" fill="#c6f25a" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-panel/85 p-4">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                  Sortable Per-Video Table
                </p>
                <h2 className="text-lg font-semibold">
                  All Imported Public Videos ({sortedVideos.length})
                </h2>
              </div>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {(
                  [
                    { key: "views", label: "Views" },
                    { key: "viewsPerDay", label: "Views / Day" },
                    { key: "outlierScore", label: "Outlier Score" },
                    { key: "ageDays", label: "Upload Age" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => toggleSort(item.key)}
                    className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 font-medium ${
                      sortBy === item.key
                        ? "bg-lime text-bg font-semibold"
                        : "border border-line text-muted hover:text-ink"
                    }`}
                  >
                    <ArrowUpDown className="h-3 w-3" />
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-xs uppercase tracking-[0.14em] text-muted">
                  <tr>
                    <th className="px-3 py-2.5">Video Title</th>
                    <th className="px-3 py-2.5">Topic</th>
                    <th className="px-3 py-2.5">Views</th>
                    <th className="px-3 py-2.5">Views / Day</th>
                    <th className="px-3 py-2.5">Age</th>
                    <th className="px-3 py-2.5">Outlier Score</th>
                    <th className="px-3 py-2.5">A/B Watchdog</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedVideos.map((v) => (
                    <tr
                      key={v.url}
                      className="border-t border-line/70 hover:bg-panel-2/60"
                    >
                      <td className="max-w-md px-3 py-3">
                        <a
                          href={v.url}
                          target="_blank"
                          rel="noreferrer"
                          className="font-medium text-ink hover:text-lime"
                        >
                          {v.title}
                        </a>
                        {v.durationText ? (
                          <span className="ml-2 text-xs text-muted">({v.durationText})</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-3 text-xs">
                        <Badge>{v.topic}</Badge>
                      </td>
                      <td className="px-3 py-3 font-mono text-sm text-ink">
                        {formatCompact(v.views)}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs text-muted">
                        {formatCompact(v.viewsPerDay)}/d
                      </td>
                      <td className="px-3 py-3 text-xs text-muted">
                        {v.uploadText || `${v.ageDays}d ago`}
                      </td>
                      <td className="px-3 py-3 font-mono text-xs">
                        <span
                          className={
                            v.outlierScore >= 1.6
                              ? "rounded-full bg-lime/20 px-2 py-0.5 font-semibold text-lime"
                              : "text-muted"
                          }
                        >
                          {formatRatio(v.outlierScore)}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          {v.trackedStatus ? (
                            <Badge className="text-lime">A/B: {v.trackedStatus}</Badge>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void trackVideoInAb(v)}
                              className="rounded-full border border-line px-2.5 py-1 text-xs text-ink hover:border-lime"
                            >
                              Watch A/B
                            </button>
                          )}
                          <Link
                            href={`/generate?q=${encodeURIComponent(v.title)}`}
                            className="text-xs text-lime underline"
                          >
                            <Sparkles className="inline h-3 w-3" /> SEO
                          </Link>
                          <a
                            href={v.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-muted hover:text-ink"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
            <div className="rounded-2xl border border-line bg-panel/85 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-amber">
                    <Lock className="h-4 w-4" />
                    <p className="text-xs font-semibold uppercase tracking-[0.16em]">
                      Studio-Only Metrics (Not Public on Rumble)
                    </p>
                  </div>
                  <h2 className="mt-1 text-lg font-semibold">
                    Revenue, CTR, Watch Time &amp; RPM
                  </h2>
                </div>
                <Badge className="text-amber">
                  {profile.studioSyncStatus === "manual"
                    ? "Manual Entry Saved"
                    : profile.studioSyncStatus === "session-synced"
                      ? "Synced via Saved Session"
                      : "Publicly Unavailable"}
                </Badge>
              </div>

              <p className="mb-4 text-xs leading-5 text-muted">
                Rumble does not expose Creator Studio metrics (Revenue, Click-Through Rate, or Watch Time) on public channel pages. Enter your Studio numbers manually below, or optionally sync with a saved browser session (<code className="font-mono">npm run rumble:login</code>). Never store a Rumble password in environment variables.
              </p>

              <form onSubmit={(e) => void saveManualStudioMetrics(e)} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-xs text-muted">
                      30d Revenue ($)
                    </label>
                    <Input
                      type="number"
                      step="0.01"
                      placeholder="Unavailable (enter $)"
                      value={manualRevenue}
                      onChange={(e) => setManualRevenue(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-muted">
                      Average CTR (%)
                    </label>
                    <Input
                      type="number"
                      step="0.1"
                      placeholder="Unavailable (enter %)"
                      value={manualCtr}
                      onChange={(e) => setManualCtr(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-muted">
                      Watch Time (Hours)
                    </label>
                    <Input
                      type="number"
                      step="1"
                      placeholder="Unavailable (hours)"
                      value={manualWatchHours}
                      onChange={(e) => setManualWatchHours(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-muted">
                      Estimated RPM ($)
                    </label>
                    <Input
                      type="number"
                      step="0.5"
                      placeholder="e.g. 9.50"
                      value={manualRpm}
                      onChange={(e) => setManualRpm(e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button type="submit" size="sm" disabled={busy}>
                    <Save className="h-3.5 w-3.5" />
                    Save Manual Studio Metrics
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void saveChannelUrl(undefined, true)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {sessionFileExists
                      ? "Try Saved Session Sync (rumble-storage.json)"
                      : "Try Saved Session (run npm run rumble:login first)"}
                  </Button>
                </div>
              </form>
            </div>

            <div className="rounded-2xl border border-line bg-panel/85 p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                    Portfolio &amp; A/B Integration
                  </p>
                  <h2 className="text-lg font-semibold">
                    Linked Portfolio Channels ({portfolioChannels.length}/3)
                  </h2>
                </div>
                <Link href="/start" className="text-xs text-lime underline">
                  Open Create Wizard →
                </Link>
              </div>
              <div className="space-y-2.5">
                {portfolioChannels.map((ch) => (
                  <div
                    key={ch.id}
                    className={`rounded-xl border p-3 text-xs ${
                      ch.id === profile.portfolioChannelId
                        ? "border-lime bg-panel-2"
                        : "border-line bg-bg/60"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <p className="font-semibold text-ink">
                        {ch.name}
                        {ch.id === profile.portfolioChannelId ? (
                          <span className="ml-2 text-[11px] text-lime">(Linked)</span>
                        ) : null}
                      </p>
                      <Badge
                        className={
                          ch.recommendation === "Scale"
                            ? "text-lime"
                            : ch.recommendation === "Kill"
                              ? "text-rose"
                              : ""
                        }
                      >
                        {ch.recommendation}
                      </Badge>
                    </div>
                    <p className="mt-1 font-mono text-muted">
                      {ch.velocity} views/day · ${ch.estimatedRpm.toFixed(0)} RPM ·{" "}
                      {ch.trackedCount} A/B videos
                    </p>
                    <p className="mt-1 text-muted">{ch.reason}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      ) : null}
    </main>
  );
}

function KpiCard({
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
