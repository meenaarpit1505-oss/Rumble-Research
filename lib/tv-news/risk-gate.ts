import { scanScriptText } from "@/lib/risk/script-scan";
import { scoreAssets, type TrackedAsset } from "@/lib/tv-news/license";
import type { TvNewsShowDTO } from "@/lib/tv-news/store";

export type RiskGateResult = {
  score: number;
  blocked: boolean;
  detail: string;
  source: "lib/risk";
};

/**
 * Pre-upload gate: combines the asset-licence check (forbidden/unlicensed sources)
 * with the lib/risk text rules run over the script. The lowest score wins and
 * either one can block. The full video scan (/risk-scanner) still runs on the
 * finished file before a real upload.
 */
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
  const licence = scoreAssets(assets);
  const text = scanScriptText({ title: show.title, script: show.script });
  const score = Math.max(0, Math.min(100, Math.min(licence.score, text.score)));
  const blocked = licence.blocked || text.blocked || score < 60;
  const detail = [...licence.notes, text.detail].filter(Boolean).join(" ");
  return { score, blocked, detail, source: "lib/risk" };
}
