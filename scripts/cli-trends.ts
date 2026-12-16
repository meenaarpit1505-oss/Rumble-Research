import "dotenv/config";
import { writeFileSync } from "fs";
import { ingestTrends } from "../lib/scrapers/trends";
(async () => {
  const d = await ingestTrends({ log: () => undefined });
  writeFileSync("out/trends.json", JSON.stringify(d, null, 1));
  console.log(Object.keys(d[0]||{}));
  for (const t of d.slice(0, 70)) console.log(t.velocity, "|", t.category, "|", t.keyword, "|", t.traffic ?? "", "|", (t as any).headline ?? "");
})();
