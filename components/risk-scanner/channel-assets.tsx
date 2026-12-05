"use client";

import { useCallback, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type Asset = {
  id: string;
  kind: string;
  platform: string;
  channelName: string;
  externalId: string;
  url: string | null;
  title: string;
  hasFileHash: boolean;
  frameHashCount: number;
  hashStatus: string;
  hashError: string | null;
};

const input = "h-9 w-full rounded-full border border-line bg-bg/60 px-4 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-lime/60";

/** Register videos from your other channels (for the Rumble Exclusive licensing check) or known copyrighted reference clips. */
export function ChannelAssets() {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [form, setForm] = useState({ kind: "own", platform: "youtube", channelName: "", title: "", url: "", filePath: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/risk/assets", { cache: "no-store" }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { assets?: Asset[]; error?: string } | null;
    setAssets(body?.assets ?? []);
    if (body?.error) setMsg(body.error);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const externalId = form.url.trim() || form.filePath.trim() || form.title.trim();
    const res = await fetch("/api/risk/assets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: form.kind,
        platform: form.platform,
        channelName: form.channelName,
        externalId,
        title: form.title,
        url: form.url.trim() || null,
        filePath: form.filePath.trim() || null,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setMsg(body.error ?? "Could not save.");
      return;
    }
    setForm((f) => ({ ...f, title: "", url: "", filePath: "" }));
    setMsg(form.url || form.filePath ? "Saved. The worker will hash its frames in the background." : "Saved (title-only match).");
    void load();
  }

  async function remove(id: string) {
    await fetch(`/api/risk/assets?id=${id}`, { method: "DELETE" });
    void load();
  }

  return (
    <section className="rounded-2xl border border-line bg-panel/90 p-4">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">Your other channels & reference clips</p>
      <p className="mt-1 text-xs text-muted">
        Add videos you already posted elsewhere (YouTube, X...) so the scanner warns before you pick Rumble&apos;s Exclusive license for a duplicate. Add a URL or a local file to compare frames, or just a title. Bulk import: <code className="font-mono">npm run risk:assets -- --channel-url https://www.youtube.com/@you/videos</code>.
      </p>
      <form onSubmit={submit} className="mt-3 grid gap-2 md:grid-cols-6">
        <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })} className="h-9 rounded-full border border-line bg-bg/60 px-3 text-sm text-ink" aria-label="Asset type">
          <option value="own">My video elsewhere</option>
          <option value="reference">Copyrighted reference clip</option>
        </select>
        <input className={input} value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })} placeholder="Platform" aria-label="Platform" />
        <input className={input} value={form.channelName} onChange={(e) => setForm({ ...form, channelName: e.target.value })} placeholder="Channel name" aria-label="Channel name" />
        <input className={`${input} md:col-span-3`} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Video title" aria-label="Video title" />
        <input className={`${input} md:col-span-3`} value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="Video URL (optional, worker downloads + hashes)" aria-label="Video URL" />
        <input className={`${input} md:col-span-2`} value={form.filePath} onChange={(e) => setForm({ ...form, filePath: e.target.value })} placeholder="or local file path (optional)" aria-label="Local file path" />
        <Button type="submit" size="sm" className="h-9" disabled={busy || !(form.title || form.url || form.filePath)}>Add</Button>
      </form>
      {msg ? <p className="mt-2 text-xs text-muted">{msg}</p> : null}
      {assets.length ? (
        <ul className="mt-3 max-h-56 space-y-1 overflow-y-auto text-xs">
          {assets.map((a) => (
            <li key={a.id} className="flex items-center gap-2 rounded-xl border border-line bg-bg/40 px-3 py-1.5">
              <Badge className={a.kind === "reference" ? "border-rose/40 text-rose" : ""}>{a.kind === "reference" ? "reference" : a.platform}</Badge>
              <span className="min-w-0 flex-1 truncate text-ink">{a.title || a.externalId}</span>
              <span className="text-muted">{a.frameHashCount ? `${a.frameHashCount} frames` : a.hashStatus === "pending" ? "hashing…" : a.hashStatus === "failed" ? "hash failed" : "title only"}</span>
              <button type="button" onClick={() => void remove(a.id)} className="text-muted hover:text-rose" aria-label="Remove"><Trash2 className="h-3.5 w-3.5" /></button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
