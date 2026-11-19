"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { CopyButton } from "@/components/copy-button";
import { formatCompact, formatRatio, safeHttpUrl, titleCase } from "@/lib/utils";

type Video = {
  id: string;
  title: string;
  url: string;
  thumbnail: string | null;
  views: number;
  viewsText: string | null;
  uploadText: string | null;
  channelName: string | null;
  channelUrl: string | null;
  subscribers: number | null;
  outlierRatio: number | null;
  isLast24h: boolean;
  position: number;
};

type Breakdown = {
  velocity: number;
  outlier: number;
  cpm: number;
  saturation: number;
  weights: { velocity: number; outlier: number; cpm: number; saturation: number };
  cpmMultiplier: number;
  appliedTier: string;
  raw: number;
  nudge: number;
  final: number;
  smallChannelWins: number;
};

type NicheDetail = {
  id: string;
  keyword: string;
  category: string;
  cpmTier: string;
  cpmMultiplier: number;
  opportunityScore: number;
  velocity: number;
  saturation24h: number;
  avgViews: number;
  medianViews: number;
  maxOutlierRatio: number;
  avgOutlierRatio: number;
  smallChannelWins: number;
  reasoning: string;
  titles: string[];
  thumbnailBrief: string | null;
  variants: { a: { title: string; thumbnailBrief: string }; b: { title: string; thumbnailBrief: string } } | null;
  scoreBreakdown: Breakdown | null;
  videos: Video[];
  runTrigger: string;
};

