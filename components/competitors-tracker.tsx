"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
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
  Bell,
  ExternalLink,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import { SiteNav } from "@/components/site-nav";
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

type ChannelVideo = {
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
  isLast7d: boolean;
  isLast30d: boolean;
};

type SnapshotPoint = {
  id: string;
  followers: number;
  totalViews: number;
  videoCount: number;
  avgViews: number;
  createdAt: string;
};

type CompetitorData = {
  id: string;
  name: string;
  handle: string;
  channelUrl: string;
  avatarUrl: string | null;
  description: string | null;
  category: string;
  followers: number;
  totalViews: number;
  videoCount: number;
  avgViews: number;
  cadencePerWeek: number;
  bestDay: string | null;
  bestHour: number | null;
  bestHourLabel: string | null;
  lastScannedAt: string | null;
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
  dayBreakdown: DayBucket[];
  hourBreakdown: HourBucket[];
  snapshots: SnapshotPoint[];
  top7d: ChannelVideo[];
  top30d: ChannelVideo[];
  outliers: ChannelVideo[];
  videos: ChannelVideo[];
};

type AlertRow = {
  id: string;
  type: string;
  severity: string;
  title: string;
  message: string;
  url: string | null;
  channelName: string | null;
  read: boolean;
  notifiedExternal: boolean;
  createdAt: string;
};

