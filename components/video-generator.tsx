"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Player } from "@remotion/player";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clapperboard,
  Code2,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Send,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Wand2,
  ShieldAlert,
} from "lucide-react";
import { SiteNav } from "@/components/site-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ExplainerVideo } from "@/remotion/ExplainerVideo";
import type {
  VideoAssetDTO,
  VideoJobDTO,
  VideoJobStep,
  VideoProjectDTO,
} from "@/lib/video/store";
import {
  defaultKenBurnsForIndex,
  framesToSeconds,
  normalizePipCorner,
  normalizeTimeline,
  recomputeSceneFrames,
  secondsToFrames,
  TimelineSchema,
  type AvatarLayout,
  type PipCorner,
  type PipShape,
  type Timeline,
  type TimelineScene,
} from "@/lib/video/timeline";

const STEP_META: Array<{ step: VideoJobStep; number: number; label: string }> = [
  { step: "storyboard", number: 1, label: "1. Storyboarding Script" },
  { step: "voice", number: 2, label: "2. Generating Voice & Word Timestamps" },
  { step: "avatar", number: 3, label: "3. Syncing Avatar" },
  { step: "render", number: 4, label: "4. Rendering 1080p MP4" },
];

const QUICK_PROMPTS = [
  "Avatar big in the intro & outro, bottom-right circle PiP in between",
  "Move PiP to bottom-left with rounded corners",
  "Make scene 2 Hero layout and increase PiP size",
  "Turn captions on and target a 60-second pacing",
];

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

