"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FileVideo, Link2, Loader2, ShieldAlert, Trash2, Upload } from "lucide-react";
import { SiteNav } from "@/components/site-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChannelAssets } from "@/components/risk-scanner/channel-assets";
import { RiskReportView } from "@/components/risk-scanner/risk-report";
import { scoreColor, type Capability, type RiskReport, type RiskScanSummary } from "@/components/risk-scanner/types";
import { cn } from "@/lib/utils";

type Mode = "upload" | "url" | "path";

const MODES: Array<{ id: Mode; label: string; icon: typeof Upload; hint: string }> = [
  { id: "upload", label: "Upload file", icon: Upload, hint: "Pre-upload check of a video on this computer." },
  { id: "url", label: "Rumble URL", icon: Link2, hint: "Post-upload audit. The worker downloads it with yt-dlp." },
  { id: "path", label: "File path", icon: FileVideo, hint: "A file already on the worker's disk, e.g. a Video Generator render." },
];

const field = "w-full rounded-xl border border-line bg-bg/60 px-3 py-2 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-lime/60";

export function RiskScanner() {
  const router = useRouter();
  const params = useSearchParams();
  const [mode, setMode] = useState<Mode>(params.get("path") ? "path" : "upload");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [localPath, setLocalPath] = useState(params.get("path") ?? "");
  const [title, setTitle] = useState(params.get("title") ?? "");
  const [description, setDescription] = useState(params.get("description") ?? "");
  const [tags, setTags] = useState(params.get("tags") ?? "");
  const [license, setLicense] = useState("unknown");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [scans, setScans] = useState<RiskScanSummary[]>([]);
  const [caps, setCaps] = useState<Capability[] | null>(null);
  const [selected, setSelected] = useState<string | null>(params.get("scan"));
  const [report, setReport] = useState<RiskReport | null>(null);
  const pollRef = useRef<NodeJS.Timeout | null>(null);

  const loadScans = useCallback(async () => {
    const res = await fetch("/api/risk/scans", { cache: "no-store" }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { scans?: RiskScanSummary[]; error?: string } | null;
    setScans(body?.scans ?? []);
    if (body?.error) setError(body.error);
  }, []);

  useEffect(() => {
    void loadScans();
    fetch("/api/risk/capabilities", { cache: "no-store" })
      .then((r) => r.json())
      .then((b: { capabilities?: Capability[] }) => setCaps(b.capabilities ?? []))
      .catch(() => setCaps([]));
  }, [loadScans]);

  const loadReport = useCallback(async (id: string) => {
    const res = await fetch(`/api/risk/scans/${id}`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return null;
    const body = (await res.json()) as RiskReport;
    setReport(body);
    return body;
  }, []);

  useEffect(() => {
    if (pollRef.current) clearTimeout(pollRef.current);
    if (!selected) {
      setReport(null);
      return;
    }
    let stop = false;
    const tick = async () => {
      const r = await loadReport(selected);
      if (stop) return;
      if (r && (r.status === "queued" || r.status === "running")) pollRef.current = setTimeout(tick, 2000);
      else void loadScans();
    };
    void tick();
    return () => {
      stop = true;
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, [selected, loadReport, loadScans]);

  function open(id: string) {
    setSelected(id);
    router.replace(`/risk-scanner?scan=${id}`, { scroll: false });
  }

  async function startScan(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNote(null);
    try {
      const meta = { title, description, tags, rumbleLicense: license };
      let payload: Record<string, unknown>;
      if (mode === "upload") {
        if (!file) throw new Error("Choose a video file first.");
        setBusy(`Uploading ${(file.size / 1048576).toFixed(1)} MB…`);
        const up = await fetch("/api/risk/upload", { method: "POST", headers: { "X-File-Name": encodeURIComponent(file.name), "Content-Type": "application/octet-stream" }, body: file });
        const ub = (await up.json().catch(() => ({}))) as { uploadId?: string; error?: string };
        if (!up.ok || !ub.uploadId) throw new Error(ub.error ?? "Upload failed.");
        payload = { source: "upload", uploadId: ub.uploadId, ...meta, title: title || file.name.replace(/\.[^.]+$/, "") };
      } else if (mode === "url") {
        if (!url.trim()) throw new Error("Paste a Rumble video URL.");
        payload = { source: "url", url: url.trim(), ...meta };
      } else {
        if (!localPath.trim()) throw new Error("Enter the full path to the video file.");
        payload = { source: "path", path: localPath.trim(), ...meta };
      }
      setBusy("Queuing scan…");
      const res = await fetch("/api/risk/scans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string; note?: string | null };
      if (!res.ok || !body.id) throw new Error(body.error ?? "Could not start the scan.");
      setNote(body.note ?? null);
      open(body.id);
      void loadScans();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  async function rerun(id: string) {
    await fetch(`/api/risk/scans/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rerun" }) });
    setSelected(null);
    setTimeout(() => setSelected(id), 50);
  }

  async function remove(id: string) {
    await fetch(`/api/risk/scans/${id}`, { method: "DELETE" });
    if (selected === id) {
      setSelected(null);
      router.replace("/risk-scanner", { scroll: false });
    }
    void loadScans();
  }

  const missing = (caps ?? []).filter((c) => !c.ready);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-6">
      <SiteNav />

      <header className="flex flex-col gap-2 border-b border-line pb-5">
        <div className="flex items-center gap-2 text-lime">
          <ShieldAlert className="h-5 w-5" />
          <p className="text-xs font-semibold uppercase tracking-[0.22em]">Copyright & Ban-Risk Scanner</p>
        </div>
        <h1 className="max-w-3xl text-3xl font-semibold tracking-tight md:text-4xl">Check a video before Rumble does.</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted">
          Scans audio, frames, on-screen text, speech, title and description for DMCA, ban and demonetization risks, and gives you a timestamped report with fixes. It is a risk aid, not legal advice, and fingerprint APIs can miss things.
        </p>
      </header>

      <section className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <form onSubmit={startScan} className="flex flex-col gap-3 rounded-2xl border border-line bg-panel/90 p-4">
          <div className="flex flex-wrap gap-1.5">
            {MODES.map((m) => {
              const Icon = m.icon;
              return (
                <Button key={m.id} type="button" size="sm" variant={mode === m.id ? "default" : "outline"} onClick={() => setMode(m.id)}>
                  <Icon className="h-3.5 w-3.5" />
                  {m.label}
                </Button>
              );
            })}
          </div>
          <p className="text-xs text-muted">{MODES.find((m) => m.id === mode)?.hint}</p>
          {mode === "upload" ? (
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line bg-bg/40 px-4 py-6 text-sm text-muted hover:border-lime/50">
              <Upload className="h-5 w-5 text-lime" />
              <span>{file ? `${file.name} · ${(file.size / 1048576).toFixed(1)} MB` : "Choose a video (.mp4, .mov, .mkv, .webm)"}</span>
              <input type="file" accept="video/*,.mkv" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          ) : mode === "url" ? (
            <input className={field} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://rumble.com/v…" aria-label="Video URL" />
          ) : (
            <input className={field} value={localPath} onChange={(e) => setLocalPath(e.target.value)} placeholder="C:\Rumble-Video-tool\Reseach-tool\data\renders\my-video.mp4" aria-label="File path" />
          )}
          <div className="grid gap-2 md:grid-cols-2">
            <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (as you'll publish it)" aria-label="Title" />
            <input className={field} value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Tags, comma separated" aria-label="Tags" />
          </div>
          <textarea className={cn(field, "min-h-20")} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description (links and wording are checked too)" aria-label="Description" />
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-muted">
              Rumble license
              <select value={license} onChange={(e) => setLicense(e.target.value)} className="h-8 rounded-full border border-line bg-bg/60 px-3 text-xs text-ink">
                <option value="unknown">Not decided</option>
                <option value="exclusive">Exclusive</option>
                <option value="non_exclusive">Non-exclusive</option>
              </select>
            </label>
            <Button type="submit" disabled={Boolean(busy)} className="ml-auto">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
              {busy ?? "Scan for risks"}
            </Button>
          </div>
          {error ? <p className="rounded-xl border border-rose/40 bg-rose/10 px-3 py-2 text-sm text-rose">{error}</p> : null}
          {note ? <p className="rounded-xl border border-amber/40 bg-amber/5 px-3 py-2 text-sm text-amber">{note}</p> : null}
        </form>

        <div className="flex flex-col gap-4">
          <section className="rounded-2xl border border-line bg-panel/90 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">Scanner modules</p>
            {caps === null ? (
              <p className="mt-2 text-xs text-muted">Checking what is installed…</p>
            ) : (
              <ul className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
                {caps.map((c) => (
                  <li key={c.id} className="flex items-start gap-1.5" title={c.detail}>
                    <span className={cn("mt-1 h-2 w-2 shrink-0 rounded-full", c.ready ? "bg-lime" : "bg-muted")} />
                    <span className={c.ready ? "text-ink" : "text-muted"}>
                      {c.label}
                      {c.paid ? <span className="text-muted"> · paid API</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {missing.length ? <p className="mt-2 text-[11px] text-muted">Missing modules are skipped (not failed). Hover a module for setup help; full guide in docs/risk-scanner.md.</p> : null}
          </section>
          <section className="rounded-2xl border border-line bg-panel/90 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">Recent scans</p>
            {scans.length === 0 ? (
              <p className="mt-2 text-xs text-muted">No scans yet.</p>
            ) : (
              <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto">
                {scans.map((s) => (
                  <li key={s.id} className={cn("flex items-center gap-2 rounded-xl border px-3 py-2 text-xs", selected === s.id ? "border-lime/50 bg-lime/5" : "border-line bg-bg/40")}>
                    <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => open(s.id)}>
                      <span className="w-9 shrink-0 text-center font-mono text-base font-semibold" style={{ color: scoreColor(s.safetyScore) }}>
                        {s.status === "completed" ? s.safetyScore : s.status === "failed" ? "!" : "…"}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-ink">{s.title || s.fileName || s.sourceUrl}</span>
                        <span className="text-muted">{new Date(s.createdAt).toLocaleString()} · {s.status}</span>
                      </span>
                      {s.status === "completed" ? (
                        <span className="flex gap-1">
                          {s.counts.CRITICAL ? <Badge className="border-rose/50 text-rose">{s.counts.CRITICAL}</Badge> : null}
                          {s.counts.WARNING ? <Badge className="border-amber/50 text-amber">{s.counts.WARNING}</Badge> : null}
                        </span>
                      ) : null}
                    </button>
                    <button type="button" onClick={() => void remove(s.id)} className="text-muted hover:text-rose" aria-label="Delete scan"><Trash2 className="h-3.5 w-3.5" /></button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </section>

      {report ? <RiskReportView report={report} onRerun={() => void rerun(report.id)} /> : null}

      <ChannelAssets />
    </main>
  );
}
