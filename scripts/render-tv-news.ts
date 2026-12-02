import "dotenv/config";
import { existsSync } from "fs";
import { readFile } from "fs/promises";
import { renderTvNewsProject } from "../lib/tv-news/pipeline";
import { SAMPLE_30_SCRIPT } from "../lib/tv-news/sample-script";
import { createTvNewsShow, getTvNewsShow } from "../lib/tv-news/store";
import { isStudioPreset } from "../lib/tv-news/brand";

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  return process.argv[index + 1];
}

async function loadScript(): Promise<string> {
  const value = arg("--script");
  if (!value) return SAMPLE_30_SCRIPT;
  if (existsSync(value)) return readFile(value, "utf8");
  return value;
}

async function main() {
  const script = (await loadScript()).trim();
  const presetArg = arg("--preset") || "heartland-prime";
  const preset = isStudioPreset(presetArg) ? presetArg : "heartland-prime";
  const avatar = arg("--avatar");
  const show = await createTvNewsShow({
    title: arg("--title") || "Heartland Report",
    script,
    preset,
    anchorName: arg("--anchor") || "Arpit Meena",
  });
  if (avatar && existsSync(avatar)) {
    const { prepareAnchor } = await import("../lib/tv-news/avatar");
    const prepared = await prepareAnchor(avatar);
    const { saveTvNewsShow } = await import("../lib/tv-news/store");
    await saveTvNewsShow(show.id, {
      avatarTier: prepared.tier,
      timeline: {
        ...show.timeline,
        avatar: {
          ...show.timeline.avatar,
          src: avatar,
          cutoutSrc: prepared.cutoutPath,
          halfBodySrc: prepared.halfBodyPath,
          tier: prepared.tier,
          transparent: prepared.transparent,
        },
      },
    });
  }
  await renderTvNewsProject(show.projectId);
  const done = await getTvNewsShow(show.id);
  console.log(
    JSON.stringify(
      {
        showId: show.id,
        projectId: show.projectId,
        riskScore: done?.riskScore ?? null,
        riskBlocked: done?.riskBlocked ?? false,
        outputs: done?.outputs ?? null,
        notices: done?.notices ?? [],
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
