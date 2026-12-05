// NSFW vision providers: local NudeNet via the Python sidecar (default), or the
// Sightengine API when keys are set and RISK_NSFW_PROVIDER=sightengine.
import { readFile } from "fs/promises";
import path from "path";
import type { RiskConfig } from "@/lib/risk/config";
import { runPython } from "@/lib/risk/python";
import type { NsfwFrame } from "@/lib/risk/rules/visual";
import { SkipCheck } from "@/lib/risk/types";

export type NsfwImage = { index: number; path: string; timeSec: number | null; kind: "frame" | "thumbnail" };

export async function classifyNsfw(cfg: RiskConfig, images: NsfwImage[], workDir: string): Promise<{ provider: string; frames: NsfwFrame[] }> {
  if (cfg.nsfwProvider === "none") throw new SkipCheck("Disabled (RISK_NSFW_PROVIDER=none).");
  if (cfg.nsfwProvider === "sightengine") {
    if (!cfg.sightengine) throw new SkipCheck("Set SIGHTENGINE_API_USER and SIGHTENGINE_API_SECRET.");
    return { provider: "sightengine", frames: await sightengine(cfg.sightengine, images) };
  }
  try {
    const res = await runPython<{ frames: Array<{ path: string; detections: Array<{ label: string; score: number }> }> }>(
      "nsfw",
      { images: images.map((i) => i.path) },
      { workDir },
    );
    const byPath = new Map(res.frames.map((f) => [path.resolve(f.path), f.detections]));
    return {
      provider: "nudenet",
      frames: images.map((i) => ({ index: i.index, timeSec: i.timeSec, kind: i.kind, detections: byPath.get(path.resolve(i.path)) ?? [] })),
    };
  } catch (e) {
    if (e instanceof SkipCheck && cfg.nsfwProvider === "auto" && cfg.sightengine) {
      return { provider: "sightengine", frames: await sightengine(cfg.sightengine, images) };
    }
    throw e;
  }
}

/** Sightengine nudity-2.1 model; maps its probabilities onto NudeNet-style labels. */
async function sightengine(keys: { user: string; secret: string }, images: NsfwImage[]): Promise<NsfwFrame[]> {
  const out: NsfwFrame[] = [];
  for (const img of images) {
    const form = new FormData();
    form.set("media", new Blob([new Uint8Array(await readFile(img.path))]), path.basename(img.path));
    form.set("models", "nudity-2.1");
    form.set("api_user", keys.user);
    form.set("api_secret", keys.secret);
    const res = await fetch("https://api.sightengine.com/1.0/check.json", { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`Sightengine HTTP ${res.status}`);
    const b = (await res.json()) as { status?: string; nudity?: Record<string, number>; error?: { message?: string } };
    if (b.status !== "success") throw new Error(`Sightengine: ${b.error?.message ?? "error"}`);
    const n = b.nudity ?? {};
    const detections = [
      { label: "FEMALE_GENITALIA_EXPOSED", score: Math.max(n.sexual_activity ?? 0, n.sexual_display ?? 0) },
      { label: "FEMALE_BREAST_EXPOSED", score: n.erotica ?? 0 },
      { label: "FEMALE_BREAST_COVERED", score: n.very_suggestive ?? 0 },
    ].filter((d) => d.score > 0.1);
    out.push({ index: img.index, timeSec: img.timeSec, kind: img.kind, detections });
  }
  return out;
}
