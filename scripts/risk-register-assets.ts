// Register videos from your other channels so the risk scanner can catch Rumble
// "Exclusive" licensing conflicts (or register known copyrighted clips as references).
//
//   npm run risk:assets -- --folder "D:\YouTube exports" --platform youtube --channel "My Channel"
//   npm run risk:assets -- --channel-url https://www.youtube.com/@mychannel/videos --platform youtube [--hash] [--limit 50]
//   npm run risk:assets -- --folder ./clips --platform local --kind reference
//
// --folder registers each video file and queues it for SHA-256 + frame hashing by the worker.
// --channel-url lists the channel with yt-dlp. Titles are always compared; add --hash to let
// the worker download each video (720p max) and hash its frames too (slow, uses bandwidth).
import "dotenv/config";
import { readdir } from "fs/promises";
import path from "path";
import { prisma } from "../lib/db";
import { riskConfig } from "../lib/risk/config";
import { run } from "../lib/risk/proc";
import { VIDEO_EXTENSIONS } from "../lib/risk/service";
import { upsertChannelAsset } from "../lib/risk/store";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const has = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const platform = (arg("platform") ?? "youtube").toLowerCase();
  const channelName = arg("channel") ?? "";
  const kind = arg("kind") === "reference" ? "reference" : "own";
  const folder = arg("folder");
  const channelUrl = arg("channel-url");
  const limit = Number(arg("limit") ?? 200);
  if (!folder && !channelUrl) {
    console.log("Usage: --folder <dir> | --channel-url <url>  [--platform youtube] [--channel name] [--kind own|reference] [--hash] [--limit N]");
    process.exitCode = 1;
    return;
  }
  let count = 0;
  if (folder) {
    const dir = path.resolve(folder);
    for (const name of (await readdir(dir)).filter((n) => VIDEO_EXTENSIONS.test(n)).slice(0, limit)) {
      await upsertChannelAsset({ kind, platform, channelName, externalId: name, title: name.replace(VIDEO_EXTENSIONS, "").replace(/[_-]+/g, " "), filePath: path.join(dir, name) });
      count += 1;
    }
  }
  if (channelUrl) {
    const r = await run(riskConfig().ytDlpBin, ["--flat-playlist", "--dump-json", "--playlist-end", String(limit), channelUrl], { timeoutMs: 10 * 60_000 });
    if (r.code !== 0) throw new Error(`yt-dlp failed: ${r.stderr.slice(-400)}`);
    for (const line of r.stdout.split(/\r?\n/).filter(Boolean)) {
      const v = JSON.parse(line) as { id?: string; title?: string; url?: string; webpage_url?: string; duration?: number; channel?: string };
      if (!v.id) continue;
      const url = v.webpage_url ?? v.url ?? null;
      await upsertChannelAsset({
        kind,
        platform,
        channelName: channelName || v.channel || "",
        externalId: v.id,
        title: v.title ?? "",
        // Only give a URL when frame hashing is wanted; a URL queues a download on the worker.
        url: has("hash") ? url : null,
        durationSec: v.duration ?? null,
      });
      count += 1;
    }
  }
  console.log(`[info] Registered ${count} ${kind} asset(s) for ${platform}. Pending hashes are processed by the worker (npm run worker).`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
