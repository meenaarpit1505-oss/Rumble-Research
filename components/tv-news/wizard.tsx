"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Player } from "@remotion/player";
import { Clapperboard, Loader2 } from "lucide-react";
import { SiteNav } from "@/components/site-nav";
import { Button } from "@/components/ui/button";
import { BRANDS, STUDIO_PRESETS, type StudioPresetId } from "@/lib/tv-news/brand";
import { SHOT_TYPES, type ShotType, type TvNewsTimeline } from "@/lib/tv-news/schema";
import { HeartlandReport } from "@/remotion/HeartlandReport";

type Job = { step: string; status: string; progress: number; note: string | null; error: string | null };
type Show = {
  id: string;
  projectId: string;
  title: string;
  preset: StudioPresetId;
  anchorName: string;
  topic: string;
  script: string;
  voiceKind: string;
  timeline: TvNewsTimeline;
  riskScore: number | null;
  riskDetail: string | null;
  riskBlocked: boolean;
  notices: string[];
  outputs: {
    landscapeUrl: string | null;
    shortUrl: string | null;
    thumbnailUrl: string | null;
    srtUrl: string | null;
  };
  jobs: Job[];
  v2: {
    claims: Array<{ kind: string; text: string; verified: boolean; url: string; snippet: string }>;
    titles: Array<{ text: string; score: number; reasons: string[] }>;
    thumbnailScores: Array<{ id: string; headline: string; score: number; reasons: string[] }>;
    shorts: Array<{ path: string; title: string; description: string; tags: string[]; hook: string }>;
    baked: string[];
    schedule: { when?: string; ist?: string; et?: string; status?: string; rumbleUrl?: string } | null;
  } | null;
};

const STEPS = ["Topic", "Script", "Voice", "Studio & avatar", "Timeline", "Render", "Thumbnail & title", "Shorts", "Review & schedule"];

function previewSrc(src: string | null | undefined): string {
  if (!src) return "/tv-news/anchor.svg";
  if (src.startsWith("/") || src.startsWith("http")) return src;
  const name = src.split(/[/\\]/).pop();
  return name ? `/api/media/${encodeURIComponent(name)}` : "/tv-news/anchor.svg";
}

