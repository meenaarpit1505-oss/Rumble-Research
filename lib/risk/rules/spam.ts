// Spam / solicitation patterns, unauthorized links, and ad-restricted keyword density.
import type { RiskFlagDraft, Severity, TextSpan } from "@/lib/risk/types";
import { escapeRegex, locate, snippet, sourceLabel } from "@/lib/risk/rules/text";

export const URL_SHORTENERS = new Set([
  "bit.ly", "tinyurl.com", "goo.gl", "t.co", "ow.ly", "is.gd", "buff.ly", "cutt.ly", "rb.gy", "shorturl.at", "tiny.cc", "rebrand.ly", "linktr.ee", "s.id", "t.ly",
]);

/** Domains that are almost always spam / scams in video descriptions. */
export const RISKY_LINK_PATTERNS = [/\.(?:xyz|top|click|loan|win|bid|zip|mov)$/i, /(?:onlyfans|telegram\.me|t\.me|wa\.me|chat\.whatsapp)/i];

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|me|ly|gg|tv|xyz|top|info|biz|link|click|shop|store|app|in)(?:\/[^\s<>"')\]]*)?/gi;

export function extractUrls(text: string): Array<{ url: string; host: string; index: number }> {
  const out: Array<{ url: string; host: string; index: number }> = [];
  for (const m of text.matchAll(URL_RE)) {
    const raw = m[0].replace(/[.,;:!?]+$/, "");
    if (/@/.test(text.slice(Math.max(0, (m.index ?? 0) - 1), m.index ?? 0))) continue; // part of an email
    const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const host = new URL(withProto).hostname.toLowerCase().replace(/^www\./, "");
      if (!host.includes(".")) continue;
      out.push({ url: raw, host, index: m.index ?? 0 });
    } catch {
      /* not a URL */
    }
  }
  return out;
}

export function hostAllowed(host: string, allowed: string[]): boolean {
  return allowed.some((d) => host === d || host.endsWith(`.${d}`));
}

export const SOLICITATION_PATTERNS: Array<{ re: RegExp; label: string; severity: Severity }> = [
  { re: /\b(?:dm|message|text|whatsapp|telegram)\s+me\b/i, label: "'DM / WhatsApp me' solicitation", severity: "WARNING" },
  { re: /\b(?:send|deposit|invest)\s+(?:me\s+)?(?:\$?\d+\s*)?(?:btc|bitcoin|eth|ethereum|usdt|crypto|gift\s*cards?)\b/i, label: "Request for crypto / gift-card payment", severity: "CRITICAL" },
  { re: /\b(?:double|triple)\s+your\s+(?:money|crypto|bitcoin|investment)\b/i, label: "'Double your money' scam wording", severity: "CRITICAL" },
  { re: /\bguaranteed\s+(?:income|returns?|profits?|payout)\b/i, label: "Guaranteed-returns wording", severity: "WARNING" },
  { re: /\b(?:free|giving\s+away)\s+(?:iphone|money|cash|bitcoin|crypto|gift\s*cards?)\b|\bgiveaway\b/i, label: "Giveaway / free-money wording", severity: "WARNING" },
  { re: /\b(?:sub4sub|sub\s*for\s*sub|follow\s*for\s*follow|f4f|like\s*4\s*like)\b/i, label: "Engagement-exchange spam", severity: "WARNING" },
  { re: /\b(?:cash\s*app|venmo|zelle|paypal\.me)\b/i, label: "Direct payment handle", severity: "INFO" },
  { re: /\bclick\s+(?:the\s+)?link\s+(?:in\s+(?:the\s+)?(?:bio|description))?\s*(?:to|for)\s+(?:claim|win|get\s+paid|earn)\b/i, label: "Click-to-claim bait", severity: "WARNING" },
  { re: /\b(?:work\s+from\s+home|make\s+\$?\d+[k]?\s+(?:a|per)\s+(?:day|week))\b/i, label: "Get-rich-quick wording", severity: "WARNING" },
];

export type SpamOptions = { allowedDomains: string[] };

export function spamFlags(spans: TextSpan[], opts: SpamOptions): RiskFlagDraft[] {
  const flags: RiskFlagDraft[] = [];
  for (const span of spans) {
    for (const p of SOLICITATION_PATTERNS) {
      const m = p.re.exec(span.text);
      if (!m) continue;
      const at = locate(span, m.index, m[0].length);
      flags.push({
        severity: p.severity,
        category: "spam_solicitation",
        checkId: "spam_links",
        title: `${p.label} (${sourceLabel(span)})`,
        startSec: at.start,
        endSec: at.end,
        confidence: span.source === "transcript" ? 0.55 : 0.75,
        evidence: snippet(span.text, m.index, m[0].length),
      });
    }
    const urls = extractUrls(span.text);
    for (const u of urls) {
      if (hostAllowed(u.host, opts.allowedDomains)) continue;
      const shortener = URL_SHORTENERS.has(u.host);
      const risky = RISKY_LINK_PATTERNS.some((re) => re.test(u.host));
      const at = locate(span, u.index, u.url.length);
      flags.push({
        severity: shortener || risky ? "WARNING" : "INFO",
        category: "external_links",
        checkId: "spam_links",
        title: shortener ? "Shortened link hides its destination" : risky ? "High-risk link domain" : `External link: ${u.host}`,
        startSec: at.start,
        endSec: at.end,
        confidence: shortener || risky ? 0.8 : 0.5,
        evidence: `${sourceLabel(span)}: ${u.url}`,
        remediation: shortener
          ? "Replace the shortened link with the full URL so viewers (and Rumble's review) can see where it goes."
          : `If ${u.host} is yours, add it to RISK_ALLOWED_LINK_DOMAINS. Otherwise remove it or make sure it isn't affiliate / adult / scam content.`,
      });
    }
    const meta = span.source === "description" || span.source === "tags";
    if (meta && urls.length > 5) {
      flags.push({
        severity: "WARNING",
        category: "external_links",
        checkId: "spam_links",
        title: `Link-heavy description (${urls.length} links)`,
        startSec: null,
        endSec: null,
        confidence: 0.65,
        evidence: urls.slice(0, 8).map((u) => u.host).join(", "),
        remediation: "Keep 1-3 links that matter; link farms read as spam.",
      });
    }
  }
  // Keyword stuffing in title + tags.
  const meta = spans.filter((s) => s.source === "title" || s.source === "tags").map((s) => s.text.toLowerCase()).join(" ");
  const counts = new Map<string, number>();
  for (const w of meta.match(/[a-z0-9']{4,}/g) ?? []) counts.set(w, (counts.get(w) ?? 0) + 1);
  const stuffed = [...counts.entries()].filter(([, n]) => n >= 5);
  if (stuffed.length) {
    flags.push({
      severity: "WARNING",
      category: "spam_solicitation",
      checkId: "spam_links",
      title: "Keyword stuffing in title / tags",
      startSec: null,
      endSec: null,
      confidence: 0.6,
      evidence: stuffed.map(([w, n]) => `"${w}" x${n}`).join(", "),
      remediation: "Use each keyword once or twice; repeated tags look like spam to Rumble's review.",
    });
  }
  const title = spans.find((s) => s.source === "title")?.text ?? "";
  const letters = title.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 12 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.8) {
    flags.push({
      severity: "INFO",
      category: "spam_solicitation",
      checkId: "spam_links",
      title: "All-caps title",
      startSec: null,
      endSec: null,
      confidence: 0.5,
      evidence: title,
      remediation: "Capitalize one or two words for emphasis instead of the whole title.",
    });
  }
  return flags;
}

/**
 * Ad-restricted ("advertiser-unfriendly") terms. Weight 1 = strongly restricted,
 * 0.5 = sensitive. Political commentary itself is not restricted; graphic or
 * tragedy wording is what advertisers filter on.
 */
export const AD_RESTRICTED_TERMS: Array<{ term: string; weight: number; group: string }> = [
  ...["massacre", "beheading", "beheaded", "mass shooting", "gore", "gruesome", "dismembered", "execution video", "suicide", "self-harm", "kill yourself", "terrorist attack", "bombing"].map((term) => ({ term, weight: 1, group: "violence / tragedy" })),
  ...["cocaine", "heroin", "meth", "fentanyl", "crack pipe", "overdose"].map((term) => ({ term, weight: 0.7, group: "drugs" })),
  ...["porn", "pornography", "nude", "nudes", "xxx", "onlyfans", "sex tape", "hentai"].map((term) => ({ term, weight: 1, group: "adult" })),
  ...["murder", "murdered", "shooting", "stabbing", "corpse", "dead body", "death toll", "rape", "molested", "pedophile", "trafficking"].map((term) => ({ term, weight: 0.5, group: "violence / crime" })),
  ...["gun", "guns", "rifle", "ammo", "ammunition", "explosives", "bomb"].map((term) => ({ term, weight: 0.3, group: "weapons" })),
  ...["covid hoax", "plandemic", "vaccine kills", "stolen election"].map((term) => ({ term, weight: 0.5, group: "sensitive claims" })),
];

export const AD_RULES = {
  /** Weighted hits per 100 transcript words. */
  TRANSCRIPT_WARN_PER_100: 1.5,
  TRANSCRIPT_INFO_PER_100: 0.5,
  /** Weighted hits in the title. */
  TITLE_WARN: 1,
  TITLE_INFO: 0.3,
  DESCRIPTION_WARN: 2,
} as const;

export type AdKeywordHit = { term: string; group: string; weight: number; count: number };

export function adKeywordHits(text: string): AdKeywordHit[] {
  const lower = text.toLowerCase();
  const hits: AdKeywordHit[] = [];
  for (const t of AD_RESTRICTED_TERMS) {
    const re = new RegExp(`\\b${escapeRegex(t.term)}\\b`, "g");
    const count = (lower.match(re) ?? []).length;
    if (count) hits.push({ term: t.term, group: t.group, weight: t.weight, count });
  }
  // "mass shooting" already covers "shooting": drop the shorter term's overlapping count.
  return hits
    .map((h) => {
      const covered = hits.filter((o) => o !== h && o.term.length > h.term.length && new RegExp(`\\b${escapeRegex(h.term)}\\b`).test(o.term)).reduce((a, o) => a + o.count, 0);
      return { ...h, count: h.count - covered };
    })
    .filter((h) => h.count > 0);
}

function weighted(hits: AdKeywordHit[]): number {
  return hits.reduce((a, h) => a + h.weight * h.count, 0);
}

export function adKeywordFlags(spans: TextSpan[]): RiskFlagDraft[] {
  const flags: RiskFlagDraft[] = [];
  const describe = (hits: AdKeywordHit[]) => hits.slice(0, 8).map((h) => `${h.term}${h.count > 1 ? ` x${h.count}` : ""}`).join(", ");
  const title = spans.find((s) => s.source === "title");
  if (title) {
    const hits = adKeywordHits(title.text);
    const w = weighted(hits);
    if (w >= AD_RULES.TITLE_INFO) {
      flags.push({
        severity: w >= AD_RULES.TITLE_WARN ? "WARNING" : "INFO",
        category: "ad_restricted_keywords",
        checkId: "ad_keywords",
        title: "Ad-restricted words in the title",
        startSec: null,
        endSec: null,
        confidence: Math.min(0.9, 0.5 + w * 0.2),
        evidence: describe(hits),
      });
    }
  }
  const desc = spans.filter((s) => s.source === "description" || s.source === "tags");
  const dHits = adKeywordHits(desc.map((s) => s.text).join("\n"));
  if (weighted(dHits) >= AD_RULES.DESCRIPTION_WARN) {
    flags.push({
      severity: "WARNING",
      category: "ad_restricted_keywords",
      checkId: "ad_keywords",
      title: "Ad-restricted words concentrated in description / tags",
      startSec: null,
      endSec: null,
      confidence: 0.6,
      evidence: describe(dHits),
    });
  }
  const tx = spans.filter((s) => s.source === "transcript");
  const words = tx.reduce((a, s) => a + s.text.split(/\s+/).filter(Boolean).length, 0);
  if (words >= 50) {
    const all = adKeywordHits(tx.map((s) => s.text).join(" "));
    const per100 = (weighted(all) / words) * 100;
    if (per100 >= AD_RULES.TRANSCRIPT_INFO_PER_100) {
      const severe = per100 >= AD_RULES.TRANSCRIPT_WARN_PER_100;
      // Point at the densest segment so the timestamp is useful.
      let best = tx[0];
      let bestW = -1;
      for (const s of tx) {
        const sw = weighted(adKeywordHits(s.text));
        if (sw > bestW) {
          bestW = sw;
          best = s;
        }
      }
      flags.push({
        severity: severe ? "WARNING" : "INFO",
        category: "ad_restricted_keywords",
        checkId: "ad_keywords",
        title: `High concentration of ad-restricted words in speech (${per100.toFixed(1)} per 100 words)`,
        startSec: best.start,
        endSec: best.end,
        confidence: severe ? 0.7 : 0.5,
        evidence: describe(all),
      });
    }
  }
  return flags;
}