export function CompetitorsTracker() {
  const [channels, setChannels] = useState<CompetitorData[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [cronSchedule, setCronSchedule] = useState("0 */6 * * *");
  const [channelUrlInput, setChannelUrlInput] = useState("");
  const [channelNameInput, setChannelNameInput] = useState("");
  const [videoTab, setVideoTab] = useState<"outliers" | "top7d" | "top30d" | "all">("outliers");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async (id?: string) => {
    setLoading(true);
    try {
      const qs = id ? `?id=${encodeURIComponent(id)}` : "";
      const res = await fetch(`/api/competitors${qs}`, { cache: "no-store" });
      const body = (await res.json()) as {
        competitorCron?: string;
        channels?: CompetitorData[];
        selected?: CompetitorData | null;
        alerts?: AlertRow[];
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Could not load competitors.");
      setChannels(body.channels ?? []);
      setAlerts(body.alerts ?? []);
      if (body.competitorCron) setCronSchedule(body.competitorCron);
      if (body.selected) setSelectedId(body.selected.id);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load competitors.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function addChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!channelUrlInput.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/competitors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add",
          channelUrl: channelUrlInput.trim(),
          name: channelNameInput.trim() || undefined,
        }),
      });
      const body = (await res.json()) as {
        channel?: { id: string };
        blocked?: string | null;
        workerWarning?: string | null;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Could not add competitor channel.");
      setChannelUrlInput("");
      setChannelNameInput("");
      setNotice(body.blocked || body.workerWarning || "Competitor channel added.");
      await loadData(body.channel?.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add competitor channel.");
    } finally {
      setBusy(false);
    }
  }

  async function scanNow(competitorId?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/competitors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "scan", competitorId }),
      });
      const body = (await res.json()) as {
        blocked?: string | null;
        alertsCreated?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Could not scan competitor channels.");
      setNotice(
        body.blocked
          ? `Rumble block encountered: ${body.blocked}`
          : `Scan complete (${body.alertsCreated ?? 0} new alerts).`,
      );
      await loadData(competitorId || selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not scan competitor channels.");
    } finally {
      setBusy(false);
    }
  }

  async function removeChannel(id: string) {
    await fetch("/api/competitors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "remove", competitorId: id }),
    });
    const next = channels.filter((c) => c.id !== id);
    setChannels(next);
    if (selectedId === id) {
      setSelectedId(next[0]?.id ?? "");
    }
  }

  const selected = channels.find((c) => c.id === selectedId) ?? channels[0] ?? null;

  const snapshotChartData = (selected?.snapshots ?? []).map((s) => ({
    date: s.createdAt.slice(5, 10),
    followers: s.followers,
    totalViews: s.totalViews,
    avgViews: s.avgViews,
  }));

  const activeHoursData = (selected?.hourBreakdown ?? []).filter(
    (h) => h.uploads > 0 || h.hour % 3 === 0,
  );

  const displayedVideos = selected
    ? videoTab === "outliers"
      ? selected.outliers
      : videoTab === "top7d"
        ? selected.top7d
        : videoTab === "top30d"
          ? selected.top30d
          : selected.videos
    : [];

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-6">
      <SiteNav />

      <header className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-lime">
            <Users className="h-5 w-5" />
            <p className="text-xs font-semibold uppercase tracking-[0.22em]">
              Competitor Channel Tracker
            </p>
          </div>
          <h1 className="max-w-2xl text-3xl font-semibold tracking-tight md:text-4xl">
            Track unlimited Rumble channels, upload cadence, and outlier spikes.
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Add any Rumble <code className="font-mono">/c/...</code> or <code className="font-mono">/user/...</code> channel with no 3-channel limit. Worker cron (<code className="font-mono">{cronSchedule}</code>) snapshots followers, views, upload cadence, and alerts on new uploads or view spikes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge>{channels.length} channels tracked (no cap)</Badge>
          <Button
            type="button"
            variant="outline"
            onClick={() => void scanNow()}
            disabled={busy || channels.length === 0}
          >
            <RefreshCw className={busy ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            Scan All Channels
          </Button>
        </div>
      </header>

      <section className="rounded-2xl border border-line bg-panel/90 p-4">
        <form onSubmit={(e) => void addChannel(e)} className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={channelUrlInput}
            onChange={(e) => setChannelUrlInput(e.target.value)}
            placeholder="Rumble channel URL (e.g. https://rumble.com/c/SimplyBitcoin or /user/EmoryaTate)"
            aria-label="Rumble competitor channel URL"
            className="flex-1"
          />
          <Input
            value={channelNameInput}
            onChange={(e) => setChannelNameInput(e.target.value)}
            placeholder="Optional label"
            aria-label="Optional channel label"
            className="sm:w-52"
          />
          <Button type="submit" disabled={busy || !channelUrlInput.trim()}>
            <Plus className="h-4 w-4" />
            Add Competitor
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

      {loading && channels.length === 0 ? (
        <div className="grid gap-3 md:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-32 animate-pulse rounded-2xl border border-line bg-panel/70" />
          ))}
        </div>
      ) : null}

      {!loading && channels.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center">
          <p className="text-lg font-semibold">No competitor channels added yet.</p>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted">
            Paste any Rumble <code className="font-mono">/c/...</code> or <code className="font-mono">/user/...</code> URL above, or run <code className="font-mono">npm run seed:demo</code> to load sample competitor channels.
          </p>
        </div>
      ) : null}

      {channels.length > 0 ? (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {channels.map((channel) => {
            const isSelected = channel.id === selected?.id;
            return (
              <div
                key={channel.id}
                className={`flex flex-col justify-between rounded-2xl border p-4 transition ${
                  isSelected
                    ? "border-lime bg-panel"
                    : "border-line bg-panel/75 hover:border-lime/40"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedId(channel.id)}
                      className="text-left"
                    >
                      <p className="font-semibold text-ink">{channel.name}</p>
                      <p className="font-mono text-xs text-muted">{channel.handle}</p>
                    </button>
                    <div className="flex items-center gap-1">
                      <Badge>{channel.category}</Badge>
                      <button
                        type="button"
                        onClick={() => void removeChannel(channel.id)}
                        className="p-1 text-muted hover:text-rose"
                        aria-label={`Remove ${channel.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <p className="text-muted">Followers</p>
                      <p className="font-mono text-sm font-semibold text-ink">
                        {formatCompact(channel.followers)}
                      </p>
                      <p className="font-mono text-[11px] text-lime">
                        {channel.growth.followers7d >= 0 ? "+" : ""}
                        {formatCompact(channel.growth.followers7d)} (7d)
                      </p>
                    </div>
                    <div>
                      <p className="text-muted">Avg Views</p>
                      <p className="font-mono text-sm font-semibold text-ink">
                        {formatCompact(channel.avgViews)}
                      </p>
                      <p className="font-mono text-[11px] text-muted">
                        {channel.cadencePerWeek}/wk · {channel.outliers.length} outliers
                      </p>
                    </div>
                  </div>
                </div>

                {channel.lastError ? (
                  <p className="mt-2 truncate text-[11px] text-amber" title={channel.lastError}>
                    {channel.lastError}
                  </p>
                ) : null}
              </div>
            );
          })}
        </section>
      ) : null}

      {selected ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <KpiBox
              label="Followers"
              value={formatCompact(selected.followers)}
              detail={`7d: +${formatCompact(selected.growth.followers7d)} (${selected.growth.followers7dPct}%) · 30d: +${formatCompact(selected.growth.followers30d)}`}
            />
            <KpiBox
              label="Total Views"
              value={formatCompact(selected.totalViews)}
              detail={`7d: +${formatCompact(selected.growth.views7d)} · 30d: +${formatCompact(selected.growth.views30d)}`}
            />
            <KpiBox
              label="Avg Views / Video"
              value={formatCompact(selected.avgViews)}
              detail={`${selected.videoCount} videos · ${selected.outliers.length} outliers`}
            />
            <KpiBox
              label="Upload Cadence"
              value={`${selected.cadencePerWeek}/wk`}
              detail={`${selected.top7d.length} in 7d · ${selected.top30d.length} in 30d`}
            />
            <KpiBox
              label="Best Upload Window"
              value={selected.bestDay || "—"}
              detail={
                selected.bestHourLabel
                  ? `Peak hour: ${selected.bestHourLabel}`
                  : "Based on historical video views"
              }
            />
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-line bg-panel/85 p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                    Audience &amp; Reach Growth
                  </p>
                  <h2 className="text-lg font-semibold">
                    {selected.name} — Followers &amp; Total Views
                  </h2>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void scanNow(selected.id)}
                  disabled={busy}
                >
                  <RefreshCw className={busy ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
                  Refresh Channel
                </Button>
              </div>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={snapshotChartData}>
                    <defs>
                      <linearGradient id="compFollowers" x1="0" y1="0" x2="0" y2="1">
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
                      fill="url(#compFollowers)"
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
                    Upload Schedule &amp; Best Days / Hours
                  </p>
                  <h2 className="text-lg font-semibold">
                    Avg Views by Upload Day ({selected.bestDay ?? "All Days"} leads)
                  </h2>
                </div>
                {selected.bestHourLabel ? (
                  <Badge className="text-lime">Best hour: {selected.bestHourLabel}</Badge>
                ) : null}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={selected.dayBreakdown}>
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
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={activeHoursData}>
                      <CartesianGrid stroke="rgba(198,214,176,0.1)" strokeDasharray="3 3" />
                      <XAxis dataKey="hour" stroke="#93a394" fontSize={11} />
                      <YAxis stroke="#93a394" fontSize={11} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#121812",
                          border: "1px solid rgba(198,214,176,0.2)",
                          borderRadius: "12px",
                          fontSize: "12px",
                        }}
                      />
                      <Bar dataKey="avgViews" name="Avg Views (UTC hr)" fill="#f5c451" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </section>

          <section className="grid gap-4 lg:grid-cols-[1fr_340px]">
            <div className="rounded-2xl border border-line bg-panel/85 p-4">
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                    Competitor Video Performance
                  </p>
                  <h2 className="text-lg font-semibold">
                    Outliers &amp; Top Videos — {selected.name}
                  </h2>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setVideoTab("outliers")}
                    className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                      videoTab === "outliers"
                        ? "bg-lime text-bg font-semibold"
                        : "border border-line text-muted hover:text-ink"
                    }`}
                  >
                    Outliers ({selected.outliers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setVideoTab("top7d")}
                    className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                      videoTab === "top7d"
                        ? "bg-lime text-bg font-semibold"
                        : "border border-line text-muted hover:text-ink"
                    }`}
                  >
                    Top 7d ({selected.top7d.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setVideoTab("top30d")}
                    className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                      videoTab === "top30d"
                        ? "bg-lime text-bg font-semibold"
                        : "border border-line text-muted hover:text-ink"
                    }`}
                  >
                    Top 30d ({selected.top30d.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setVideoTab("all")}
                    className={`rounded-full px-3 py-1.5 text-xs font-medium ${
                      videoTab === "all"
                        ? "bg-lime text-bg font-semibold"
                        : "border border-line text-muted hover:text-ink"
                    }`}
                  >
                    All ({selected.videos.length})
                  </button>
                </div>
              </div>

              {displayedVideos.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted">
                  No videos in this filter window yet. Switch tabs or click &ldquo;Refresh Channel&rdquo;.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-line text-xs uppercase tracking-[0.14em] text-muted">
                      <tr>
                        <th className="px-3 py-2.5">Video</th>
                        <th className="px-3 py-2.5">Views</th>
                        <th className="px-3 py-2.5">Views/Day</th>
                        <th className="px-3 py-2.5">Outlier vs Avg</th>
                        <th className="px-3 py-2.5">Age</th>
                        <th className="px-3 py-2.5">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayedVideos.map((v) => (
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
                            <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                              <span>{v.topic}</span>
                              {v.durationText ? <span>· {v.durationText}</span> : null}
                            </div>
                          </td>
                          <td className="px-3 py-3 font-mono text-sm text-ink">
                            {formatCompact(v.views)}
                          </td>
                          <td className="px-3 py-3 font-mono text-xs text-muted">
                            {formatCompact(v.viewsPerDay)}/d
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
                          <td className="px-3 py-3 text-xs text-muted">
                            {v.uploadText || `${v.ageDays}d ago`}
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-2">
                              <Link
                                href={`/generate?q=${encodeURIComponent(v.title)}`}
                                className="inline-flex items-center gap-1 text-xs text-lime underline"
                              >
                                <Sparkles className="h-3 w-3" />
                                Counter-Package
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
              )}
            </div>

            <aside className="rounded-2xl border border-line bg-panel/85 p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Bell className="h-4 w-4 text-lime" />
                  <p className="text-sm font-semibold">Upload &amp; Spike Alerts</p>
                </div>
                <Badge>{alerts.length}</Badge>
              </div>
              <p className="mb-3 text-xs text-muted">
                Alerts fire for new competitor uploads and videos spiking above 2.2x channel average (also sent to Discord/Telegram when configured).
              </p>
              {alerts.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted">
                  No competitor alerts triggered yet.
                </p>
              ) : (
                <div className="max-h-[480px] space-y-2.5 overflow-y-auto pr-1">
                  {alerts.map((alert) => (
                    <div
                      key={alert.id}
                      className="rounded-xl border border-line bg-bg/60 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge
                          className={
                            alert.type === "competitor_spike" ? "text-lime" : "text-amber"
                          }
                        >
                          {alert.type === "competitor_spike" ? "View Spike" : "New Upload"}
                        </Badge>
                        <span className="font-mono text-[10px] text-muted">
                          {alert.createdAt.slice(5, 16).replace("T", " ")}
                        </span>
                      </div>
                      <p className="mt-1.5 font-medium text-ink">{alert.title}</p>
                      <p className="mt-1 text-muted">{alert.message}</p>
                      {alert.url ? (
                        <a
                          href={alert.url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1.5 inline-block text-lime underline"
                        >
                          Watch on Rumble →
                        </a>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </aside>
          </section>
        </>
      ) : null}
    </main>
  );
}

function KpiBox({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-line bg-panel/85 px-4 py-3">
      <p className="text-[11px] uppercase tracking-[0.15em] text-muted">{label}</p>
      <p className="mt-1 font-mono text-2xl text-ink">{value}</p>
      <p className="mt-0.5 truncate text-xs text-muted">{detail}</p>
    </div>
  );
}
