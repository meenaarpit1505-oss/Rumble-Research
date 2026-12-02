import { keywordsFromSentence } from "@/lib/tv-news/director";
import { isBlockedAssetUrl } from "@/lib/tv-news/license";
import type { BrollHit } from "@/lib/tv-news/broll";
import { searchBroll } from "@/lib/tv-news/broll";

export type Entities = {
  people: string[];
  places: string[];
  orgs: string[];
  documents: string[];
  numbers: string[];
};

const PLACE_RE =
  /\b(Washington|Capitol|White House|border|America|Congress|Senate|Texas|Ohio|Florida|hospital|city|statehouse|county)\b/gi;
const DOC_RE = /\b(document|memo|bill|filing|report|letter|statute|act|law|executive order|committee)\b/gi;
const PERSON_RE = /\b[A-Z][a-z]+\s+[A-Z][a-z]+\b/g;

export function extractEntities(sentence: string): Entities {
  const people = Array.from(sentence.matchAll(PERSON_RE), (match) => match[0]);
  const places = Array.from(sentence.matchAll(PLACE_RE), (match) => match[0]);
  const documents = Array.from(sentence.matchAll(DOC_RE), (match) => match[0].toLowerCase());
  const numbers = Array.from(sentence.matchAll(/\$?\d[\d,]*(?:\.\d+)?%?/g), (match) => match[0]);
  const orgs = Array.from(sentence.matchAll(/\b([A-Z][A-Za-z&.]+(?:\s+[A-Z][A-Za-z&.]+){0,2})\b/g), (match) => match[0]).filter(
    (org) => !people.includes(org) && org.split(" ").length > 1,
  );
  return {
    people: unique(people).slice(0, 3),
    places: unique(places).slice(0, 3),
    orgs: unique(orgs).slice(0, 3),
    documents: unique(documents).slice(0, 3),
    numbers: unique(numbers).slice(0, 3),
  };
}

export function queriesForSentence(sentence: string): { queries: string[]; people: string[] } {
  const entities = extractEntities(sentence);
  const queries: string[] = [];
  if (entities.people[0] && entities.places[0]) queries.push(`${entities.people[0]} ${entities.places[0]}`);
  else if (entities.people[0]) queries.push(`${entities.people[0]} portrait`);
  if (entities.documents[0] && entities.places[0]) queries.push(`${entities.documents[0]} ${entities.places[0]}`);
  else if (entities.orgs[0]) queries.push(entities.orgs[0]);
  const keywords = keywordsFromSentence(sentence);
  if (!queries.includes(keywords)) queries.push(keywords);
  if (queries.length < 2) queries.push(`${keywords} news`);
  if (entities.numbers[0] && queries.length < 3) queries.push(`${keywords} ${entities.numbers[0]}`);
  return { queries: unique(queries).slice(0, 3), people: entities.people };
}

export type ScoreInput = {
  query: string;
  entities: string[];
  title: string;
  width?: number;
  height?: number;
  license: string;
  sourceUrl: string;
  downloadUrl: string;
};

export function scoreCandidate(input: ScoreInput): { score: number; reasons: string[]; rejected: boolean } {
  const reasons: string[] = [];
  if (isBlockedAssetUrl(input.downloadUrl) || isBlockedAssetUrl(input.sourceUrl)) {
    return { score: 0, reasons: ["Rejected a YouTube, Rumble, or TV-network host."], rejected: true };
  }
  const license = input.license.toLowerCase();
  if (/noncommercial|non-commercial|\bnc\b/.test(license)) {
    return { score: 0, reasons: ["Rejected a non-commercial license."], rejected: true };
  }
  const hay = `${input.title} ${input.query}`.toLowerCase();
  const needles = unique(
    `${input.query} ${input.entities.join(" ")}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 3),
  );
  const hits = needles.filter((word) => hay.includes(word));
  const relevance = needles.length === 0 ? 0.4 : hits.length / needles.length;
  let score = Math.round(relevance * 50);
  reasons.push(`Relevance ${hits.length}/${Math.max(1, needles.length)} overlapping words.`);
  const width = input.width ?? 1280;
  const height = input.height ?? 720;
  if (width >= height) {
    score += 15;
    reasons.push("Landscape still suits the 16:9 wall.");
  } else {
    score += 4;
    reasons.push("Portrait still is a weaker fit for the 16:9 wall.");
  }
  const resolution = Math.min(width, 1920) / 1920;
  score += Math.round(resolution * 20);
  reasons.push(`Resolution contributes ${Math.round(resolution * 20)}.`);
  if (input.license.trim()) {
    score += 15;
    reasons.push(`License on file: ${input.license}.`);
  } else {
    reasons.push("No license name.");
  }
  return { score: Math.max(0, Math.min(100, score)), reasons, rejected: false };
}

export function syntheticPersonBlocked(people: string[]): string | null {
  if (people.length === 0) return null;
  return `No synthetic portrait of ${people[0]}. Commons or an upload is used when the license allows it. A color plate is not a picture of a person.`;
}

export type RankedHit = BrollHit & { score: number; reasons: string[] };

export async function matchBroll(sentence: string, queryOverride?: string): Promise<{
  queries: string[];
  hits: RankedHit[];
  notices: string[];
}> {
  const planned = queriesForSentence(sentence);
  const queries = queryOverride?.trim() ? [queryOverride.trim(), ...planned.queries].slice(0, 3) : planned.queries;
  const notices: string[] = [];
  const personNote = syntheticPersonBlocked(planned.people);
  if (personNote) notices.push(personNote);
  const entities = [
    ...planned.people,
    ...extractEntities(sentence).places,
    ...extractEntities(sentence).orgs,
    ...extractEntities(sentence).documents,
  ];
  const pool: RankedHit[] = [];
  for (const query of queries) {
    const found = await searchBroll(planned.people.length > 0 && /portrait/i.test(query) ? query : query);
    notices.push(...found.notices.filter((notice) => !notices.includes(notice)));
    for (const hit of found.hits) {
      const ranked = scoreCandidate({
        query,
        entities,
        title: `${hit.keywords} ${hit.author}`,
        license: hit.license,
        sourceUrl: hit.sourceUrl,
        downloadUrl: hit.downloadUrl,
      });
      if (ranked.rejected) {
        notices.push(ranked.reasons[0]);
        continue;
      }
      pool.push({ ...hit, score: ranked.score, reasons: ranked.reasons });
    }
  }
  pool.sort((a, b) => b.score - a.score);
  const seen = new Set<string>();
  const hits: RankedHit[] = [];
  for (const hit of pool) {
    if (seen.has(hit.downloadUrl)) continue;
    seen.add(hit.downloadUrl);
    hits.push(hit);
    if (hits.length >= 6) break;
  }
  return { queries, hits, notices };
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.trim();
    if (!key || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    out.push(key);
  }
  return out;
}
