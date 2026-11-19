"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

type ChannelSummary = {
  id: string;
  name: string;
  slug: string;
  keywords: string[];
  estimatedRpm: number;
  velocity: number;
  recommendation: "Kill" | "Scale" | "Hold";
  reason: string;
  trackedCount: number;
};

type Reply = { label: string; text: string; intentUrl: string };

type Job = {
  id: string;
  keyword: string;
  status: string;
  progress: number;
  stage: string;
  videoUrl: string | null;
  shortUrl: string | null;
  teaserUrl: string | null;
  shortDescription: string | null;
  pinnedComment: string | null;
  hookLabel: string | null;
  error: string | null;
  logs: Array<{ id: string; level: string; message: string }>;
};

type Draft = {
  id: string;
  keyword: string;
  threadHook: string;
  replies: Reply[];
  teaserUrl: string | null;
  rumbleUrl: string | null;
};

type Tracked = {
  id: string;
  title: string | null;
  url: string;
  views: number;
  status: string;
  viewThreshold: number;
  variantBTitle: string | null;
};

type Pattern = {
  id: string;
  source: string;
  title: string;
  durationText: string | null;
  thumbnailUrl: string | null;
  framing: string;
  palette: string;
};

type Payload = {
  portfolio: { channels: ChannelSummary[]; selected: ChannelSummary | null };
  jobs: Job[];
  drafts: Draft[];
  tracked: Tracked[];
  patterns: Pattern[];
  error?: string;
};