export function VideoGeneratorWorkspace({ onOpenTvNews }: { onOpenTvNews?: () => void } = {}) {
  const [projects, setProjects] = useState<VideoProjectDTO[]>([]);
  const [project, setProject] = useState<VideoProjectDTO | null>(null);
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [scriptDraft, setScriptDraft] = useState("");
  const [chatInput, setChatInput] = useState("");
  const [showScriptBox, setShowScriptBox] = useState(false);
  const [editorMode, setEditorMode] = useState<"visual" | "json">("visual");
  const [rawJson, setRawJson] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [chromaColor, setChromaColor] = useState("#00ff00");

  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const bgInputRef = useRef<HTMLInputElement | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const applyProject = useCallback((next: VideoProjectDTO) => {
    setProject(next);
    setTimeline(next.timeline);
    setScriptDraft(next.script);
    setRawJson(JSON.stringify(next.timeline, null, 2));
    setJsonError(null);
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === next.id);
      if (!exists) return [next, ...prev];
      return prev.map((p) => (p.id === next.id ? next : p));
    });
  }, []);

  const loadInitialProjects = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/video/projects", { cache: "no-store" });
      const body = (await res.json()) as {
        projects?: VideoProjectDTO[];
        current?: VideoProjectDTO | null;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Could not load video projects.");
      const explainers = (body.projects ?? []).filter((item) => item.status !== "tv-news");
      setProjects(explainers);
      const current =
        body.current && body.current.status !== "tv-news" ? body.current : (explainers[0] ?? null);
      if (current) {
        applyProject(current);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load video workspace.");
    } finally {
      setLoading(false);
    }
  }, [applyProject]);

  useEffect(() => {
    void loadInitialProjects();
  }, [loadInitialProjects]);

  // Poll job status when any job is running
  const hasRunningJob = useMemo(
    () => project?.jobs.some((j) => j.status === "running") ?? false,
    [project?.jobs],
  );

  useEffect(() => {
    if (!project?.id || !hasRunningJob) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/video/jobs?projectId=${encodeURIComponent(project.id)}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const body = (await res.json()) as { project?: VideoProjectDTO };
        if (body.project) {
          applyProject(body.project);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [project?.id, hasRunningJob, applyProject]);

  async function handleLoadDemo() {
    setBusyAction("demo");
    setError(null);
    setToastMessage(null);
    try {
      const res = await fetch("/api/video/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "demo" }),
      });
      const body = (await res.json()) as { project?: VideoProjectDTO; error?: string };
      if (!res.ok || !body.project) {
        throw new Error(body.error || "Could not load demo project.");
      }
      applyProject(body.project);
      setToastMessage("Demo project loaded! Live preview and local 1080p MP4 export are ready.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load demo project.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateProject() {
    setBusyAction("new");
    setError(null);
    try {
      const res = await fetch("/api/video/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          title: `Explainer Project #${projects.length + 1}`,
        }),
      });
      const body = (await res.json()) as { project?: VideoProjectDTO; error?: string };
      if (!res.ok || !body.project) {
        throw new Error(body.error || "Could not create project.");
      }
      applyProject(body.project);
      setShowScriptBox(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create project.");
    } finally {
      setBusyAction(null);
    }
  }

  async function saveTimelineToServer(nextTimeline: Timeline, nextTitle?: string) {
    if (!project) return;
    const normalized = normalizeTimeline(nextTimeline);
    setTimeline(normalized);
    setRawJson(JSON.stringify(normalized, null, 2));
    setJsonError(null);

    try {
      const res = await fetch(`/api/video/projects/${encodeURIComponent(project.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          timeline: normalized,
          ...(nextTitle ? { title: nextTitle } : {}),
        }),
      });
      const body = (await res.json()) as { project?: VideoProjectDTO };
      if (res.ok && body.project) {
        setProject(body.project);
      }
    } catch {
      // Local timeline state is already updated for live Player preview
    }
  }

  async function handleSendChat(e?: React.FormEvent) {
    e?.preventDefault();
    if (!project) return;
    const instruction = chatInput.trim();
    const scriptChanged = scriptDraft.trim() !== project.script.trim();
    if (!instruction && !scriptChanged) return;

    setBusyAction("chat");
    setError(null);
    try {
      const res = await fetch("/api/video/storyboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          script: scriptChanged ? scriptDraft : undefined,
          instruction: instruction || "Update storyboard from script",
          runPipeline: true,
          chromaKeyColor: chromaColor,
        }),
      });
      const body = (await res.json()) as { project?: VideoProjectDTO; error?: string };
      if (!res.ok || !body.project) {
        throw new Error(body.error || "Storyboard update failed.");
      }
      setChatInput("");
      applyProject(body.project);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not run AI Director.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRetryStep(step: VideoJobStep) {
    if (!project) return;
    setBusyAction(`retry-${step}`);
    setError(null);
    try {
      if (step === "render") {
        await handleExportMp4();
        return;
      }
      const res = await fetch("/api/video/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, step }),
      });
      const body = (await res.json()) as { project?: VideoProjectDTO; error?: string };
      if (!res.ok || !body.project) {
        throw new Error(body.error || `Could not retry ${step}.`);
      }
      applyProject(body.project);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retry failed.");
    } finally {
      setBusyAction(null);
    }
  }

  async function validateAndUploadFiles(
    files: FileList | File[],
    type: "background" | "avatar",
  ) {
    if (!project) return;
    setUploadError(null);
    const list = Array.from(files);
    if (list.length === 0) return;

    const toProcess = type === "avatar" ? [list[0]] : list;

    for (const file of toProcess) {
      const isImage = /^image\/(png|jpeg|jpg|webp|svg\+xml)$/i.test(file.type);
      const isVideo = /^video\/(webm|mp4)$/i.test(file.type);
      if (type === "background" && !isImage) {
        setUploadError(
          `Rejected "${file.name}": background images must be PNG, JPG, WebP, or SVG.`,
        );
        return;
      }
      if (type === "avatar" && !isImage && !isVideo) {
        setUploadError(
          `Rejected "${file.name}": avatar must be an image (PNG/JPG/WebP/SVG) or video (.webm/.mp4).`,
        );
        return;
      }
      const maxSize = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
      if (file.size > maxSize) {
        setUploadError(
          `Rejected "${file.name}": exceeds maximum size (${Math.round(maxSize / 1024 / 1024)}MB).`,
        );
        return;
      }
    }

    setBusyAction(`upload-${type}`);
    try {
      let latestProject: VideoProjectDTO | null = null;
      for (const file of toProcess) {
        const formData = new FormData();
        formData.append("projectId", project.id);
        formData.append("type", type);
        formData.append("label", file.name.replace(/\.[^.]+$/, ""));
        formData.append("file", file);

        const res = await fetch("/api/video/upload", {
          method: "POST",
          body: formData,
        });
        const body = (await res.json()) as {
          project?: VideoProjectDTO;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(body.error || `Failed to upload ${file.name}`);
        }
        if (body.project) latestProject = body.project;
      }
      if (latestProject) {
        applyProject(latestProject);
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleReorderAsset(assetId: string, direction: -1 | 1) {
    if (!project) return;
    const bgs = project.assets
      .filter((a) => a.type === "background")
      .sort((a, b) => a.order - b.order);
    const idx = bgs.findIndex((a) => a.id === assetId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= bgs.length) return;

    const swapped = [...bgs];
    const [moved] = swapped.splice(idx, 1);
    swapped.splice(targetIdx, 0, moved);

    const orderedIds = swapped.map((a) => a.id);
    const res = await fetch(`/api/video/projects/${encodeURIComponent(project.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderedAssetIds: orderedIds }),
    });
    const body = (await res.json()) as { project?: VideoProjectDTO };
    if (res.ok && body.project) {
      applyProject(body.project);
    }
  }

  async function handleUpdateAssetLabel(assetId: string, newLabel: string) {
    if (!project) return;
    const bgs = project.assets
      .filter((a) => a.type === "background")
      .sort((a, b) => a.order - b.order);
    const orderedIds = bgs.map((a) => a.id);
    const res = await fetch(`/api/video/projects/${encodeURIComponent(project.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orderedAssetIds: orderedIds,
        assetLabels: { [assetId]: newLabel },
      }),
    });
    const body = (await res.json()) as { project?: VideoProjectDTO };
    if (res.ok && body.project) {
      applyProject(body.project);
    }
  }

  async function handleDeleteAsset(assetId: string) {
    if (!project) return;
    const res = await fetch(`/api/video/projects/${encodeURIComponent(project.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deleteAssetId: assetId }),
    });
    const body = (await res.json()) as { project?: VideoProjectDTO };
    if (res.ok && body.project) {
      applyProject(body.project);
    }
  }

  function updateScene(index: number, patch: Partial<TimelineScene>) {
    if (!timeline) return;
    const nextScenes = timeline.scenes.map((scene, idx) =>
      idx === index ? { ...scene, ...patch } : scene,
    );
    const { scenes, durationInFrames } = recomputeSceneFrames(nextScenes);
    const nextTimeline: Timeline = {
      ...timeline,
      durationInFrames,
      scenes,
    };
    void saveTimelineToServer(nextTimeline);
  }

  function handleAddScene() {
    if (!timeline) return;
    const bgAssets = project?.assets.filter((a) => a.type === "background") ?? [];
    const idx = timeline.scenes.length;
    const pickBg = bgAssets[idx % Math.max(1, bgAssets.length)];
    const newScene: TimelineScene = {
      id: `scene-${idx + 1}-${Date.now().toString().slice(-3)}`,
      startFrame: 0,
      durationInFrames: 180,
      imageId: pickBg?.id ?? null,
      imageSrc: pickBg?.url ?? "/video-demo/slide-1-architecture.svg",
      imageLabel: pickBg?.label || `Scene ${idx + 1}`,
      narration: "Additional technical breakdown point.",
      avatarLayout: "pip",
      pipCorner: "bottom-right",
      pipShape: "circle",
      pipScale: 1,
      captionsEnabled: true,
      kenBurns: defaultKenBurnsForIndex(idx),
    };
    const { scenes, durationInFrames } = recomputeSceneFrames([...timeline.scenes, newScene]);
    void saveTimelineToServer({
      ...timeline,
      durationInFrames,
      scenes,
    });
  }

  function handleRemoveScene(index: number) {
    if (!timeline || timeline.scenes.length <= 1) return;
    const filtered = timeline.scenes.filter((_, idx) => idx !== index);
    const { scenes, durationInFrames } = recomputeSceneFrames(filtered);
    void saveTimelineToServer({
      ...timeline,
      durationInFrames,
      scenes,
    });
  }

  function handleMoveScene(index: number, direction: -1 | 1) {
    if (!timeline) return;
    const target = index + direction;
    if (target < 0 || target >= timeline.scenes.length) return;
    const copy = [...timeline.scenes];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    const { scenes, durationInFrames } = recomputeSceneFrames(copy);
    void saveTimelineToServer({
      ...timeline,
      durationInFrames,
      scenes,
    });
  }

  function handleApplyRawJson() {
    try {
      const parsedJson = JSON.parse(rawJson);
      const checked = TimelineSchema.safeParse(parsedJson);
      if (!checked.success) {
        const firstIssue = checked.error.issues[0];
        setJsonError(
          `Schema validation error at "${firstIssue?.path.join(".") || "root"}": ${firstIssue?.message}`,
        );
        return;
      }
      void saveTimelineToServer(checked.data);
      setToastMessage("Timeline JSON validated and applied to live preview.");
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "Invalid JSON syntax.");
    }
  }

  async function handleExportMp4() {
    if (!project) return;
    setBusyAction("export");
    setError(null);
    setToastMessage(null);
    try {
      const res = await fetch("/api/video/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, action: "render" }),
      });
      const body = (await res.json()) as { project?: VideoProjectDTO; error?: string };
      if (!res.ok) {
        throw new Error(body.error || "Could not start 1080p MP4 render.");
      }
      if (body.project) {
        applyProject(body.project);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not queue render.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSendToRumbleFlow() {
    if (!project) return;
    setBusyAction("send-rumble");
    setError(null);
    try {
      const res = await fetch("/api/video/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          action: "send_to_renders",
          keyword: project.title,
        }),
      });
      const body = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(body.error || "Could not send to Rumble renders list.");
      setToastMessage(body.message || "Sent to Rumble Renders list!");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send to Rumble renders list.");
    } finally {
      setBusyAction(null);
    }
  }

  const backgroundAssets: VideoAssetDTO[] = useMemo(
    () =>
      (project?.assets ?? [])
        .filter((a) => a.type === "background")
        .sort((a, b) => a.order - b.order),
    [project?.assets],
  );

  const avatarAsset: VideoAssetDTO | null = useMemo(
    () => (project?.assets ?? []).find((a) => a.type === "avatar") ?? null,
    [project?.assets],
  );

  const renderAsset: VideoAssetDTO | null = useMemo(
    () => (project?.assets ?? []).find((a) => a.type === "render") ?? null,
    [project?.assets],
  );

  const renderJob: VideoJobDTO | null = useMemo(
    () => (project?.jobs ?? []).find((j) => j.step === "render") ?? null,
    [project?.jobs],
  );

  const downloadUrl = renderAsset?.url || renderJob?.outputUrl || null;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[1600px] flex-col gap-5 px-4 py-6 md:px-6">
      <SiteNav />

      {/* Header */}
      <header className="flex flex-col gap-4 rounded-2xl border border-line bg-panel/90 p-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="mb-1.5 flex items-center gap-2 text-lime">
            <Clapperboard className="h-5 w-5" />
            <p className="text-xs font-semibold uppercase tracking-[0.22em]">
              Local-First AI Video Generator (1080p 30fps)
            </p>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
            Script + Screenshots + Talking Avatar → 1080p Rumble Explainer
          </h1>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-muted sm:text-sm">
            100% free &amp; local-first. Uses Remotion for deterministic 1080p rendering, AI Director for storyboarding (with local fallback), and modular Kokoro / Whisper / MuseTalk adapters that degrade gracefully to built-in mocks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {projects.length > 0 ? (
            <select
              aria-label="Select video project"
              value={project?.id ?? ""}
              onChange={(e) => {
                const found = projects.find((p) => p.id === e.target.value);
                if (found) applyProject(found);
              }}
              className="h-9 rounded-full border border-line bg-bg/90 px-3.5 text-xs text-ink focus:border-lime focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          ) : null}

          {onOpenTvNews ? (
            <Button type="button" variant="outline" size="sm" onClick={onOpenTvNews}>
              TV News Report
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleCreateProject()}
            disabled={busyAction !== null}
          >
            <Plus className="h-3.5 w-3.5" />
            New Project
          </Button>

          <Button
            type="button"
            size="sm"
            onClick={() => void handleLoadDemo()}
            disabled={busyAction === "demo"}
          >
            {busyAction === "demo" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            Load Demo Project
          </Button>
        </div>
      </header>

      {error ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-rose/40 bg-rose/10 px-4 py-3 text-sm text-rose">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-xs underline"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {toastMessage ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-lime/40 bg-lime/10 px-4 py-2.5 text-xs text-lime">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{toastMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="underline"
          >
            Close
          </button>
        </div>
      ) : null}

      {loading || !project || !timeline ? (
        <div className="grid gap-6 xl:grid-cols-[490px_1fr]">
          <div className="h-[680px] animate-pulse rounded-2xl border border-line bg-panel/70" />
          <div className="h-[680px] animate-pulse rounded-2xl border border-line bg-panel/70" />
        </div>
      ) : (
        <div className="grid items-start gap-6 xl:grid-cols-[500px_1fr]">
          {/* ================= LEFT COLUMN: CHAT + PROGRESS + ASSETS ================= */}
          <div className=" flex flex-col gap-5">
            {/* 1. AI Director Chat + Script Input */}
            <section className="rounded-2xl border border-line bg-panel/90 p-4">
              <div className="mb-3 flex items-center justify-between border-b border-line pb-2.5">
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-lime" />
                  <h2 className="text-sm font-semibold">AI Video Director Chat</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setShowScriptBox((v) => !v)}
                  className="rounded-full border border-line bg-panel-2 px-2.5 py-1 text-[11px] text-lime transition hover:border-lime"
                >
                  {showScriptBox ? "Hide Full Script Editor" : "Edit Full Script"}
                </button>
              </div>

              {showScriptBox ? (
                <div className="mb-3 space-y-1.5">
                  <label
                    htmlFor="video-script-textarea"
                    className="block text-xs font-medium text-muted"
                  >
                    Voiceover Script (split into scenes automatically):
                  </label>
                  <textarea
                    id="video-script-textarea"
                    rows={6}
                    value={scriptDraft}
                    onChange={(e) => setScriptDraft(e.target.value)}
                    placeholder="Paste your technical explainer script here..."
                    className="w-full rounded-xl border border-line bg-bg/80 p-3 text-xs leading-5 text-ink focus:border-lime focus:outline-none"
                  />
                </div>
              ) : null}

              {/* Chat history stream */}
              <div className="max-h-64 space-y-2.5 overflow-y-auto rounded-xl border border-line bg-bg/60 p-3">
                {project.chatHistory.length === 0 ? (
                  <p className="py-6 text-center text-xs text-muted">
                    Paste your script and layout instructions below (e.g. &ldquo;2-minute deep dive, avatar big in the intro, then bottom-right PiP&rdquo;).
                  </p>
                ) : (
                  project.chatHistory.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-xl border p-2.5 text-xs ${
                        msg.role === "user"
                          ? "ml-4 border-lime/30 bg-panel-2 text-ink"
                          : "mr-4 border-line bg-panel text-ink"
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-lime">
                          {msg.role === "user" ? "You" : "AI Director"}
                        </span>
                        {msg.fallbackUsed ? (
                          <span className="rounded-full bg-amber/15 px-2 py-0.5 font-mono text-[10px] text-amber">
                            Local Fallback Active
                          </span>
                        ) : null}
                      </div>
                      <p className="whitespace-pre-wrap leading-5">{msg.content}</p>
                      {msg.note ? (
                        <p className="mt-1.5 font-mono text-[10px] text-muted">{msg.note}</p>
                      ) : null}
                    </div>
                  ))
                )}
              </div>

              {/* Follow-up prompt input */}
              <form onSubmit={(e) => void handleSendChat(e)} className="mt-3 space-y-2">
                <div className="flex gap-2">
                  <Input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="e.g. Make scene 2 hero layout, or bottom-left rounded PiP..."
                    aria-label="Director chat instruction"
                    className="flex-1 text-xs"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={busyAction === "chat"}
                  >
                    {busyAction === "chat" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Direct
                  </Button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => setChatInput(prompt)}
                      className="rounded-full border border-line bg-bg/60 px-2.5 py-1 text-[11px] text-muted transition hover:border-lime/50 hover:text-ink"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </form>
            </section>

            {/* 2. Live Pipeline Steps Card */}
            <section className="rounded-2xl border border-line bg-panel/90 p-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Wand2 className="h-4 w-4 text-lime" />
                  <h2 className="text-sm font-semibold">Live Pipeline Steps</h2>
                </div>
                <Badge>{project.status}</Badge>
              </div>

              <div className="space-y-2.5">
                {STEP_META.map(({ step, label }) => {
                  const job = project.jobs.find((j) => j.step === step);
                  const status = job?.status ?? "pending";
                  const progress = job?.progress ?? 0;

                  return (
                    <div
                      key={step}
                      className="rounded-xl border border-line bg-bg/60 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {status === "done" ? (
                            <CheckCircle2 className="h-4 w-4 text-lime" />
                          ) : status === "running" ? (
                            <Loader2 className="h-4 w-4 animate-spin text-lime" />
                          ) : status === "failed" ? (
                            <AlertCircle className="h-4 w-4 text-rose" />
                          ) : (
                            <span className="h-2.5 w-2.5 rounded-full bg-muted/50" />
                          )}
                          <span className="font-medium text-ink">{label}</span>
                        </div>

                        <div className="flex items-center gap-2">
                          {job?.fallbackUsed ? (
                            <span className="rounded-full border border-amber/40 bg-amber/10 px-2 py-0.5 font-mono text-[10px] text-amber">
                              Mock Fallback
                            </span>
                          ) : null}
                          <span
                            className={`font-mono text-[11px] uppercase ${
                              status === "done"
                                ? "text-lime"
                                : status === "running"
                                  ? "text-amber"
                                  : status === "failed"
                                    ? "text-rose"
                                    : "text-muted"
                            }`}
                          >
                            {status}
                            {status === "running" ? ` (${progress}%)` : ""}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleRetryStep(step)}
                            disabled={busyAction !== null}
                            className="rounded-full border border-line bg-panel px-2 py-0.5 text-[10px] text-muted transition hover:border-lime hover:text-ink"
                            title={`Re-run ${label}`}
                          >
                            <RefreshCw className="inline h-2.5 w-2.5 mr-1" />
                            Retry
                          </button>
                        </div>
                      </div>

                      {status === "running" ? (
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-panel">
                          <div
                            className="h-full bg-lime transition-all duration-300"
                            style={{ width: `${Math.max(6, progress)}%` }}
                          />
                        </div>
                      ) : null}

                      {job?.error ? (
                        <p className="mt-1.5 text-[11px] text-rose">{job.error}</p>
                      ) : job?.note ? (
                        <p className="mt-1.5 text-[11px] text-muted">{job.note}</p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* 3. Multi-File Drag-and-Drop Assets Zone */}
            <section className="rounded-2xl border border-line bg-panel/90 p-4 space-y-4">
              <div className="flex items-center justify-between border-b border-line pb-2.5">
                <div className="flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 text-lime" />
                  <h2 className="text-sm font-semibold">Assets (Backgrounds &amp; Talking Avatar)</h2>
                </div>
                <Badge>{backgroundAssets.length} slides</Badge>
              </div>

              {uploadError ? (
                <p className="rounded-xl border border-rose/40 bg-rose/10 px-3 py-2 text-xs text-rose">
                  {uploadError}
                </p>
              ) : null}

              {/* Background Images Dropzone */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <p className="text-xs font-medium text-ink">
                    1. Background Screenshots / Diagrams (Reorderable)
                  </p>
                  <span className="font-mono text-[10px] text-muted">PNG, JPG, WebP, SVG ≤ 15MB</span>
                </div>

                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer.files?.length) {
                      void validateAndUploadFiles(e.dataTransfer.files, "background");
                    }
                  }}
                  onClick={() => bgInputRef.current?.click()}
                  className="cursor-pointer rounded-xl border border-dashed border-line bg-bg/50 px-4 py-4 text-center transition hover:border-lime/60 hover:bg-panel-2/50"
                >
                  <input
                    ref={bgInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void validateAndUploadFiles(e.target.files, "background");
                        e.target.value = "";
                      }
                    }}
                  />
                  <Upload className="mx-auto h-5 w-5 text-lime" />
                  <p className="mt-1 text-xs font-medium text-ink">
                    Drag &amp; drop background screenshots here, or click to browse
                  </p>
                </div>

                {backgroundAssets.length > 0 ? (
                  <div className="mt-2.5 max-h-60 space-y-2 overflow-y-auto pr-1">
                    {backgroundAssets.map((asset, idx) => (
                      <div
                        key={asset.id}
                        className="flex items-center gap-2.5 rounded-xl border border-line bg-bg/70 p-2 text-xs"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={asset.url}
                          alt={asset.label}
                          className="h-12 w-20 shrink-0 rounded-lg border border-line bg-panel object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <Input
                            defaultValue={asset.label}
                            aria-label={`Slide ${idx + 1} label`}
                            onBlur={(e) => {
                              if (e.target.value.trim() !== asset.label) {
                                void handleUpdateAssetLabel(asset.id, e.target.value.trim());
                              }
                            }}
                            className="h-7 px-2 text-xs"
                          />
                          <p className="mt-0.5 font-mono text-[10px] text-muted">
                            Slide #{idx + 1}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleReorderAsset(asset.id, -1)}
                            disabled={idx === 0}
                            className="rounded-lg border border-line p-1 text-muted hover:text-ink disabled:opacity-30"
                            aria-label="Move slide up"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReorderAsset(asset.id, 1)}
                            disabled={idx === backgroundAssets.length - 1}
                            className="rounded-lg border border-line p-1 text-muted hover:text-ink disabled:opacity-30"
                            aria-label="Move slide down"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteAsset(asset.id)}
                            className="rounded-lg border border-line p-1 text-muted hover:text-rose"
                            aria-label="Delete slide"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>

              {/* Talking Avatar Dropzone */}
              <div className="border-t border-line pt-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <p className="text-xs font-medium text-ink">
                    2. Talking Avatar Asset (Portrait Image or Green-Screen Video)
                  </p>
                  <span className="font-mono text-[10px] text-muted">
                    PNG/JPG/SVG or .webm/.mp4 ≤ 50MB
                  </span>
                </div>

                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer.files?.length) {
                      void validateAndUploadFiles(e.dataTransfer.files, "avatar");
                    }
                  }}
                  onClick={() => avatarInputRef.current?.click()}
                  className="cursor-pointer rounded-xl border border-dashed border-line bg-bg/50 p-3 transition hover:border-lime/60"
                >
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml,video/webm,video/mp4"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void validateAndUploadFiles(e.target.files, "avatar");
                        e.target.value = "";
                      }
                    }}
                  />
                  <div className="flex items-center gap-3">
                    {timeline.avatar.type === "video" && timeline.avatar.src ? (
                      <video
                        src={timeline.avatar.src}
                        muted
                        loop
                        autoPlay
                        playsInline
                        className="h-14 w-14 shrink-0 rounded-full border-2 border-lime object-cover"
                      />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={
                          avatarAsset?.url ||
                          timeline.avatar.src ||
                          "/video-demo/avatar-presenter.svg"
                        }
                        alt="Avatar preview"
                        className="h-14 w-14 shrink-0 rounded-full border-2 border-lime bg-panel object-cover"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-ink">
                        {avatarAsset?.label || "AI Tech Presenter Avatar"}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        Mode: {timeline.avatar.mode || "static-glow"} ({timeline.avatar.type}) · Click or drop to replace
                      </p>
                    </div>
                    <UserCheck className="h-4 w-4 text-lime shrink-0" />
                  </div>
                </div>

                {timeline.avatar.type === "video" ? (
                  <div className="mt-2 flex items-center gap-2 text-xs">
                    <span className="text-muted">Chroma Key Color:</span>
                    <input
                      type="color"
                      value={chromaColor}
                      onChange={(e) => setChromaColor(e.target.value)}
                      className="h-7 w-12 cursor-pointer rounded border border-line bg-bg"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleRetryStep("avatar")}
                    >
                      Key Green Screen (WebM Alpha)
                    </Button>
                  </div>
                ) : null}
              </div>
            </section>
          </div>

          {/* ================= RIGHT COLUMN: LIVE PLAYER + TIMELINE EDITOR + EXPORT ================= */}
          <div className="flex flex-col gap-5">
            {/* 1. Live Remotion Player */}
            <section className="rounded-2xl border border-line bg-panel/90 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Play className="h-4 w-4 text-lime" />
                  <h2 className="text-sm font-semibold">
                    Live Remotion Preview (1920×1080 @ {timeline.fps}fps)
                  </h2>
                  <Badge>
                    {Math.round(timeline.durationInFrames / timeline.fps)}s ({timeline.durationInFrames} frames)
                  </Badge>
                  <Badge>{timeline.scenes.length} scenes</Badge>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void handleExportMp4()}
                    disabled={busyAction === "export" || renderJob?.status === "running"}
                  >
                    {busyAction === "export" || renderJob?.status === "running" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Film className="h-4 w-4" />
                    )}
                    {renderJob?.status === "running"
                      ? `Rendering 1080p MP4 (${renderJob.progress}%)...`
                      : "Export 1080p MP4 (Rumble Ready)"}
                  </Button>
                </div>
              </div>

              {/* Remotion Player Container */}
              <div className="overflow-hidden rounded-2xl border border-line bg-bg shadow-2xl">
                <Player
                  component={ExplainerVideo}
                  inputProps={{ timeline }}
                  durationInFrames={Math.max(30, timeline.durationInFrames)}
                  compositionWidth={timeline.width || 1920}
                  compositionHeight={timeline.height || 1080}
                  fps={timeline.fps || 30}
                  controls
                  acknowledgeRemotionLicense
                  style={{
                    width: "100%",
                    aspectRatio: "16 / 9",
                  }}
                />
              </div>

              {/* Export Output / Download & Send to Rumble Flow */}
              {renderJob?.status === "running" ? (
                <div className="mt-4 rounded-xl border border-lime/40 bg-panel-2 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-lime">
                      Worker rendering 1920×1080 H.264 MP4...
                    </span>
                    <span className="font-mono font-bold text-lime">{renderJob.progress}%</span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-bg">
                    <div
                      className="h-full bg-lime transition-all duration-300"
                      style={{ width: `${Math.max(5, renderJob.progress)}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {downloadUrl && renderJob?.status === "done" ? (
                <div className="mt-4 rounded-2xl border border-lime/50 bg-panel-2/90 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                        1080p H.264 MP4 Master Ready
                      </p>
                      <p className="mt-0.5 text-xs text-muted">
                        {renderJob.note || "1920x1080 @ 30fps · H.264 video + AAC audio"}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={downloadUrl}
                        download={`${project.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "explainer"}-1080p.mp4`}
                        className="inline-flex h-9 items-center gap-2 rounded-full bg-lime px-4 text-xs font-semibold text-bg transition hover:bg-lime-deep"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download 1080p MP4
                      </a>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleSendToRumbleFlow()}
                        disabled={busyAction === "send-rumble"}
                      >
                        <Rocket className="h-3.5 w-3.5" />
                        Send to Rumble Renders List
                      </Button>
                      <Link
                        href={`/generate?q=${encodeURIComponent(project.title)}`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-bg/70 px-3.5 text-xs text-ink transition hover:border-lime"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-lime" />
                        Generate Rumble SEO Package
                      </Link>
                      {renderAsset?.path || renderJob?.outputPath ? (
                        <Link
                          href={`/risk-scanner?path=${encodeURIComponent(renderAsset?.path || renderJob?.outputPath || "")}&title=${encodeURIComponent(project.title)}`}
                          className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-bg/70 px-3.5 text-xs text-ink transition hover:border-lime"
                        >
                          <ShieldAlert className="h-3.5 w-3.5 text-amber" />
                          Check copyright &amp; ban risk
                        </Link>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </section>

            {/* 2. Visual Timeline Editor + Raw JSON Schema Editor */}
            <section className="rounded-2xl border border-line bg-panel/90 p-4">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-lime" />
                  <h2 className="text-sm font-semibold">Timeline &amp; Scene Layout Editor</h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 rounded-full border border-line bg-bg/70 px-3 py-1 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={timeline.captionStyle.enabled}
                      onChange={(e) =>
                        void saveTimelineToServer({
                          ...timeline,
                          captionStyle: {
                            ...timeline.captionStyle,
                            enabled: e.target.checked,
                          },
                        })
                      }
                      className="accent-lime"
                    />
                    <span>Global Captions</span>
                  </label>

                  {editorMode === "visual" ? (
                    <Button type="button" size="sm" variant="outline" onClick={handleAddScene}>
                      <Plus className="h-3.5 w-3.5" />
                      Add Scene
                    </Button>
                  ) : null}

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (editorMode === "visual") {
                        setRawJson(JSON.stringify(timeline, null, 2));
                        setEditorMode("json");
                      } else {
                        setEditorMode("visual");
                      }
                    }}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    {editorMode === "visual" ? "Raw JSON Editor" : "Visual Scene Editor"}
                  </Button>
                </div>
              </div>

              {editorMode === "json" ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-muted">
                    <span>
                      Edit raw timeline JSON (validated against <code className="text-lime">TimelineSchema</code>):
                    </span>
                    <Button type="button" size="sm" onClick={handleApplyRawJson}>
                      Validate &amp; Apply JSON
                    </Button>
                  </div>
                  {jsonError ? (
                    <div className="rounded-xl border border-rose/40 bg-rose/10 px-3 py-2 text-xs text-rose">
                      {jsonError}
                    </div>
                  ) : null}
                  <textarea
                    value={rawJson}
                    onChange={(e) => setRawJson(e.target.value)}
                    rows={20}
                    aria-label="Raw Timeline JSON"
                    className="w-full rounded-xl border border-line bg-bg/85 p-3 font-mono text-xs leading-5 text-ink focus:border-lime focus:outline-none"
                  />
                </div>
              ) : (
                <div className="space-y-3">
                  {timeline.scenes.map((scene, index) => {
                    const durationSec = framesToSeconds(scene.durationInFrames, timeline.fps);
                    const startSec = framesToSeconds(scene.startFrame, timeline.fps);
                    const normalizedCorner = normalizePipCorner(scene.pipCorner);

                    return (
                      <div
                        key={scene.id}
                        className="rounded-xl border border-line bg-bg/65 p-3.5 transition hover:border-lime/40"
                      >
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                          <div className="flex items-center gap-2">
                            <span className="rounded-full bg-lime/20 px-2.5 py-0.5 font-mono text-xs font-bold text-lime">
                              Scene {index + 1}
                            </span>
                            <span className="font-mono text-xs text-muted">
                              {startSec}s → {(startSec + durationSec).toFixed(1)}s ({scene.durationInFrames}f)
                            </span>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleMoveScene(index, -1)}
                              disabled={index === 0}
                              className="rounded-lg border border-line p-1 text-muted hover:text-ink disabled:opacity-30"
                              aria-label="Move scene earlier"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveScene(index, 1)}
                              disabled={index === timeline.scenes.length - 1}
                              className="rounded-lg border border-line p-1 text-muted hover:text-ink disabled:opacity-30"
                              aria-label="Move scene later"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveScene(index)}
                              disabled={timeline.scenes.length <= 1}
                              className="rounded-lg border border-line p-1 text-muted hover:text-rose disabled:opacity-30"
                              aria-label="Delete scene"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                          {/* Duration (s) */}
                          <div>
                            <label className="mb-1 block text-[11px] text-muted">
                              Duration (seconds)
                            </label>
                            <Input
                              type="number"
                              min={1}
                              max={120}
                              step={0.5}
                              value={durationSec}
                              onChange={(e) => {
                                const sec = Math.max(1, Number(e.target.value) || 4);
                                updateScene(index, {
                                  durationInFrames: secondsToFrames(sec, timeline.fps),
                                });
                              }}
                              className="h-8 text-xs"
                            />
                          </div>

                          {/* Background Image Picker */}
                          <div className="sm:col-span-2">
                            <label className="mb-1 block text-[11px] text-muted">
                              Background Slide
                            </label>
                            <select
                              value={scene.imageSrc || ""}
                              onChange={(e) => {
                                const chosen = backgroundAssets.find(
                                  (a) => a.url === e.target.value,
                                );
                                updateScene(index, {
                                  imageId: chosen?.id ?? scene.imageId,
                                  imageSrc: e.target.value,
                                  imageLabel: chosen?.label ?? scene.imageLabel,
                                });
                              }}
                              className="h-8 w-full rounded-xl border border-line bg-bg px-2.5 text-xs text-ink focus:border-lime focus:outline-none"
                            >
                              {backgroundAssets.map((bg, bgIdx) => (
                                <option key={bg.id} value={bg.url}>
                                  Slide #{bgIdx + 1}: {bg.label}
                                </option>
                              ))}
                              {!backgroundAssets.some((bg) => bg.url === scene.imageSrc) &&
                              scene.imageSrc ? (
                                <option value={scene.imageSrc}>{scene.imageLabel}</option>
                              ) : null}
                            </select>
                          </div>

                          {/* Avatar Layout (hero / pip) */}
                          <div>
                            <label className="mb-1 block text-[11px] text-muted">
                              Avatar Layout
                            </label>
                            <select
                              value={scene.avatarLayout}
                              onChange={(e) =>
                                updateScene(index, {
                                  avatarLayout: e.target.value as AvatarLayout,
                                })
                              }
                              className="h-8 w-full rounded-xl border border-line bg-bg px-2.5 text-xs text-ink focus:border-lime focus:outline-none"
                            >
                              <option value="hero">Hero (Centered Large)</option>
                              <option value="pip">PiP (Corner Overlay)</option>
                            </select>
                          </div>

                          {/* PiP Corner */}
                          <div>
                            <label className="mb-1 block text-[11px] text-muted">
                              PiP Corner
                            </label>
                            <select
                              value={normalizedCorner}
                              disabled={scene.avatarLayout === "hero"}
                              onChange={(e) =>
                                updateScene(index, {
                                  pipCorner: e.target.value as PipCorner,
                                })
                              }
                              className="h-8 w-full rounded-xl border border-line bg-bg px-2.5 text-xs text-ink disabled:opacity-40"
                            >
                              <option value="bottom-right">Bottom Right</option>
                              <option value="bottom-left">Bottom Left</option>
                            </select>
                          </div>

                          {/* PiP Shape */}
                          <div>
                            <label className="mb-1 block text-[11px] text-muted">
                              PiP Shape
                            </label>
                            <select
                              value={scene.pipShape}
                              disabled={scene.avatarLayout === "hero"}
                              onChange={(e) =>
                                updateScene(index, {
                                  pipShape: e.target.value as PipShape,
                                })
                              }
                              className="h-8 w-full rounded-xl border border-line bg-bg px-2.5 text-xs text-ink disabled:opacity-40"
                            >
                              <option value="circle">Circle</option>
                              <option value="rounded">Rounded Rect</option>
                            </select>
                          </div>
                        </div>

                        {/* Second row: Slide Label, PiP Size, Caption Toggle */}
                        <div className="mt-3 grid items-center gap-3 sm:grid-cols-3">
                          <div>
                            <label className="mb-1 block text-[11px] text-muted">
                              Window Header Label
                            </label>
                            <Input
                              value={scene.imageLabel}
                              onChange={(e) =>
                                updateScene(index, { imageLabel: e.target.value })
                              }
                              className="h-8 text-xs"
                            />
                          </div>

                          <div>
                            <label className="mb-1 flex justify-between text-[11px] text-muted">
                              <span>PiP Size Scale</span>
                              <span className="font-mono text-lime">
                                {scene.pipScale.toFixed(2)}×
                              </span>
                            </label>
                            <input
                              type="range"
                              min={0.6}
                              max={1.5}
                              step={0.05}
                              disabled={scene.avatarLayout === "hero"}
                              value={scene.pipScale}
                              onChange={(e) =>
                                updateScene(index, { pipScale: Number(e.target.value) })
                              }
                              className="w-full accent-lime disabled:opacity-40"
                            />
                          </div>

                          <div className="flex items-end justify-end pt-4">
                            <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
                              <input
                                type="checkbox"
                                checked={scene.captionsEnabled !== false}
                                onChange={(e) =>
                                  updateScene(index, { captionsEnabled: e.target.checked })
                                }
                                className="accent-lime"
                              />
                              <span>Scene Captions On</span>
                            </label>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </main>
  );
}
