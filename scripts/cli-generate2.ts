// npx tsx scripts/cli-generate.ts ideas.json out.json   (ideas: [{id, input, keyword, category?, queries:[...]}])
import "dotenv/config";
import { readFileSync, writeFileSync, existsSync, readdirSync } from "fs";
import { generateSeoPackage } from "../lib/generator/seo";
const ideas = JSON.parse(readFileSync(process.argv[2], "utf8"));
const rows: any[] = [];
for (const f of readdirSync(process.env.OUTD!).filter((f) => /^kw[A-Z]?\d*\.jsonl$/.test(f))) for (const l of readFileSync(process.env.OUTD + "/" + f, "utf8").split("\n").filter(Boolean)) rows.push(JSON.parse(l));
(async () => {
  const res: any[] = [];
  for (const idea of ideas) {
    const ctx: any[] = [];
    for (const r of rows) if ((idea.queries ?? [idea.keyword]).includes(r.query)) for (const v of [...r.analysis.topVideos, ...r.weekTop]) ctx.push({ title: v.title, views: v.views, outlierRatio: v.outlierRatio, channelName: v.channelName });
    const pkg = await generateSeoPackage({ rawInput: idea.input, resolvedKeyword: idea.keyword, categoryHint: idea.category, videos: ctx });
    res.push({ id: idea.id, ...pkg });
  }
  writeFileSync(process.argv[3] || "out/gen.json", JSON.stringify(res, null, 1));
  for (const r of res) { console.log("\n###", r.id, r.provider, r.category, r.cpmTier); r.titles.slice(0, 4).forEach((t: any) => console.log(`  ${t.ctrScore} [${t.charCount}] ${t.title}  (${t.angle})`)); console.log("  tags:", r.tags.slice(0, 12).map((t: any) => t.tag).join(", ")); }
})();
