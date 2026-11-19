import { clamp, decodeBasicEntities, unique } from "@/lib/utils";

const STOPWORDS = new Set(
  `a an the and or of for to in on with from by at as is are was were be been being it this that these those after before over into about than then so if but not no yes you your we our they their he she his her its will would can could should just more most some any new amid says said say report reports live update updates breaking exclusive opinion analysis watch why how what when where who vs versus via per has have had did does ditches turns gets got makes made calls called even still already back also into its than out up down off`.split(
    /\s+/,
  ),
);

export type RawHit = {
  keyword: string;
  source: string;
  category: string;
  traffic: number;
  publishedAt: Date | null;
  headline: string;
  fromGoogle: boolean;
};

export type TrendDraft = {
  keyword: string;
  source: string;
  category: string;
  traffic: number;
  velocity: number;
  mentions: number;
  publishedAt: Date | null;
  fromGoogle: boolean;
};

export function normalizeKeyword(input: string): string {
  return decodeBasicEntities(input)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function primaryKeyword(title: string): string | null {
  let text = decodeBasicEntities(title).replace(/\s+/g, " ").trim();
  if (!text) return null;
  const parts = text.split(/\s+[-|]\s+/);
  text = parts[0] ?? text;
  const colon = text.split(":");
  if (colon.length > 1 && colon[0].trim().split(/\s+/).length >= 2) {
    text = colon[0];
  }
  text = text.replace(/^(breaking|exclusive|watch|opinion|analysis|live updates?)\s*[:\-]?\s*/i, "");
  text = text.split(/[;|]/)[0] ?? text;
  const tokens = normalizeKeyword(text)
    .split(" ")
    .filter((token) => token.length > 1 && !STOPWORDS.has(token) && !/^\d+$/.test(token));
  if (tokens.length === 0) return null;
  const slice = tokens.slice(0, 4);
  if (slice.length === 1 && slice[0].length < 4) return null;
  return slice.join(" ");
}

export function trafficScore(traffic: number, fromGoogle: boolean): number {
  if (!fromGoogle) return 0;
  if (traffic >= 10_000) return 100;
  if (traffic >= 5_000) return 94;
  if (traffic >= 2_000) return 88;
  if (traffic >= 1_000) return 78;
  if (traffic >= 500) return 65;
  if (traffic >= 200) return 52;
  if (traffic > 0) return 40;
  return 48;
}

export function recencyScore(ageHours: number): number {
  if (ageHours <= 2) return 100;
  if (ageHours <= 6) return 86;
  if (ageHours <= 12) return 72;
  if (ageHours <= 24) return 58;
  if (ageHours <= 48) return 36;
  if (ageHours <= 96) return 18;
  return 8;
}

export function computeVelocity(input: {
  traffic: number;
  mentions: number;
  sourceCount: number;
  ageHours: number;
  fromGoogle: boolean;
}): number {
  const trafficPart = input.fromGoogle
    ? trafficScore(input.traffic, true)
    : clamp(18 + Math.log2(Math.max(input.mentions, 1)) * 12, 18, 70);
  const mentionPart = clamp((input.mentions - 1) * 8 + (input.sourceCount - 1) * 14, 0, 100);
  const recencyPart = recencyScore(input.ageHours);
  const blended = trafficPart * 0.42 + mentionPart * 0.33 + recencyPart * 0.25;
  return Math.round(clamp(blended, 0, 100));
}

function containsPhrase(haystack: string, phrase: string): boolean {
  return ` ${haystack} `.includes(` ${phrase} `);
}

function isNearDuplicate(a: string, b: string): boolean {
  if (a === b) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.split(" ").length < 2 && shorter.length < 8) return false;
  return containsPhrase(longer, shorter);
}

function ageHours(date: Date | null, now: Date): number {
  if (!date) return 12;
  return Math.max(0, (now.getTime() - date.getTime()) / 3_600_000);
}

