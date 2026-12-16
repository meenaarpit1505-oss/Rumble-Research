import "dotenv/config";
import { scanRumbleKeywords } from "../lib/scrapers/rumble";
const kw = process.argv[2] || "bitcoin";
(async () => {
  const scan = await scanRumbleKeywords([kw], (l, m) => console.log(`[${l}] ${m}`));
  const v = scan.videos.get(kw) ?? [];
  console.log(JSON.stringify({ blocked: scan.blocked, n: v.length, sample: v.slice(0,4) }, null, 1));
})();