export function GrowthDesk() {
  const [data, setData] = useState<Payload | null>(null);
  const [channelId, setChannelId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("federal reserve rate cut");
  const [videoUrl, setVideoUrl] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (id = channelId) => {
    const response = await fetch(`/api/growth${id ? `?channelId=${id}` : ""}`, { cache: "no-store" });
    const body = (await response.json()) as Payload;
    if (!response.ok) throw new Error(body.error || "Could not load the growth desk.");
    setData(body);
    if (!id && body.portfolio.selected) setChannelId(body.portfolio.selected.id);
    setError(null);
  }, [channelId]);

  useEffect(() => {
    void load(channelId).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not load the growth desk."));
  }, [channelId, load]);

  async function queueRender() {
    setBusy(true);
    try {
      const response = await fetch("/api/renders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keyword, channelId, process: true }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not queue the render.");
      await load(channelId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not queue the render.");
    } finally {
      setBusy(false);
    }
  }

  async function registerVideo() {
    setBusy(true);
    try {
      const response = await fetch("/api/tracked", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId, url: videoUrl, title: keyword, variantBTitle: `${keyword} (Variant B)` }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not register the video.");
      setVideoUrl("");
      await load(channelId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not register the video.");
    } finally {
      setBusy(false);
    }
  }

  const selected = data?.portfolio.selected;

  return (
    <section className="space-y-4 border-t border-line pt-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-lime">Growth desk</p>
          <h2 className="text-2xl font-semibold">From a scored topic to a draft package.</h2>
        </div>
        <Select
          aria-label="Channel"
          value={channelId}
          onChange={(event) => setChannelId(event.target.value)}
        >
          {(data?.portfolio.channels ?? []).map((channel) => (
            <option key={channel.id} value={channel.id}>
              {channel.name}
            </option>
          ))}
        </Select>
      </div>
      {error ? <p className="rounded-xl border border-rose/40 bg-rose/10 px-3 py-2 text-sm text-rose">{error}</p> : null}

      {(data?.portfolio.channels.length ?? 0) === 0 ? (
        <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-sm text-muted">
          No channels yet. A fresh install stays empty. <Link className="text-lime underline" href="/start">Start here</Link> to name the first one.
        </p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-3">
        {(data?.portfolio.channels ?? []).map((channel) => (
          <button
            key={channel.id}
            type="button"
            onClick={() => setChannelId(channel.id)}
            className={`rounded-2xl border p-4 text-left ${channel.id === selected?.id ? "border-lime" : "border-line"} bg-panel/80`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium">{channel.name}</p>
              <Badge className={channel.recommendation === "Scale" ? "text-lime" : channel.recommendation === "Kill" ? "text-rose" : ""}>
                {channel.recommendation}
              </Badge>
            </div>
            <p className="mt-2 text-xs text-muted">{channel.keywords.join(", ")}</p>
            <p className="mt-2 font-mono text-sm">{channel.velocity} views/day · ${channel.estimatedRpm.toFixed(0)} RPM</p>
            <p className="mt-2 text-xs leading-5 text-muted">{channel.reason}</p>
          </button>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="space-y-3 rounded-2xl border border-line bg-panel/80 p-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input aria-label="Render keyword" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
            <Button type="button" onClick={() => void queueRender()} disabled={busy || !keyword}>
              Queue render
            </Button>
          </div>
          {(data?.jobs ?? []).length === 0 ? <p className="text-sm text-muted">The render queue is empty.</p> : null}
          {(data?.jobs ?? []).map((job) => (
            <article key={job.id} className="rounded-xl border border-line p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">{job.keyword}</p>
                <Badge>{job.status}</Badge>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-bg">
                <div className="h-full bg-lime" style={{ width: `${job.progress}%` }} />
              </div>
              <p className="mt-2 text-xs text-muted">{job.stage} · {job.progress}%</p>
              {job.error ? <p className="mt-2 text-xs text-rose">{job.error}</p> : null}
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {job.videoUrl ? <video src={job.videoUrl} controls className="w-full rounded-lg bg-black" /> : null}
                {job.shortUrl ? <video src={job.shortUrl} controls className="w-full rounded-lg bg-black" /> : null}
              </div>
              {job.shortDescription ? (
                <div className="mt-3 flex items-start justify-between gap-2">
                  <p className="text-xs text-muted">{job.shortDescription}</p>
                  <CopyButton value={job.shortDescription} label="Copy short" />
                </div>
              ) : null}
              {job.pinnedComment ? (
                <div className="mt-2 flex items-start justify-between gap-2">
                  <p className="text-xs text-muted">{job.pinnedComment}</p>
                  <CopyButton value={job.pinnedComment} label="Copy pin" />
                </div>
              ) : null}
            </article>
          ))}
        </div>

        <div className="space-y-3">
          <div className="rounded-2xl border border-line bg-panel/80 p-4">
            <p className="text-sm font-semibold">X drafts</p>
            <p className="text-xs text-muted">Copy or open a compose window. Nothing is posted for you.</p>
            {(data?.drafts ?? []).filter((draft) => draft.threadHook).map((draft) => (
              <article key={draft.id} className="mt-3 space-y-2 border-t border-line pt-3">
                <p className="text-sm">{draft.threadHook}</p>
                <div className="flex gap-2">
                  <CopyButton value={draft.threadHook} label="Copy hook" />
                  <a className="text-xs text-lime underline" href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(draft.threadHook)}`} target="_blank" rel="noreferrer">
                    Open in X
                  </a>
                </div>
                {draft.replies.map((reply) => (
                  <div key={reply.label} className="rounded-lg border border-line p-2">
                    <p className="text-[11px] uppercase tracking-[0.14em] text-muted">{reply.label}</p>
                    <p className="mt-1 text-xs">{reply.text}</p>
                    <div className="mt-2 flex gap-2">
                      <CopyButton value={reply.text} />
                      <a className="text-xs text-lime underline" href={reply.intentUrl} target="_blank" rel="noreferrer">Open in X</a>
                    </div>
                  </div>
                ))}
              </article>
            ))}
          </div>

          <div className="rounded-2xl border border-line bg-panel/80 p-4">
            <p className="text-sm font-semibold">A/B watchdog</p>
            <div className="mt-2 flex gap-2">
              <Input aria-label="Published Rumble URL" placeholder="https://rumble.com/v..." value={videoUrl} onChange={(event) => setVideoUrl(event.target.value)} />
              <Button type="button" variant="outline" onClick={() => void registerVideo()} disabled={busy || !videoUrl}>
                Watch
              </Button>
            </div>
            <ul className="mt-3 space-y-2">
              {(data?.tracked ?? []).map((video) => (
                <li key={video.id} className="text-xs text-muted">
                  <span className="text-ink">{video.status}</span> · {video.views}/{video.viewThreshold} views · {video.title || video.url}
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-line bg-panel/80 p-4">
            <p className="text-sm font-semibold">Homepage patterns</p>
            {(data?.patterns ?? []).length === 0 ? <p className="mt-2 text-xs text-muted">No small-channel patterns stored yet.</p> : null}
            {(data?.patterns ?? []).map((pattern) => (
              <p key={pattern.id} className="mt-2 text-xs text-muted">
                <span className="text-ink">{pattern.title}</span> · {pattern.durationText || "duration unknown"} · {pattern.framing}
              </p>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
