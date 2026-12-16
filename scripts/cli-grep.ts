import Parser from "rss-parser";
import { NEWS_FEEDS } from "../lib/scrapers/feeds";
const re = new RegExp(process.argv[2], "i");
const p = new Parser({ timeout: 15000 });
(async () => { for (const f of NEWS_FEEDS) { try { const r = await p.parseURL(f.url); for (const i of r.items ?? []) if (re.test(i.title ?? "")) console.log(f.source, "|", i.title, "|", i.isoDate); } catch {} } })();
