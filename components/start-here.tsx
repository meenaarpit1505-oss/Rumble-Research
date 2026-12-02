"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { SiteNav } from "@/components/site-nav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Niche = { id: string; keyword: string; opportunityScore: number; category: string; cpmTier: string };
type Job = {
  id: string;
  status: string;
  progress: number;
  videoUrl: string | null;
  shortUrl: string | null;
  thumbnailUrl: string | null;
  shortDescription: string | null;
  error: string | null;
};

export function StartHere() {
  const [step, setStep] = useState(1);
  const [niches, setNiches] = useState<Niche[]>([]);
  const [keyword, setKeyword] = useState("");
  const [channelId, setChannelId] = useState("");
  const [channels, setChannels] = useState<Array<{ id: string; name: string }>>([]);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [rpm, setRpm] = useState("8");
  const [script, setScript] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [thumb, setThumb] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [published, setPublished] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/niches?sort=score&limit=8")
      .then((response) => response.json())
      .then((body: { niches?: Niche[] }) => setNiches(body.niches ?? []))
      .catch(() => setNiches([]));
    fetch("/api/channels")
      .then((response) => response.json())
      .then((body: { channels?: Array<{ id: string; name: string }> }) => setChannels(body.channels ?? []))
      .catch(() => setChannels([]));
  }, []);

  async function loadScript(nextKeyword: string) {
    setKeyword(nextKeyword);
    setError(null);
    const response = await fetch("/api/package", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "script", keyword: nextKeyword }),
    });
    const body = (await response.json()) as { text?: string; description?: string; tags?: string[]; error?: string };
    if (!response.ok) throw new Error(body.error || "Could not write the script.");
    setScript(body.text ?? "");
    setDescription(body.description ?? "");
    setTags(body.tags ?? []);
    setStep(3);
  }

  async function makeChannel() {
    setError(null);
    const response = await fetch("/api/package", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "channel",
        name,
        slug: slug || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        keywords: keyword.split(/\s+/).slice(0, 4),
        estimatedRpm: Number(rpm) || 0,
      }),
    });
    const body = (await response.json()) as { channel?: { id: string }; error?: string };
    if (!response.ok || !body.channel) throw new Error(body.error || "Could not create the channel.");
    setChannelId(body.channel.id);
    setStep(3);
  }

  async function makeThumb() {
    const response = await fetch("/api/package", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "thumbnail", keyword, title: script.split("\n")[0] || keyword }),
    });
    const body = (await response.json()) as { url?: string; error?: string };
    if (!response.ok || !body.url) throw new Error(body.error || "Could not make the thumbnail.");
    setThumb(body.url);
  }

  async function render() {
    setError(null);
    const response = await fetch("/api/package", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "render", keyword, channelId, script }),
    });
    const body = (await response.json()) as { jobId?: string; error?: string };
    if (!response.ok || !body.jobId) throw new Error(body.error || "Could not start the render.");
    setStep(5);
    const started = body.jobId;
    const timer = window.setInterval(async () => {
      const growth = await fetch(`/api/growth?channelId=${channelId}`).then((item) => item.json()) as { jobs?: Job[] };
      const found = growth.jobs?.find((item) => item.id === started);
      if (!found) return;
      setJob(found);
      if (found.status === "completed" || found.status === "failed") window.clearInterval(timer);
    }, 2000);
  }

  async function track() {
    const response = await fetch("/api/package", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "track", channelId, url: published, title: keyword, variantBTitle: `${keyword} cut 2` }),
    });
    const body = (await response.json()) as { error?: string };
    if (!response.ok) throw new Error(body.error || "Could not register the video.");
    setMessage("Registered. The watchdog checks views every 30 minutes.");
    setStep(6);
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-6">
      <SiteNav />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div>
        <Link href="/" className="text-xs uppercase tracking-[0.18em] text-lime">Rumble Radar</Link>
        <h1 className="mt-2 text-3xl font-semibold">Start here</h1>
        <p className="mt-2 text-sm text-muted">Pick a niche, name the channel, edit the words, then download the files. Nothing posts itself.</p>
      </div>
      <ol className="flex flex-wrap gap-2 text-xs text-muted">
        {["Niche", "Channel", "Script", "Package", "Render", "Track"].map((label, index) => (
          <li key={label} className={step === index + 1 ? "text-lime" : ""}>{index + 1}. {label}</li>
        ))}
      </ol>
      {error ? <p className="rounded-xl border border-rose/40 bg-rose/10 px-3 py-2 text-sm text-rose">{error}</p> : null}

      {step === 1 ? (
        <section className="space-y-3">
          {niches.length === 0 ? <p className="text-sm text-muted">No scored niches yet. Run the pipeline from the desk, or type a topic below.</p> : null}
          {niches.map((niche) => (
            <button key={niche.id} type="button" className="block w-full rounded-2xl border border-line bg-panel/80 p-4 text-left" onClick={() => void loadScript(niche.keyword).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not write the script."))}>
              <span className="font-mono text-lime">{Math.round(niche.opportunityScore)}</span> {niche.keyword}
              <span className="mt-1 block text-xs text-muted">{niche.category} · {niche.cpmTier}</span>
            </button>
          ))}
          <div className="flex gap-2">
            <Input aria-label="Topic" placeholder="Type a topic" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
            <Button type="button" onClick={() => void loadScript(keyword).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not write the script."))} disabled={!keyword}>Use this topic</Button>
          </div>
        </section>
      ) : null}

      {step === 2 || (step === 3 && !channelId) ? (
        <section className="space-y-3 rounded-2xl border border-line p-4">
          <p className="text-sm">Channel for {keyword}</p>
          {channels.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {channels.map((channel) => (
                <button key={channel.id} type="button" className="rounded-full border border-line px-3 py-1 text-sm" onClick={() => { setChannelId(channel.id); setStep(3); }}>
                  Use {channel.name}
                </button>
              ))}
            </div>
          ) : null}
          {channels.length >= 3 ? <p className="text-xs text-muted">Three channels is the maximum. Pick one of the channels above.</p> : null}
          <Input aria-label="Channel name" placeholder="Channel name" value={name} onChange={(event) => setName(event.target.value)} />
          <Input aria-label="Channel slug" placeholder="short-name" value={slug} onChange={(event) => setSlug(event.target.value)} />
          <Input aria-label="Estimated RPM" type="number" value={rpm} onChange={(event) => setRpm(event.target.value)} />
          <Button type="button" onClick={() => void makeChannel().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not create the channel."))} disabled={!name}>Create channel</Button>
        </section>
      ) : null}

      {step >= 3 && channelId ? (
        <section className="space-y-3">
          <label className="text-sm" htmlFor="script">Script. Edit it before you render.</label>
          <textarea id="script" className="min-h-56 w-full rounded-xl border border-line bg-bg/70 p-3 text-sm" value={script} onChange={(event) => setScript(event.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => void makeThumb().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not make the thumbnail."))}>Make thumbnail</Button>
            <Button type="button" onClick={() => void render().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not start the render."))}>Render video and Short</Button>
          </div>
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={thumb} alt="Thumbnail preview" className="w-full max-w-xl rounded-xl" />
          ) : null}
          <div className="rounded-xl border border-line p-3 text-sm">
            <p>{description}</p>
            <p className="mt-2 text-xs text-muted">{tags.join(", ")}</p>
            <div className="mt-2 flex gap-2">
              <CopyButton value={description} label="Copy description" />
              <CopyButton value={tags.join(", ")} label="Copy tags" />
            </div>
          </div>
        </section>
      ) : null}

      {job ? (
        <section className="space-y-3 rounded-2xl border border-line p-4">
          <p className="text-sm">{job.status} · {job.progress}%</p>
          {job.error ? <p className="text-sm text-rose">{job.error}</p> : null}
          <div className="flex flex-wrap gap-3 text-sm">
            {job.videoUrl ? <a className="text-lime underline" href={job.videoUrl} download>Download video</a> : null}
            {job.shortUrl ? <a className="text-lime underline" href={job.shortUrl} download>Download Short</a> : null}
            {job.thumbnailUrl ? <a className="text-lime underline" href={job.thumbnailUrl} download>Download thumbnail</a> : null}
          </div>
          {job.videoUrl ? <video src={job.videoUrl} controls className="w-full rounded-lg" /> : null}
          {job.status === "completed" ? (
            <div className="flex gap-2">
              <Input aria-label="Published URL" placeholder="Paste the Rumble URL after you upload" value={published} onChange={(event) => setPublished(event.target.value)} />
              <Button type="button" variant="outline" onClick={() => void track().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Could not register the video."))}>Track A/B</Button>
            </div>
          ) : null}
          {message ? <p className="text-sm text-lime">{message}</p> : null}
        </section>
      ) : null}
      </div>
    </main>
  );
}
