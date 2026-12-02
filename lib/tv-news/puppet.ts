import { createHash } from "crypto";
import { existsSync } from "fs";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { runFfmpeg } from "@/lib/media/ffmpeg";

const SHAPES = [
  { id: "closed", rx: 34, ry: 4 },
  { id: "small", rx: 22, ry: 8 },
  { id: "medium", rx: 30, ry: 14 },
  { id: "open", rx: 36, ry: 22 },
  { id: "wide", rx: 52, ry: 16 },
] as const;

function mouthSvg(rx: number, ry: number): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">
  <ellipse cx="160" cy="96" rx="${rx}" ry="${ry}" fill="#2a120f"/>
  <ellipse cx="160" cy="100" rx="${Math.max(4, rx - 8)}" ry="${Math.max(2, ry - 4)}" fill="#6e2430"/>
</svg>`;
}

export function visemeSchedule(seconds: number): string {
  const span = Math.max(0.4, seconds).toFixed(3);
  void span;
  return [
    "lt(mod(t\\,0.42)\\,0.08)",
    "between(mod(t\\,0.42)\\,0.08\\,0.16)",
    "between(mod(t\\,0.42)\\,0.16\\,0.26)",
    "between(mod(t\\,0.42)\\,0.26\\,0.34)",
    "gte(mod(t\\,0.42)\\,0.34)",
  ].join("|");
}

export async function renderPuppetClip(input: {
  avatarPath: string;
  dest: string;
  seconds: number;
  width?: number;
  height?: number;
  fps?: number;
}): Promise<{ path: string; notice: string }> {
  const seconds = Math.max(0.4, input.seconds);
  const width = input.width ?? 480;
  const height = input.height ?? 640;
  const fps = input.fps ?? 15;
  const hash = createHash("sha256").update(`${input.avatarPath}|${width}|${height}|${SHAPES.map((shape) => shape.id).join(",")}`).digest("hex").slice(0, 12);
  const work = path.join(path.dirname(input.dest), `puppet-${hash}`);
  await mkdir(work, { recursive: true });
  const mouths: string[] = [];
  for (const shape of SHAPES) {
    const svg = path.join(work, `${shape.id}.svg`);
    const png = path.join(work, `${shape.id}.png`);
    if (!existsSync(png)) {
      await writeFile(svg, mouthSvg(shape.rx, shape.ry), "utf8");
      await runFfmpeg(["-i", svg, "-frames:v", "1", png]);
    }
    mouths.push(png);
  }
  const avatar = path.join(work, "avatar.png");
  if (!existsSync(avatar)) {
    const source = existsSync(input.avatarPath) ? input.avatarPath : input.avatarPath;
    await runFfmpeg(["-i", source, "-vf", `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`, "-frames:v", "1", avatar]);
  }
  const mouthY = Math.round(height * 0.58);
  const mouthX = Math.round((width - 320) / 2);
  const enables = [
    "lt(mod(t\\,0.42)\\,0.08)",
    "between(mod(t\\,0.42)\\,0.08\\,0.16)",
    "between(mod(t\\,0.42)\\,0.16\\,0.26)",
    "between(mod(t\\,0.42)\\,0.26\\,0.34)",
    "gte(mod(t\\,0.42)\\,0.34)",
  ];
  const chain = [
    `[0:v]scale=${width}:${height},fps=${fps},setsar=1[base]`,
    ...mouths.map((_, index) => `[${index + 1}:v]scale=320:180[m${index}]`),
    `[base][m0]overlay=${mouthX}:${mouthY}:enable='${enables[0]}'[a0]`,
    `[a0][m1]overlay=${mouthX}:${mouthY}:enable='${enables[1]}'[a1]`,
    `[a1][m2]overlay=${mouthX}:${mouthY}:enable='${enables[2]}'[a2]`,
    `[a2][m3]overlay=${mouthX}:${mouthY}:enable='${enables[3]}'[a3]`,
    `[a3][m4]overlay=${mouthX}:'${mouthY}+6*sin(t*1.4)':enable='${enables[4]}'[a4]`,
    `[a4]drawbox=x=${Math.round(width * 0.32)}:y=${Math.round(height * 0.38)}:w=${Math.round(width * 0.12)}:h=4:color=0x1a120c:t=fill:enable='lt(mod(t\\,4.2)\\,0.12)',drawbox=x=${Math.round(width * 0.56)}:y=${Math.round(height * 0.38)}:w=${Math.round(width * 0.12)}:h=4:color=0x1a120c:t=fill:enable='lt(mod(t\\,4.2)\\,0.12)',drawbox=x=${Math.round(width * 0.3)}:y='${Math.round(height * 0.3)}-8*between(mod(t\\,2.4)\\,0.2\\,0.55)':w=${Math.round(width * 0.16)}:h=3:color=0x24180f:t=fill,format=yuv420p[v]`,
  ].join(";");
  await mkdir(path.dirname(input.dest), { recursive: true });
  await runFfmpeg([
    "-loop",
    "1",
    "-i",
    avatar,
    ...mouths.flatMap((mouth) => ["-loop", "1", "-i", mouth]),
    "-filter_complex",
    chain,
    "-map",
    "[v]",
    "-t",
    seconds.toFixed(3),
    "-r",
    String(fps),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-an",
    input.dest,
  ]);
  return {
    path: input.dest,
    notice: "CPU puppet: five mouth shapes, blinks, a head bob, and an eyebrow lift. No GPU and no paid API.",
  };
}
