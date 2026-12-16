import "dotenv/config";
import { writeFileSync } from "fs";
import { launchScraperBrowser, openScraperPage, readScraperHtml } from "../lib/scrapers/rumble";
(async () => {
  const b = await launchScraperBrowser(); const { page } = await openScraperPage(b, 0); const st = { requests: 0 };
  let i = 0;
  for (const u of process.argv.slice(2)) { try { const { html } = await readScraperHtml(page, u, st); writeFileSync(`out/raw${i}.html`, html); console.log(u, html.length); } catch (e: any) { console.log(u, "ERR", e.message); } i++; }
  await b.close();
})();