export function TvNewsWizard({ onOpenClassic }: { onOpenClassic: () => void }) {
  const [step, setStep] = useState(0);
  const [show, setShow] = useState<Show | null>(null);
  const [topic, setTopic] = useState("");
  const [script, setScript] = useState("");
  const [sources, setSources] = useState("");
  const [preset, setPreset] = useState<StudioPresetId>("heartland-prime");
  const [anchorName, setAnchorName] = useState("Arpit Meena");
  const [notices, setNotices] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [shotId, setShotId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<Array<{ provider: string; downloadUrl: string; previewUrl: string; license: string; author: string; sourceUrl: string; attribution: string; requiresCredit: boolean; keywords: string; score: number; reasons: string[] }>>([]);
  const [searchAgain, setSearchAgain] = useState("");
  const [costNote, setCostNote] = useState<string | null>(null);
  const [slot, setSlot] = useState<{ ist: string; et: string; utc: string; reason: string } | null>(null);
  const [pickedTitle, setPickedTitle] = useState("");
  const [pickedThumb, setPickedThumb] = useState(0);
  const [scheduleNote, setScheduleNote] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);
  const [styleChoice, setStyleChoice] = useState<"realistic" | "anime">("realistic");
  const [animatorChoice, setAnimatorChoice] = useState("auto");
  const [latentPost, setLatentPost] = useState(false);

  const loadCapabilities = useCallback(async () => {
    const res = await fetch("/api/video/tv-news/capabilities", { cache: "no-store" });
    if (!res.ok) return;
    const body = (await res.json()) as { notices?: string[] };
    setNotices(body.notices ?? []);
  }, []);

  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  useEffect(() => {
    if (!show) return;
    setStyleChoice(show.timeline.avatar.style || "realistic");
    setAnimatorChoice(show.timeline.animatorRequest || "auto");
    setLatentPost(Boolean(show.timeline.latentsyncPost));
  }, [show]);

  const renderJob = show?.jobs.find((job) => job.step === "render") ?? null;
  const rendering = renderJob?.status === "running";

  useEffect(() => {
    if (!show?.id || step !== 5) return;
    if (renderJob?.status === "done" || renderJob?.status === "failed") return;
    const timer = window.setInterval(async () => {
      const res = await fetch(`/api/video/tv-news/${show.id}`, { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as { show?: Show };
      if (body.show) setShow(body.show);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [show?.id, step, renderJob?.status]);

  async function createOrUpdate(action: "direct" | "save") {
    setBusy(action);
    setError(null);
    try {
      let current = show;
      if (!current) {
        const created = await fetch("/api/video/tv-news", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: topic.trim() || "Heartland Report",
            topic,
            script,
            preset,
            anchorName,
            sources: sources.split(/\s+/).filter((item) => item.startsWith("http")),
          }),
        });
        const body = (await created.json()) as { show?: Show; error?: string };
        if (!created.ok || !body.show) throw new Error(body.error || "Could not open a show.");
        current = body.show;
        setShow(current);
      }
      if (action === "direct") {
        const res = await fetch(`/api/video/tv-news/${current.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "direct",
            topic,
            script,
            preset,
            anchorName,
            style: styleChoice,
            animatorRequest: animatorChoice,
            sources: sources.split(/\s+/).filter((item) => item.startsWith("http")),
          }),
        });
        const body = (await res.json()) as { show?: Show; error?: string };
        if (!res.ok || !body.show) throw new Error(body.error || "Could not direct the script.");
        setShow(body.show);
        setScript(body.show.script);
      }
      setStep(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the script.");
    } finally {
      setBusy(null);
    }
  }

  async function assist() {
    setBusy("assist");
    setError(null);
    try {
      let current = show;
      if (!current) {
        const created = await fetch("/api/video/tv-news", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: topic.trim() || "Heartland Report",
            topic,
            script,
            preset,
            anchorName,
            sources: sources.split(/\s+/).filter((item) => item.startsWith("http")),
          }),
        });
        const createdBody = (await created.json()) as { show?: Show; error?: string };
        if (!created.ok || !createdBody.show) throw new Error(createdBody.error || "Could not open a show.");
        current = createdBody.show;
        setShow(current);
      }
      const res = await fetch(`/api/video/tv-news/${current.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "assist",
          topic,
          script,
          sources: sources.split(/\s+/).filter((item) => item.startsWith("http")),
        }),
      });
      const body = (await res.json()) as { assist?: { script: string; note: string }; error?: string };
      if (!res.ok || !body.assist) throw new Error(body.error || "Script assist failed.");
      setScript(body.assist.script);
      setMessage(body.assist.note);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Script assist failed.");
    } finally {
      setBusy(null);
    }
  }

  async function oneClick() {
    setBusy("topic");
    setError(null);
    try {
      let current = show;
      if (!current) {
        const created = await fetch("/api/video/tv-news", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: topic.trim() || "Heartland Report",
            topic,
            script,
            preset,
            anchorName,
            sources: sources.split(/\s+/).filter((item) => item.startsWith("http")),
          }),
        });
        const createdBody = (await created.json()) as { show?: Show; error?: string };
        if (!created.ok || !createdBody.show) throw new Error(createdBody.error || "Could not open a show.");
        current = createdBody.show;
        setShow(current);
      }
      const res = await fetch(`/api/video/tv-news/${current.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "topic-script",
          topic,
          sources: sources.split(/\s+/).filter((item) => item.startsWith("http")),
          neutral: true,
        }),
      });
      const body = (await res.json()) as { show?: Show; draft?: { script: string; notices: string[]; wordCount: number }; error?: string };
      if (!res.ok || !body.show || !body.draft) throw new Error(body.error || "Topic to script failed.");
      setShow(body.show);
      setScript(body.draft.script);
      setMessage(`${body.draft.wordCount} words. ${body.draft.notices.join(" ")}`);
      setStep(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Topic to script failed.");
    } finally {
      setBusy(null);
    }
  }

  async function savePreset() {
    if (!show) return;
    setBusy("preset");
    const res = await fetch(`/api/video/tv-news/${show.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "direct", script: script || show.script, preset, anchorName, topic }),
    });
    const body = (await res.json()) as { show?: Show; error?: string };
    if (!res.ok || !body.show) setError(body.error || "Could not apply the studio.");
    else {
      setShow(body.show);
      setStep(4);
    }
    setBusy(null);
  }

  async function upload(kind: "avatar" | "voice" | "still", file: File, targetShot?: string) {
    if (!show) return;
    setBusy(kind);
    setError(null);
    const form = new FormData();
    form.set("kind", kind);
    form.set("file", file);
    if (targetShot) form.set("shotId", targetShot);
    const res = await fetch(`/api/video/tv-news/${show.id}/upload`, { method: "POST", body: form });
    const body = (await res.json()) as { show?: Show; note?: string; error?: string };
    if (!res.ok || !body.show) setError(body.error || "Upload failed.");
    else {
      setShow(body.show);
      setMessage(body.note ?? null);
    }
    setBusy(null);
  }

  async function patchShot(payload: Record<string, unknown>) {
    if (!show) return;
    const res = await fetch(`/api/video/tv-news/${show.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await res.json()) as { show?: Show; error?: string; notices?: string[] };
    if (!res.ok || !body.show) setError(body.error || "Could not edit the timeline.");
    else {
      setShow(body.show);
      if (body.notices?.length) setMessage(body.notices[0]);
    }
  }

  async function renderShow() {
    if (!show) return;
    setBusy("render");
    setError(null);
    setStep(5);
    const res = await fetch("/api/video/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: show.projectId, action: "render" }),
    });
    const body = (await res.json()) as { error?: string };
    if (!res.ok) setError(body.error || "Could not start the render.");
    else setMessage("Render queued. Progress shows the current scene.");
    const refresh = await fetch(`/api/video/tv-news/${show.id}`, { cache: "no-store" });
    const next = (await refresh.json()) as { show?: Show };
    if (next.show) setShow(next.show);
    setBusy(null);
  }

  async function loadCandidates(query?: string) {
    const shot = show?.timeline.shots.find((item) => item.id === shotId) ?? show?.timeline.shots[3];
    if (!show || !shot) return;
    setBusy("broll");
    const res = await fetch(`/api/video/tv-news/${show.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "broll-options", shotId: shot.id, query: query || searchAgain || shot.narration }),
    });
    const body = (await res.json()) as { match?: { hits: typeof candidates; notices: string[] }; error?: string };
    if (!res.ok || !body.match) setError(body.error || "Could not score b-roll.");
    else {
      setCandidates(body.match.hits);
      if (body.match.notices[0]) setMessage(body.match.notices[0]);
    }
    setBusy(null);
  }

  async function recordNarration() {
    if (!show) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const rec = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    rec.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    const file = await new Promise<File>((resolve) => {
      rec.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        resolve(new File([new Blob(chunks, { type: "audio/webm" })], "narration.webm", { type: "audio/webm" }));
      };
      rec.start();
      window.setTimeout(() => rec.stop(), 15000);
    });
    await upload("voice", file);
    setMessage("15 second take uploaded. The worker runs afftdn and loudnorm, then aligns words.");
  }

  async function saveStudio(patch: { allowPaidLipsync?: boolean; allowPaidAnimator?: boolean; latentsyncPost?: boolean; style?: "realistic" | "anime"; animatorRequest?: string }) {
    if (!show) return;
    const res = await fetch(`/api/video/tv-news/${show.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "approve-paid",
        allowPaidLipsync: patch.allowPaidLipsync ?? show.timeline.allowPaidLipsync,
        allowPaidAnimator: patch.allowPaidAnimator ?? show.timeline.allowPaidAnimator,
        latentsyncPost: patch.latentsyncPost ?? latentPost,
        style: patch.style ?? styleChoice,
        animatorRequest: patch.animatorRequest ?? animatorChoice,
        script,
      }),
    });
    const body = (await res.json()) as {
      show?: Show;
      lipsync?: { note: string; usd?: number; provider?: string };
      animator?: { note: string; usd?: number; model?: string; provider?: string };
      voice?: { note: string };
      error?: string;
    };
    if (!res.ok || !body.show) setError(body.error || "Could not save the studio settings.");
    else {
      setShow(body.show);
      const animatorUsd = typeof body.animator?.usd === "number" ? ` About $${body.animator.usd.toFixed(2)}.` : "";
      setCostNote(`${body.animator?.model ? `Model ${body.animator.model}.` : ""} ${body.animator?.note || ""} ${animatorUsd} ${body.lipsync?.note || ""}`.trim());
    }
  }

  async function loadSlot() {
    if (!show) return;
    const res = await fetch(`/api/video/tv-news/${show.id}/schedule`, { cache: "no-store" });
    const body = (await res.json()) as { slot?: { ist: string; et: string; utc: string; reason: string } };
    if (body.slot) setSlot(body.slot);
  }

  async function scheduleUpload() {
    if (!show) return;
    setBusy("schedule");
    const res = await fetch(`/api/video/tv-news/${show.id}/schedule`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        approved,
        title: pickedTitle || show.title,
        when: slot?.utc,
        thumbnailIndex: pickedThumb,
        includeShorts: true,
      }),
    });
    const body = (await res.json()) as { error?: string; notice?: string; needsLogin?: boolean };
    setScheduleNote(body.notice || body.error || "Queued.");
    if (body.needsLogin) setError(body.error || "Log in to Rumble first.");
    setBusy(null);
  }

  const selected = useMemo(
    () => show?.timeline.shots.find((shot) => shot.id === shotId) ?? show?.timeline.shots[3] ?? null,
    [show, shotId],
  );
  const cutout = previewSrc(show?.timeline.avatar.cutoutSrc || show?.timeline.avatar.src);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[1440px] flex-col gap-5 bg-[#071426] px-4 py-6 text-[#f7f1e4] md:px-6">
      <SiteNav />
      <header className="rounded-2xl border border-line bg-panel/90 p-5">
        <div className="mb-2 flex items-center gap-2 text-amber">
          <Clapperboard className="h-5 w-5" />
          <p className="text-xs font-semibold uppercase tracking-[0.22em]">Heartland Report</p>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">TV News Report</h1>
            <p className="mt-1 max-w-3xl text-sm text-muted">
              One script, one avatar, a desk that sits in front of you, and a broadcast package. This is the default template. The classic explainer is still there.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={onOpenClassic}>
            Classic explainer
          </Button>
        </div>
        <ol className="mt-4 flex flex-wrap gap-2">
          {STEPS.map((label, index) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => setStep(index)}
                className={`rounded-full px-3 py-1 text-xs ${step === index ? "bg-[#d4a24c] text-[#071426]" : "border border-[#d4a24c]/40 text-[#c9b89a]"}`}
              >
                {index + 1}. {label}
              </button>
            </li>
          ))}
        </ol>
      </header>

      {notices.length > 0 ? (
        <div className="rounded-2xl border border-amber/40 bg-panel px-4 py-3 text-sm text-amber">
          {notices.map((notice) => (
            <p key={notice}>{notice}</p>
          ))}
        </div>
      ) : null}
      {error ? <p className="rounded-xl border border-rose/40 bg-panel px-4 py-3 text-sm text-rose">{error}</p> : null}
      {message ? <p className="rounded-xl border border-line bg-panel px-4 py-3 text-sm text-muted">{message}</p> : null}

      {step === 0 ? (
        <section className="grid gap-4 rounded-2xl border border-line bg-panel p-5">
          <label className="text-sm">
            Topic
            <input value={topic} onChange={(event) => setTopic(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2" placeholder="What the desk is covering" />
          </label>
          <label className="text-sm">
            Source URLs, one per line or separated by spaces
            <textarea value={sources} onChange={(event) => setSources(event.target.value)} className="mt-1 h-20 w-full rounded-xl border border-line bg-bg px-3 py-2" />
          </label>
          <label className="text-sm">
            Script
            <textarea value={script} onChange={(event) => setScript(event.target.value)} className="mt-1 h-56 w-full rounded-xl border border-line bg-bg px-3 py-2" placeholder="Paste the anchor script, or leave this blank and use script assist with sources." />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void assist()}>
              {busy === "assist" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Script assist
            </Button>
            <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void oneClick()}>
              {busy === "topic" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Topic to script
            </Button>
            <Button type="button" disabled={busy !== null} onClick={() => void createOrUpdate("direct")}>
              {busy === "direct" || busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Direct the show
            </Button>
          </div>
        </section>
      ) : null}

      {step === 1 ? (
        <section className="grid gap-3 rounded-2xl border border-[#d4a24c]/40 bg-[#0d1c33] p-5">
          <h2 className="text-lg font-semibold">Script and source checks</h2>
          <p className="text-sm text-[#c9b89a]">
            Tags you can type: [stress] [point] [brows] [pause] [smile]. They sit on a number, a name, or a bill that is already in the script. The voice and the burned captions drop the brackets.
          </p>
          <div className="max-h-32 overflow-auto rounded-xl border border-[#d4a24c]/30 bg-[#071426] p-3 text-sm leading-6">
            {script.split(/(\[stress\]|\[point\]|\[brows\]|\[pause\]|\[smile\]|UNVERIFIED)/g).map((part, index) =>
              part === "UNVERIFIED" ? (
                <span key={index} className="font-semibold text-rose">
                  UNVERIFIED
                </span>
              ) : part.startsWith("[") ? (
                <span key={index} className="font-semibold text-[#d4a24c]">
                  {part}
                </span>
              ) : (
                <span key={index}>{part}</span>
              ),
            )}
          </div>
          <label className="text-sm">
            Edit the script, including the cue tags
            <textarea value={script} onChange={(event) => setScript(event.target.value)} className="mt-1 h-56 w-full rounded-xl border border-[#d4a24c]/30 bg-[#071426] px-3 py-2" />
          </label>
          <ul className="grid gap-2 text-sm">
            {(show?.v2?.claims ?? []).map((claim) => (
              <li key={`${claim.kind}-${claim.text}`} className={claim.verified ? "text-[#c9b89a]" : "text-rose"}>
                {claim.verified ? "Sourced" : "UNVERIFIED"} {claim.kind}: {claim.text}
                {claim.snippet ? ` — “${claim.snippet}”` : ""} {claim.url}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy !== null} onClick={() => void createOrUpdate("direct")}>
              Direct this script
            </Button>
            <Button type="button" variant="outline" onClick={() => setStep(2)}>
              Voice
            </Button>
          </div>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="grid gap-3 rounded-2xl border border-[#d4a24c]/40 bg-[#0d1c33] p-5">
          <h2 className="text-lg font-semibold">Voice</h2>
          <p className="text-sm text-[#c9b89a]">
            Chatterbox is the free commercial-use default. A sample lives on the Voice page and is not stored in git. ElevenLabs spends credits only when you preview or render with that provider.
          </p>
          <label className="text-sm">
            Provider
            <select
              className="mt-1 w-full rounded-xl border border-[#d4a24c]/30 bg-[#071426] px-3 py-2"
              value={show?.voiceKind || "chatterbox"}
              onChange={(event) => {
                if (!show) return;
                void fetch(`/api/video/tv-news/${show.id}`, {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "save", voiceKind: event.target.value }),
                })
                  .then((res) => res.json())
                  .then((body: { show?: Show }) => {
                    if (body.show) setShow(body.show);
                  });
              }}
            >
              <option value="chatterbox">Chatterbox</option>
              <option value="openvoice">OpenVoice V2</option>
              <option value="elevenlabs">ElevenLabs</option>
              <option value="upload">My recording</option>
              <option value="kokoro">Kokoro</option>
              <option value="edge-tts">edge-tts</option>
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => void recordNarration()}>
              Record 15 seconds
            </Button>
            <label className="text-sm">
              Upload narration
              <input
                className="mt-1 block"
                type="file"
                accept="audio/mpeg,audio/wav,audio/mp4,audio/webm"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void upload("voice", file);
                }}
              />
            </label>
            <a className="self-center text-sm text-[#d4a24c]" href="/voice">
              Voice profile
            </a>
          </div>
          <Button type="button" onClick={() => setStep(3)}>
            Studio and avatar
          </Button>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="grid gap-3 md:grid-cols-3">
          {STUDIO_PRESETS.map((id) => {
            const brand = BRANDS[id];
            return (
              <button
                key={id}
                type="button"
                onClick={() => setPreset(id)}
                className={`rounded-2xl border p-4 text-left ${preset === id ? "border-lime" : "border-line"}`}
                style={{ background: brand.wall, color: brand.ink }}
              >
                <p className="text-lg" style={{ color: brand.gold }}>{brand.label}</p>
                <p className="mt-2 text-sm opacity-80">{brand.description}</p>
              </button>
            );
          })}
          <label className="text-sm text-ink md:col-span-3">
            Anchor name
            <input value={anchorName} onChange={(event) => setAnchorName(event.target.value)} className="mt-1 w-full max-w-md rounded-xl border border-line bg-bg px-3 py-2" />
          </label>
          <Button type="button" disabled={!show || busy !== null} onClick={() => void savePreset()}>
            Use this set
          </Button>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="grid gap-4 rounded-2xl border border-line bg-panel p-5 md:grid-cols-[280px_1fr]">
          <div role="img" aria-label="Anchor cutout preview" className="h-72 w-full rounded-xl bg-bg bg-contain bg-center bg-no-repeat" style={{ backgroundImage: `url("${cutout}")` }} />
          <div className="space-y-3 text-sm">
            <p>Upload a round-cropped PNG or JPG. The desk removes the background when rembg or imgly is installed, otherwise it masks an oval and paints a suit.</p>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void upload("avatar", file);
              }}
            />
            <p>Optional voiceover. If you upload one, its timing is kept and Kokoro is skipped.</p>
            <input
              type="file"
              accept="audio/wav,audio/mpeg,audio/mp4"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void upload("voice", file);
              }}
            />
            <p className="text-sm text-[#c9b89a]">
              Realistic is the default. Anime keeps one cached face for this channel. Hosted motion is an estimate until you approve it. With no key the CPU puppet still blinks, breathes, nods, and lifts a brow.
            </p>
            <label className="block text-sm">
              Style
              <select
                className="mt-1 w-full rounded-xl border border-[#d4a24c]/30 bg-[#071426] px-3 py-2"
                value={styleChoice}
                onChange={(event) => {
                  const style = event.target.value === "anime" ? "anime" : "realistic";
                  setStyleChoice(style);
                  void saveStudio({ style });
                }}
              >
                <option value="realistic">Realistic</option>
                <option value="anime">Anime</option>
              </select>
            </label>
            <label className="block text-sm">
              Animator
              <select
                className="mt-1 w-full rounded-xl border border-[#d4a24c]/30 bg-[#071426] px-3 py-2"
                value={animatorChoice}
                onChange={(event) => {
                  setAnimatorChoice(event.target.value);
                  void saveStudio({ animatorRequest: event.target.value });
                }}
              >
                <option value="auto">Auto</option>
                <option value="replicate">Replicate</option>
                <option value="fal">fal</option>
                <option value="local">Local sidecar</option>
                <option value="puppet">Puppet</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={latentPost}
                onChange={(event) => {
                  setLatentPost(event.target.checked);
                  void saveStudio({ latentsyncPost: event.target.checked });
                }}
              />
              LatentSync post-pass (optional, off by default, still needs paid lip-sync approval)
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => void saveStudio({ allowPaidAnimator: false })}>
                Show animator estimate
              </Button>
              <Button type="button" onClick={() => void saveStudio({ allowPaidAnimator: true })}>
                Approve paid animator
              </Button>
              <Button type="button" variant="outline" onClick={() => void saveStudio({ allowPaidLipsync: false, allowPaidAnimator: false })}>
                Show cost, keep the puppet
              </Button>
              <Button type="button" onClick={() => void saveStudio({ allowPaidLipsync: true })}>
                Approve paid lip-sync
              </Button>
            </div>
            {costNote ? <p className="text-sm text-[#d4a24c]">{costNote}</p> : null}
            <Button type="button" onClick={() => setStep(4)}>Review the timeline</Button>
          </div>
        </section>
      ) : null}

      {step === 4 && show ? (
        <section className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="max-h-[70vh] space-y-2 overflow-auto rounded-2xl border border-line bg-panel p-3">
            {show.timeline.shots.map((shot, index) => (
              <article
                key={shot.id}
                draggable
                onDragStart={() => setShotId(shot.id)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => {
                  const from = show.timeline.shots.findIndex((item) => item.id === shotId);
                  if (from >= 0) void patchShot({ action: "reorder", fromIndex: from, toIndex: index });
                }}
                className={`rounded-xl border p-3 ${selected?.id === shot.id ? "border-lime" : "border-line"}`}
              >
                <button type="button" className="flex w-full items-center justify-between gap-2 text-left" onClick={() => setShotId(shot.id)}>
                  <span className="text-xs uppercase tracking-wide text-amber">{shot.type}</span>
                  <span className="text-xs text-muted">{(shot.durationInFrames / show.timeline.fps).toFixed(1)}s</span>
                </button>
                <p className="mt-1 text-sm">{shot.headline}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={index === 0} onClick={() => void patchShot({ action: "reorder", fromIndex: index, toIndex: index - 1 })}>
                    Up
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={index === show.timeline.shots.length - 1} onClick={() => void patchShot({ action: "reorder", fromIndex: index, toIndex: index + 1 })}>
                    Down
                  </Button>
                </div>
              </article>
            ))}
          </div>
          {selected ? (
            <div className="space-y-3 rounded-2xl border border-line bg-panel p-4">
              <label className="block text-sm">
                Shot
                <select
                  value={selected.type}
                  onChange={(event) => void patchShot({ action: "shot", shotId: selected.id, shotType: event.target.value as ShotType })}
                  className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2"
                >
                  {SHOT_TYPES.map((type) => (
                    <option key={type} value={type}>{type}</option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Lower third
                <input
                  defaultValue={selected.headline}
                  key={`${selected.id}-h`}
                  onBlur={(event) => void patchShot({ action: "shot", shotId: selected.id, headline: event.target.value })}
                  className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2"
                />
              </label>
              <label className="block text-sm">
                Subhead
                <input
                  defaultValue={selected.subhead}
                  key={`${selected.id}-s`}
                  onBlur={(event) => void patchShot({ action: "shot", shotId: selected.id, subhead: event.target.value })}
                  className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2"
                />
              </label>
              <Button type="button" variant="outline" onClick={() => void patchShot({ action: "broll", shotId: selected.id, query: selected.keywords })}>
                Find a still
              </Button>
              <Button type="button" variant="outline" onClick={() => void loadCandidates()}>
                Top 6 matches
              </Button>
              <label className="text-xs text-muted">
                Search again with
                <input value={searchAgain} onChange={(event) => setSearchAgain(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2" />
              </label>
              <div className="grid gap-2">
                {candidates.map((hit) => (
                  <button
                    key={hit.downloadUrl}
                    type="button"
                    className="rounded-xl border border-line px-3 py-2 text-left text-xs"
                    onClick={() =>
                      void patchShot({
                        action: "broll",
                        shotId: selected.id,
                        query: hit.keywords,
                        candidate: hit,
                      })
                    }
                  >
                    Swap · {hit.score} · {hit.provider} · {hit.license} · {hit.author}
                  </button>
                ))}
              </div>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void upload("still", file, selected.id);
                }}
              />
              {selected.visual?.src ? (
                <div role="img" aria-label="Shot still" className="h-36 w-full rounded-xl bg-cover bg-center" style={{ backgroundImage: `url("${previewSrc(selected.visual.src)}")` }} />
              ) : (
                <p className="text-xs text-muted">No still yet. Keywords: {selected.keywords}</p>
              )}
              <Button type="button" onClick={() => void renderShow()}>Render 1080p</Button>
            </div>
          ) : null}
        </section>
      ) : null}

      {step === 5 && show ? (
        <section className="rounded-2xl border border-line bg-panel p-5">
          <p className="text-sm text-muted">{renderJob?.note || "Waiting for the worker."}</p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-bg">
            <div className="h-full bg-lime" style={{ width: `${renderJob?.progress ?? 0}%` }} />
          </div>
          <p className="mt-2 text-xs text-muted">{renderJob?.progress ?? 0}%</p>
          {renderJob?.error ? <p className="mt-2 whitespace-pre-wrap text-sm text-rose">{renderJob.error}</p> : null}
          {show.timeline.motionQa ? (
            <div className={`mt-3 rounded-xl border p-3 text-sm ${show.timeline.motionQa.passed ? "border-lime text-lime" : "border-rose text-rose"}`}>
              <p className="font-semibold">{show.timeline.motionQa.passed ? "Motion QA passed" : "Motion QA failed"}</p>
              <p className="mt-1 whitespace-pre-wrap">{show.timeline.motionQa.report}</p>
            </div>
          ) : null}
          {renderJob?.status === "done" ? (
            <Button type="button" className="mt-4" onClick={() => setStep(6)}>Thumbnail and title</Button>
          ) : (
            <Button type="button" className="mt-4" disabled={busy !== null} onClick={() => void renderShow()}>
              {rendering ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {rendering ? "Rendering" : "Start render"}
            </Button>
          )}
        </section>
      ) : null}

      {step === 6 && show ? (
        <section className="grid gap-3 rounded-2xl border border-[#d4a24c]/40 bg-[#0d1c33] p-5">
          <h2 className="text-lg font-semibold">Thumbnail and title</h2>
          <p className="text-sm text-[#c9b89a]">Scores are explained here. All three thumbnails stay on disk so you can swap later.</p>
          <div className="grid gap-3 md:grid-cols-3">
            {(show.v2?.thumbnailScores ?? []).map((item, index) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setPickedThumb(index)}
                className={`rounded-xl border p-3 text-left ${pickedThumb === index ? "border-[#d4a24c]" : "border-line"}`}
              >
                <p className="font-semibold">{item.headline}</p>
                <p className="text-sm text-[#d4a24c]">{item.score}</p>
                <ul className="mt-2 text-xs text-[#c9b89a]">
                  {item.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </button>
            ))}
          </div>
          <div className="grid gap-2">
            {(show.v2?.titles ?? []).map((item) => (
              <button
                key={item.text}
                type="button"
                onClick={() => setPickedTitle(item.text)}
                className={`rounded-xl border px-3 py-2 text-left text-sm ${pickedTitle === item.text ? "border-[#d4a24c]" : "border-line"}`}
              >
                {item.score} · {item.text}
                <span className="mt-1 block text-xs text-[#c9b89a]">{item.reasons.join(" ")}</span>
              </button>
            ))}
          </div>
          <Button type="button" onClick={() => setStep(7)}>
            Shorts
          </Button>
        </section>
      ) : null}

      {step === 7 && show ? (
        <section className="grid gap-3 rounded-2xl border border-[#d4a24c]/40 bg-[#0d1c33] p-5">
          <h2 className="text-lg font-semibold">Shorts</h2>
          <p className="text-sm text-[#c9b89a]">Three 30 to 60 second cuts when the long video is long enough. Each one has a title, description, and tags.</p>
          {(show.v2?.shorts ?? []).length === 0 ? <p className="text-sm">Render the show to package the shorts.</p> : null}
          {(show.v2?.shorts ?? []).map((short) => (
            <article key={short.path} className="rounded-xl border border-line p-3 text-sm">
              <p className="font-semibold">{short.title}</p>
              <p className="text-[#c9b89a]">{short.hook}</p>
              <p className="mt-1">{short.description}</p>
              <p className="mt-1 text-xs text-[#d4a24c]">{short.tags.join(", ")}</p>
            </article>
          ))}
          <Button type="button" onClick={() => setStep(8)}>
            Review and schedule
          </Button>
        </section>
      ) : null}

      {step === 8 && show ? (
        <section className="grid gap-4">
          <div className="overflow-hidden rounded-2xl border border-line bg-black">
            <Player
              component={HeartlandReport}
              inputProps={{ timeline: show.timeline }}
              durationInFrames={Math.max(30, show.timeline.durationInFrames)}
              fps={show.timeline.fps}
              compositionWidth={show.timeline.width}
              compositionHeight={show.timeline.height}
              style={{ width: "100%", aspectRatio: "16 / 9" }}
              controls
            />
          </div>
          <div className="flex flex-wrap gap-3 text-sm">
            {show.outputs.landscapeUrl ? <a className="text-lime" href={show.outputs.landscapeUrl}>16:9 MP4</a> : <span className="text-muted">16:9 not ready</span>}
            {show.outputs.shortUrl ? <a className="text-lime" href={show.outputs.shortUrl}>9:16 short</a> : null}
            {show.outputs.thumbnailUrl ? <a className="text-lime" href={show.outputs.thumbnailUrl}>Thumbnail</a> : null}
            {show.outputs.srtUrl ? <a className="text-lime" href={show.outputs.srtUrl}>SRT</a> : null}
          </div>
          <p className="text-sm">
            Risk score: {show.riskScore ?? "not scored yet"}. {show.riskBlocked ? "Upload is blocked until the score is 60 or higher." : "The score clears the gate."} {show.riskDetail}
          </p>
          <p className="text-sm text-[#c9b89a]">Baked into the file: {(show.v2?.baked ?? []).join(", ") || "render to see captions, data cards, and transitions."}</p>
          <div className="rounded-2xl border border-[#d4a24c]/40 bg-[#0d1c33] p-4">
            <h2 className="text-lg font-semibold">Review and schedule</h2>
            <p className="mt-1 text-sm">{pickedTitle || show.title}</p>
            <p className="mt-2 text-sm text-[#c9b89a]">{slot ? `${slot.ist} · ${slot.et}. ${slot.reason}` : "Load the suggested time. The default is Tuesday to Thursday at 8:30 PM IST."}</p>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={approved} onChange={(event) => setApproved(event.target.checked)} />
              Approve and schedule
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => void loadSlot()}>
                Best time
              </Button>
              <Button type="button" disabled={!approved || busy !== null} onClick={() => void scheduleUpload()}>
                Queue the upload
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void fetch("/api/video/tv-news/rumble-login", { method: "POST" })
                    .then((res) => res.json())
                    .then((body: { notice?: string }) => setScheduleNote(body.notice || "Login started."));
                }}
              >
                Log in to Rumble
              </Button>
            </div>
            {scheduleNote ? <p className="mt-2 text-sm">{scheduleNote}</p> : null}
          </div>
        </section>
      ) : null}
    </main>
  );
}
