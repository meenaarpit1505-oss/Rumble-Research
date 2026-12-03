import { createHash } from "crypto";
import { existsSync } from "fs";
import { mkdir } from "fs/promises";
import path from "path";
import { runFfmpeg } from "@/lib/media/ffmpeg";
import { blinkFrames } from "@/lib/tv-news/motion";

const SHAPES = ["closed", "small", "medium", "open", "wide"] as const;

/** Five visemes, chosen by two uneven sines so the mouth is not a 0.42s loop. */
export function visemeSchedule(seconds: number): string {
  void seconds;
  const mix = "abs(sin(2.1*t)+0.65*sin(0.37*t))";
  return [
    `lt(mod(${mix}\\,1)\\,0.16)`,
    `between(mod(${mix}\\,1)\\,0.16\\,0.34)`,
    `between(mod(${mix}\\,1)\\,0.34\\,0.55)`,
    `between(mod(${mix}\\,1)\\,0.55\\,0.78)`,
    `gte(mod(${mix}\\,1)\\,0.78)`,
  ].join("|");
}

function betweenList(times: number[], hold: number): string {
  const parts = times.slice(0, 12).map((time) => `between(t\\,${time.toFixed(3)}\\,${(time + hold).toFixed(3)})`);
  return parts.length > 0 ? parts.join("+") : "0";
}

export async function renderPuppetClip(input: {
  avatarPath: string;
  dest: string;
  seconds: number;
  width?: number;
  height?: number;
  fps?: number;
  blinks?: number[];
  nods?: number[];
  brows?: number[];
  points?: number[];
  smiles?: number[];
  style?: "realistic" | "anime";
}): Promise<{ path: string; notice: string }> {
  const seconds = Math.max(0.4, input.seconds);
  const width = input.width ?? 480;
  const height = input.height ?? 640;
  const fps = input.fps ?? 15;
  const frames = Math.max(1, Math.round(seconds * fps));
  const hash = createHash("sha256")
    .update(`${input.avatarPath}|${width}|${height}|${input.style || "realistic"}|${SHAPES.join(",")}`)
    .digest("hex")
    .slice(0, 12);
  const work = path.join(path.dirname(input.dest), `puppet-${hash}`);
  await mkdir(work, { recursive: true });
  const avatar = path.join(work, "avatar.png");
  if (!existsSync(avatar)) {
    await runFfmpeg([
      "-i",
      input.avatarPath,
      "-vf",
      `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`,
      "-frames:v",
      "1",
      avatar,
    ]);
  }
  const blinkTimes =
    input.blinks && input.blinks.length > 0
      ? input.blinks
      : blinkFrames(frames, fps)
          .filter((frame, index, all) => index === 0 || frame > all[index - 1] + 1)
          .map((frame) => frame / fps);
  const nod = betweenList(input.nods ?? [], 0.18);
  const brows = betweenList(input.brows ?? [], 0.45);
  const points = betweenList(input.points ?? [], 0.4);
  const smiles = betweenList(input.smiles ?? [], 0.5);
  const blinks = betweenList(blinkTimes, 0.12);
  const mouth = visemeSchedule(seconds);
  const anime = input.style === "anime" ? 1.35 : 1;
  const chain = [
    `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=${fps}`,
    `pad=${width + 48}:${height + 48}:24:24:color=black`,
    `crop=${width}:${height}:x='24+14*sin(2*PI*t/5.6)':y='24+8*sin(2*PI*t/3.8)'`,
    `scale=w='trunc(${width}*(1+0.008*sin(2*PI*t/3.8)+0.004*sin(2*PI*t/5.6))/2)*2':h=-2:eval=frame`,
    `rotate=a='0.02*sin(1.31*t)+0.011*sin(0.47*t)+0.03*(${nod})':ow=iw:oh=ih:c=black`,
    `drawbox=x=iw*0.30:y=ih*0.36:w=iw*0.14:h=5:color=0x1a120c:t=fill:enable='${blinks}'`,
    `drawbox=x=iw*0.56:y=ih*0.36:w=iw*0.14:h=5:color=0x1a120c:t=fill:enable='${blinks}'`,
    `drawbox=x=iw*0.28:y='ih*0.30-8':w=iw*0.18:h=3:color=0x24180f:t=fill:enable='${brows}'`,
    `drawbox=x=iw*0.54:y='ih*0.30-8':w=iw*0.18:h=3:color=0x24180f:t=fill:enable='${brows}'`,
    `drawbox=x=iw*0.36:y=ih*0.56:w=iw*0.28:h='8+10*(${smiles})':color=0x6e2430@0.0:t=fill:enable='${smiles}'`,
    `drawbox=x=iw*0.68:y=ih*0.64:w=${Math.round(34 * anime)}:h=${Math.round(16 * anime)}:color=0xf2d7b5:t=fill:enable='${points}'`,
    `drawbox=x=iw*0.38:y=ih*0.55:w=iw*0.22:h=8:color=0x2a120f:t=fill:enable='${mouth.split("|")[0]}'`,
    `drawbox=x=iw*0.39:y=ih*0.54:w=iw*0.18:h=14:color=0x3a1218:t=fill:enable='${mouth.split("|")[1]}'`,
    `drawbox=x=iw*0.37:y=ih*0.53:w=iw*0.24:h=22:color=0x4a1820:t=fill:enable='${mouth.split("|")[2]}'`,
    `drawbox=x=iw*0.36:y=ih*0.52:w=iw*0.26:h=30:color=0x5a1c28:t=fill:enable='${mouth.split("|")[3]}'`,
    `drawbox=x=iw*0.34:y=ih*0.54:w=iw*0.32:h=16:color=0x3a1218:t=fill:enable='${mouth.split("|")[4]}'`,
    "format=yuv420p",
  ].join(",");
  await mkdir(path.dirname(input.dest), { recursive: true });
  await runFfmpeg([
    "-loop",
    "1",
    "-i",
    avatar,
    "-vf",
    chain,
    "-frames:v",
    String(frames),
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
    notice:
      "CPU puppet: five mouth shapes, uneven blinks, a breath and shoulder shift, nods, brow lifts, and a point. No GPU and no paid API.",
  };
}
