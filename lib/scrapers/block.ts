export class ScraperBlockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScraperBlockError";
  }
}

export function detectBlock(html: string, status?: number): string | null {
  const sample = html.slice(0, 80_000);
  const title = (sample.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  if (
    title.includes("just a moment") ||
    title.includes("attention required") ||
    title.includes("access denied") ||
    title.includes("verify you are human")
  ) {
    return `Block page: ${title}`;
  }
  const lowered = sample.toLowerCase();
  if (
    lowered.includes("cf-challenge") ||
    lowered.includes("challenge-platform") ||
    lowered.includes("cf-turnstile") ||
    lowered.includes("challenges.cloudflare.com") ||
    lowered.includes("g-recaptcha") ||
    lowered.includes("hcaptcha") ||
    lowered.includes("performing security verification") ||
    lowered.includes("verify you are human")
  ) {
    return "Captcha or bot-check page detected. Scan stopped.";
  }
  const looksLikeResults = lowered.includes("video-listing-entry") || lowered.includes("video-item--title");
  if ((status === 403 || status === 429 || status === 503) && !looksLikeResults) {
    return `Rumble returned HTTP ${status} without search results. Scan stopped.`;
  }
  return null;
}
