import { existsSync } from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { scoreAssets, type TrackedAsset } from "@/lib/tv-news/license";
import type { TvNewsShowDTO } from "@/lib/tv-news/store";

export type RiskGateResult = {
  score: number;
  blocked: boolean;
  detail: string;
  source: "lib/risk" | "local-gate";
};

export async function assessShowRisk(show: TvNewsShowDTO): Promise<RiskGateResult> {
  const assets: TrackedAsset[] = show.assets.map((asset) => ({
    provider: asset.provider as TrackedAsset["provider"],
    license: asset.license,
    licenseUrl: asset.licenseUrl,
    author: asset.author,
    sourceUrl: asset.sourceUrl,
    attribution: asset.attribution,
    requiresCredit: asset.requiresCredit,
    localPath: asset.localPath,
    keywords: asset.keywords,
    role: asset.role,
  }));
  const external = await tryExternalScanner(show, assets);
  if (external) return external;
  const local = scoreAssets(assets);
  const detail =
    local.notes.length > 0
      ? local.notes.join(" ")
      : "Local source gate. lib/risk is not installed. Licenses and download hosts were checked.";
  return {
    score: local.score,
    blocked: local.blocked,
    detail,
    source: "local-gate",
  };
}

async function tryExternalScanner(show: TvNewsShowDTO, assets: TrackedAsset[]): Promise<RiskGateResult | null> {
  const candidates = [
    path.join(process.cwd(), "lib", "risk", "index.ts"),
    path.join(process.cwd(), "lib", "risk", "index.js"),
    path.join(process.cwd(), "lib", "risk.ts"),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) return null;
  try {
    const mod = (await import(pathToFileURL(found).href)) as {
      scanTvNews?: (input: unknown) => Promise<{ score?: number; blocked?: boolean; detail?: string }>;
      scan?: (input: unknown) => Promise<{ score?: number; blocked?: boolean; detail?: string }>;
    };
    const scan = mod.scanTvNews || mod.scan;
    if (!scan) return null;
    const result = await scan({ showId: show.id, script: show.script, assets });
    const score = Math.max(0, Math.min(100, Number(result.score ?? 0)));
    return {
      score,
      blocked: Boolean(result.blocked) || score < 60,
      detail: result.detail || "Scored by lib/risk.",
      source: "lib/risk",
    };
  } catch {
    return null;
  }
}
