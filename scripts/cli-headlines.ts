import Parser from "rss-parser";
import { NEWS_FEEDS, googleTrendsUrl } from "../lib/scrapers/feeds";
const p = new Parser({ timeout: 20000, headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/131" }, customFields: { item: [["ht:approx_traffic","traffic"]] } as any });
(async () => {
  const feeds = [...NEWS_FEEDS.map(f=>({n:f.source,u:f.url})), {n:"trends-daily",u:googleTrendsUrl("US")},{n:"trends-4h",u:googleTrendsUrl("US",4)}];
  for (const f of feeds) {
    try { const r = await p.parseURL(f.u); console.log("\n## "+f.n); for (const i of (r.items??[]).slice(0,12)) console.log("-", i.title, (i as any).traffic?`[${(i as any).traffic}]`:"", i.isoDate||""); } catch(e:any){ console.log("\n## "+f.n+" FAIL "+e.message); }
  }
})();