export function NicheDrawer({
  nicheId,
  onOpenChange,
}: {
  nicheId: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [niche, setNiche] = useState<NicheDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!nicheId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNiche(null);
    fetch(`/api/niches/${nicheId}`)
      .then(async (response) => {
        const body = (await response.json()) as { niche?: NicheDetail; error?: string };
        if (!response.ok) throw new Error(body.error || "Could not load this niche.");
        return body.niche as NicheDetail;
      })
      .then((detail) => {
        if (!cancelled) setNiche(detail);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not load this niche.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [nicheId]);

  return (
    <Sheet
      open={Boolean(nicheId)}
      onOpenChange={onOpenChange}
      title={niche ? titleCase(niche.keyword) : "Niche detail"}
      description={niche ? `${niche.category} · ${niche.cpmTier} CPM ${niche.cpmMultiplier.toFixed(1)}x` : "Competing videos, score math, and packaging."}
    >
      {loading ? <p className="text-sm text-muted">Loading the supply scan…</p> : null}
      {error ? (
        <p className="rounded-xl border border-rose/40 bg-rose/10 px-3 py-2 text-sm text-rose">{error}</p>
      ) : null}
      {niche ? <Detail niche={niche} /> : null}
    </Sheet>
  );
}

function Detail({ niche }: { niche: NicheDetail }) {
  const breakdown = niche.scoreBreakdown;
  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="font-mono text-5xl font-semibold text-lime">{Math.round(niche.opportunityScore)}</p>
          <p className="text-xs uppercase tracking-[0.16em] text-muted">Opportunity score</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {niche.runTrigger === "seed" ? <Badge>Sample supply</Badge> : null}
          <Badge>{niche.saturation24h} in 24h</Badge>
          <Badge>{formatRatio(niche.maxOutlierRatio)} peak</Badge>
        </div>
      </div>

      <section>
        <h3 className="mb-2 text-xs uppercase tracking-[0.16em] text-muted">Why this scored</h3>
        <p className="text-sm leading-6 text-ink">{niche.reasoning}</p>
      </section>

      {breakdown ? (
        <section className="space-y-2">
          <h3 className="text-xs uppercase tracking-[0.16em] text-muted">Score breakdown</h3>
          <Bar label="Velocity" value={breakdown.velocity} weight={breakdown.weights.velocity} />
          <Bar label="Outlier" value={breakdown.outlier} weight={breakdown.weights.outlier} />
          <Bar label="CPM" value={breakdown.cpm} weight={breakdown.weights.cpm} />
          <Bar label="Open supply" value={breakdown.saturation} weight={breakdown.weights.saturation} />
          <p className="text-xs text-muted">
            Raw {breakdown.raw} times a {breakdown.nudge} CPM nudge. Small-channel wins: {niche.smallChannelWins}.
            Average views {formatCompact(niche.avgViews)}, median {formatCompact(niche.medianViews)}, average outlier{" "}
            {formatRatio(niche.avgOutlierRatio)}.
          </p>
        </section>
      ) : null}

      {niche.variants ? (
        <section className="grid gap-3 md:grid-cols-2">
          {(["a", "b"] as const).map((key) => (
            <div key={key} className="rounded-xl border border-line p-3">
              <p className="text-xs uppercase tracking-[0.16em] text-muted">Variant {key.toUpperCase()}</p>
              <p className="mt-2 text-sm font-medium">{niche.variants?.[key].title}</p>
              <p className="mt-2 text-xs leading-5 text-muted">{niche.variants?.[key].thumbnailBrief}</p>
              <div className="mt-2">
                <CopyButton value={`${niche.variants?.[key].title}\n${niche.variants?.[key].thumbnailBrief}`} label="Copy variant" />
              </div>
            </div>
          ))}
        </section>
      ) : null}

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-xs uppercase tracking-[0.16em] text-muted">Titles</h3>
          {niche.titles.length > 0 ? <CopyButton value={niche.titles.join("\n")} label="Copy all" /> : null}
        </div>
        {niche.titles.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-3 py-3 text-sm text-muted">
            Titles are written only when the score is above the title gate and OPENAI_API_KEY is set. This niche does not have any yet.
          </p>
        ) : (
          <ul className="space-y-2">
            {niche.titles.map((title) => (
              <li key={title} className="flex items-start justify-between gap-3 rounded-xl border border-line bg-bg/40 px-3 py-2">
                <span className="text-sm">{title}</span>
                <CopyButton value={title} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-xs uppercase tracking-[0.16em] text-muted">Thumbnail brief</h3>
          {niche.thumbnailBrief ? <CopyButton value={niche.thumbnailBrief} /> : null}
        </div>
        <p className="text-sm leading-6 text-ink">
          {niche.thumbnailBrief || "No brief yet. It is generated with the titles on a scored run."}
        </p>
      </section>

      <section className="space-y-3">
        <h3 className="text-xs uppercase tracking-[0.16em] text-muted">Competing Rumble videos</h3>
        {niche.videos.length === 0 ? (
          <p className="text-sm text-muted">The search returned no videos. That is an empty shelf, not a proven breakout.</p>
        ) : (
          niche.videos.map((video) => <VideoRow key={video.id} video={video} />)
        )}
      </section>
    </div>
  );
}

function Bar({ label, value, weight }: { label: string; value: number; weight: number }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs text-muted">
        <span>{label}</span>
        <span className="font-mono">
          {Math.round(value)} · {Math.round(weight * 100)}%
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-bg">
        <div className="h-full rounded-full bg-lime" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </div>
    </div>
  );
}

function VideoRow({ video }: { video: Video }) {
  const url = safeHttpUrl(video.url);
  const thumb = safeHttpUrl(video.thumbnail);
  const channel = safeHttpUrl(video.channelUrl);
  return (
    <article className="grid grid-cols-[72px_1fr] gap-3 rounded-xl border border-line bg-bg/40 p-2">
      <div className="h-14 overflow-hidden rounded-lg bg-panel-2">
        {thumb ? (
          // Thumbnails are remote and the host changes per Rumble CDN, so they stay as plain images.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumb} alt="" className="h-full w-full object-cover" />
        ) : null}
      </div>
      <div className="min-w-0">
        <div className="flex items-start justify-between gap-2">
          {url ? (
            <a href={url} target="_blank" rel="noreferrer" className="line-clamp-2 text-sm font-medium hover:text-lime">
              {video.title}
            </a>
          ) : (
            <p className="line-clamp-2 text-sm font-medium">{video.title}</p>
          )}
          {url ? <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" /> : null}
        </div>
        <p className="mt-1 text-xs text-muted">
          {formatCompact(video.views)} views
          {video.uploadText ? ` · ${video.uploadText}` : ""}
          {video.isLast24h ? " · last 24h" : ""}
        </p>
        <p className="text-xs text-muted">
          {channel ? (
            <a href={channel} target="_blank" rel="noreferrer" className="hover:text-ink">
              {video.channelName || "Channel"}
            </a>
          ) : (
            video.channelName || "Unknown channel"
          )}
          {video.subscribers !== null ? ` · ${formatCompact(video.subscribers)} audience` : " · audience unknown"}
          {video.outlierRatio !== null ? ` · ${formatRatio(video.outlierRatio)} outlier` : ""}
        </p>
      </div>
    </article>
  );
}
