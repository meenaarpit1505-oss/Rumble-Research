// Run one risk scan from the command line without the web app or worker:
//   npm run risk:scan -- path/to/video.mp4 [--title "..."] [--description "..."] [--json]
//   npm run risk:scan -- https://rumble.com/v... [--json]
// With DATABASE_URL set and --save, the result is stored and visible at /risk-scanner.
import "dotenv/config";
import path from "path";
import { riskConfig } from "../lib/risk/config";
import { runRiskPipeline } from "../lib/risk/pipeline";
import { formatTimestamp } from "../lib/risk/types";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const argv = process.argv.slice(2);
  const valued = new Set(["--title", "--description"]);
  const target = argv.find((a, i) => !a.startsWith("--") && !valued.has(argv[i - 1] ?? ""));
  if (!target) {
    console.log('Usage: npm run risk:scan -- <file-or-url> [--title "..."] [--description "..."] [--json] [--save]');
    process.exitCode = 1;
    return;
  }
  const isUrl = /^https?:\/\//i.test(target);
  const metadata = { title: arg("title") ?? "", description: arg("description") ?? "", tags: [], rumbleLicense: "unknown" as const };
  if (process.argv.includes("--save")) {
    const { createRiskScan } = await import("../lib/risk/store");
    const { processRiskScan } = await import("../lib/risk/worker-jobs");
    const scan = await createRiskScan({ sourceType: isUrl ? "url" : "path", sourceUrl: isUrl ? target : null, filePath: isUrl ? null : path.resolve(target), fileName: isUrl ? null : path.basename(target), metadata });
    await processRiskScan(scan.id);
    console.log(`[info] Saved scan ${scan.id}. Open /risk-scanner?scan=${scan.id}`);
    return;
  }
  const workDir = path.join(riskConfig().workDir, "cli", String(Date.now()));
  let loadAssets: (() => Promise<never[]>) | undefined;
  if (process.env.DATABASE_URL) {
    const { loadAssetFingerprints } = await import("../lib/risk/store");
    loadAssets = (() => loadAssetFingerprints().catch(() => [])) as unknown as () => Promise<never[]>;
  }
  const res = await runRiskPipeline(
    { source: isUrl ? { type: "url", url: target } : { type: "file", path: path.resolve(target) }, metadata, workDir },
    { loadAssets, onProgress: (s, p) => void process.stderr.write(`[${p}%] ${s}\n`) },
  );
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ checks: res.checks, report: res.report }, null, 2));
    return;
  }
  console.log(`\nSafety score ${res.report.score}/100 (${res.report.verdict}), coverage ${Math.round(res.report.coverage * 100)}%`);
  console.log(`CRITICAL ${res.report.counts.CRITICAL}  WARNING ${res.report.counts.WARNING}  INFO ${res.report.counts.INFO}\n`);
  for (const c of res.checks) console.log(`${c.status.padEnd(7)} ${c.label}${c.reason ? ` - ${c.reason}` : ""}`);
  console.log("");
  for (const f of res.report.flags) {
    console.log(`${f.severity.padEnd(8)} ${formatTimestamp(f.startSec).padStart(7)}  ${f.title}\n          ${f.evidence}\n          Fix: ${f.remediation}`);
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (process.env.DATABASE_URL) {
      const { prisma } = await import("../lib/db");
      await prisma.$disconnect();
    }
  });
