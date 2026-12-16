// Rumble Radar CLI runner (no DB): npx tsx scripts/cli-research.ts <browse|kw> [args]
import "dotenv/config";
import { writeFileSync, appendFileSync, existsSync, readFileSync } from "fs";
import { launchScraperBrowser, lookupAudience, openScraperPage, readScraperHtml } from "../lib/scrapers/rumble";
import { parseRumbleSearchHtml, applySubscribers, type ScrapedVideo } from "../lib/scrapers/rumble-parse";
import { buildKeywordAnalysis } from "../lib/keywords/explorer";

const mode = process.argv[2];
const log = (l: string, m: string) => console.log(`[${l}] ${m}`);

async function scrape(page: any, state: any, url: string, limit: number, withSubs = true): Promise<ScrapedVideo[]> {
  const { html } = await readScraperHtml(page, url, state);
  let vids = parseRumbleSearchHtml(html, { limit });
  if (!withSubs) return vids;
  const ch = new Map<string, any>();
  for (const v of vids) {
    if (!v.channelUrl || ch.has(v.channelUrl)) continue;
    try { ch.set(v.channelUrl, await lookupAudience(page, v.channelUrl, state, log)); } catch (e: any) { ch.set(v.channelUrl, { subscribers: null, name: null }); }
  }
  return vids.map((v) => { const a = v.channelUrl ? ch.get(v.channelUrl) : null; return a ? applySubscribers(v, a.subscribers, a.name) : v; });
}

(async () => {
  const browser = await launchScraperBrowser();
  const { page } = await openScraperPage(browser, 0);
  const state = { requests: 0 };
  try {
    if (mode === "browse") {
      const urls = process.argv.slice(3);
      const out: Record<string, ScrapedVideo[]> = {};
      for (const u of urls) {
        try { out[u] = await scrape(page, state, u, 30); log("info", `${u}: ${out[u].length}`); } catch (e: any) { log("warn", `${u} failed ${e.message}`); }
        writeFileSync("out/browse.json", JSON.stringify(out, null, 1));
      }
    } else if (mode === "kw") {
      const file = process.argv[3]; const kws: string[] = JSON.parse(readFileSync(file, "utf8"));
      const outFile = process.argv[4] || "out/kw.jsonl";
      const done = new Set(existsSync(outFile) ? readFileSync(outFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).query) : []);
      for (const q of kws) {
        if (done.has(q)) continue;
        try {
          const vids = await scrape(page, state, `https://rumble.com/search/video?q=${encodeURIComponent(q)}`, 20);
          const week = await scrape(page, state, `https://rumble.com/search/video?q=${encodeURIComponent(q)}&sort=views&date=this-week`, 12);
          const analysis = buildKeywordAnalysis({ keyword: q, videos: vids });
          appendFileSync(outFile, JSON.stringify({ query: q, analysis, weekTop: week }) + "\n");
          log("info", `${q}: opp ${analysis.opportunityScore} comp ${analysis.competitionLevel} n=${vids.length} weekTop=${week.length}`);
        } catch (e: any) { log("warn", `${q} failed: ${e.message}`); if (/Stopped after one retry|block/i.test(e.message)) break; }
      }
    }
  } finally { await browser.close().catch(() => undefined); }
})();