function categoryOf(counts: Map<string, number>): string {
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const specific = ranked.find(([category]) => category !== "General" && category !== "News");
  return specific?.[0] ?? ranked[0]?.[0] ?? "General";
}

export function buildTrends(hits: RawHit[], now = new Date()): TrendDraft[] {
  type Bucket = {
    keyword: string;
    sources: Set<string>;
    categories: Map<string, number>;
    traffic: number;
    publishedAt: Date | null;
    fromGoogle: boolean;
    headlines: Set<string>;
  };
  const buckets = new Map<string, Bucket>();
  for (const hit of hits) {
    const keyword = normalizeKeyword(hit.keyword);
    if (!keyword) continue;
    const headline = normalizeKeyword(hit.headline || hit.keyword);
    let bucket = buckets.get(keyword);
    if (!bucket) {
      bucket = {
        keyword,
        sources: new Set(),
        categories: new Map(),
        traffic: 0,
        publishedAt: null,
        fromGoogle: false,
        headlines: new Set(),
      };
      buckets.set(keyword, bucket);
    }
    bucket.sources.add(hit.source);
    bucket.categories.set(hit.category, (bucket.categories.get(hit.category) ?? 0) + 1);
    bucket.traffic = Math.max(bucket.traffic, hit.traffic);
    bucket.fromGoogle = bucket.fromGoogle || hit.fromGoogle;
    if (headline) bucket.headlines.add(headline);
    if (hit.publishedAt && (!bucket.publishedAt || hit.publishedAt > bucket.publishedAt)) {
      bucket.publishedAt = hit.publishedAt;
    }
  }

  const headlines = [...buckets.values()].flatMap((bucket) => [...bucket.headlines]);
  const drafts: TrendDraft[] = [];
  for (const bucket of buckets.values()) {
    const mentions = new Set(
      headlines.filter((headline) => headline === bucket.keyword || containsPhrase(headline, bucket.keyword)),
    );
    const mentionCount = Math.max(bucket.headlines.size, mentions.size, 1);
    drafts.push({
      keyword: bucket.keyword,
      source: unique([...bucket.sources]).join(","),
      category: categoryOf(bucket.categories),
      traffic: bucket.traffic,
      mentions: mentionCount,
      publishedAt: bucket.publishedAt,
      fromGoogle: bucket.fromGoogle,
      velocity: computeVelocity({
        traffic: bucket.traffic,
        mentions: mentionCount,
        sourceCount: bucket.sources.size,
        ageHours: ageHours(bucket.publishedAt, now),
        fromGoogle: bucket.fromGoogle,
      }),
    });
  }

  const ranked = drafts.sort((a, b) => b.velocity - a.velocity || b.traffic - a.traffic || b.mentions - a.mentions);
  const kept: TrendDraft[] = [];
  for (const draft of ranked) {
    const existing = kept.find((item) => isNearDuplicate(item.keyword, draft.keyword));
    if (!existing) {
      kept.push({ ...draft });
      continue;
    }
    existing.mentions += draft.mentions;
    existing.traffic = Math.max(existing.traffic, draft.traffic);
    existing.fromGoogle = existing.fromGoogle || draft.fromGoogle;
    existing.velocity = Math.max(existing.velocity, draft.velocity);
    existing.source = unique([...existing.source.split(","), ...draft.source.split(",")]).join(",");
    if (draft.publishedAt && (!existing.publishedAt || draft.publishedAt > existing.publishedAt)) {
      existing.publishedAt = draft.publishedAt;
    }
  }
  return kept.sort((a, b) => b.velocity - a.velocity || b.mentions - a.mentions);
}

export function selectKeywords<T extends { velocity: number }>(items: T[], minVelocity: number, limit: number): T[] {
  const sorted = [...items].sort((a, b) => b.velocity - a.velocity);
  const qualified = sorted.filter((item) => item.velocity >= minVelocity);
  const pool = qualified.length >= 3 ? qualified : sorted;
  return pool.slice(0, limit);
}
