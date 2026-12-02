export type AssetProvider = "pexels" | "pixabay" | "wikimedia" | "upload" | "generated";

export type TrackedAsset = {
  provider: AssetProvider;
  license: string;
  licenseUrl?: string;
  author?: string;
  sourceUrl?: string;
  attribution?: string;
  requiresCredit?: boolean;
  localPath: string;
  keywords?: string;
  role?: string;
};

const BLOCKED_HOSTS = [
  "youtube.com",
  "youtu.be",
  "youtube-nocookie.com",
  "vimeo.com",
  "dailymotion.com",
  "rumble.com",
  "cnn.com",
  "foxnews.com",
  "msnbc.com",
  "bbc.com",
  "bbc.co.uk",
  "nytimes.com",
  "washingtonpost.com",
  "reuters.com",
  "apnews.com",
  "bloomberg.com",
  "cnbc.com",
  "newsmax.com",
  "theguardian.com",
  "abcnews.go.com",
  "cbsnews.com",
  "nbcnews.com",
];

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  "images.pexels.com",
  "videos.pexels.com",
  "www.pexels.com",
  "pixabay.com",
  "cdn.pixabay.com",
  "upload.wikimedia.org",
  "commons.wikimedia.org",
]);

export function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

export function isBlockedAssetUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const host = hostOf(raw);
  if (!host) return false;
  return BLOCKED_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`));
}

export function isAllowedDownloadUrl(raw: string): boolean {
  const host = hostOf(raw);
  if (!host || isBlockedAssetUrl(raw)) return false;
  return ALLOWED_DOWNLOAD_HOSTS.has(host);
}

export function acceptCommonsLicense(name: string | null | undefined): boolean {
  const text = (name ?? "").toLowerCase().replace(/[_-]+/g, " ");
  if (!text) return false;
  if (/\bnc\b|noncommercial|non commercial/.test(text)) return false;
  if (/public domain|\bcc0\b|cc0|pdm/.test(text)) return true;
  if (/creative commons|\bcc by\b|\bcc by sa\b/.test(text)) return true;
  if (/^cc by( sa)?( \d|$)/.test(text)) return true;
  return false;
}

export function commonsRequiresCredit(name: string | null | undefined): boolean {
  const text = (name ?? "").toLowerCase();
  if (/public domain|\bcc0\b|cc0/.test(text)) return false;
  return acceptCommonsLicense(name);
}

export function assertTrackedAsset(asset: TrackedAsset): void {
  if (!asset.license?.trim()) {
    throw new Error("Every TV News asset needs a license name.");
  }
  if (!asset.localPath?.trim()) {
    throw new Error("Every TV News asset needs a local path.");
  }
  if (asset.provider !== "generated" && asset.provider !== "upload" && !asset.sourceUrl?.trim()) {
    throw new Error(`${asset.provider} assets need a source URL.`);
  }
  if (asset.sourceUrl && isBlockedAssetUrl(asset.sourceUrl)) {
    throw new Error(`Refusing a clip from ${hostOf(asset.sourceUrl)}.`);
  }
  if (asset.requiresCredit && !asset.attribution?.trim()) {
    throw new Error("This license requires an on-screen credit, and none was stored.");
  }
}

export function scoreAssets(assets: TrackedAsset[]): { score: number; blocked: boolean; notes: string[] } {
  let score = 100;
  const notes: string[] = [];
  if (assets.length === 0) {
    notes.push("No external assets. Generated plates only.");
  }
  for (const asset of assets) {
    if (asset.sourceUrl && isBlockedAssetUrl(asset.sourceUrl)) {
      score = 0;
      notes.push(`Blocked host ${hostOf(asset.sourceUrl)}.`);
      continue;
    }
    if (!asset.license?.trim()) {
      score -= 40;
      notes.push("Asset is missing a license.");
    }
    if (asset.requiresCredit && !asset.attribution?.trim()) {
      score -= 25;
      notes.push("Attribution required but missing.");
    }
    if (asset.provider !== "generated" && asset.provider !== "upload" && !asset.sourceUrl) {
      score -= 20;
      notes.push(`${asset.provider} asset has no source URL.`);
    }
  }
  score = Math.max(0, Math.min(100, score));
  return { score, blocked: score < 60, notes };
}
