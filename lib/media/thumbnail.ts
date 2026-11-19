import { writeFile } from "fs/promises";
import OpenAI from "openai";
import { getConfig } from "@/lib/env";
import { fontFilter, runFfmpeg } from "@/lib/media/ffmpeg";

export async function renderThumbnail(title: string, output: string): Promise<"openai" | "template"> {
  const config = getConfig();
  if (config.openaiKey) {
    try {
      const client = new OpenAI({
        apiKey: config.openaiKey,
        timeout: 60_000,
        ...(config.openaiBaseUrl ? { baseURL: config.openaiBaseUrl } : {}),
      });
      const image = await client.images.generate({
        model: "gpt-image-1",
        prompt: `YouTube-style thumbnail, 16:9, no tiny text, one bold idea about: ${title}. High contrast, face or chart, no logos, no watermarks.`,
        size: "1536x1024",
      });
      const first = image.data?.[0];
      if (first?.b64_json) {
        const raw = output.replace(/\.jpg$/, "-raw.png");
        await writeFile(raw, Buffer.from(first.b64_json, "base64"));
        await runFfmpeg(["-i", raw, "-vf", "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720", output]);
        return "openai";
      }
      if (first?.url) {
        const response = await fetch(first.url);
        const raw = output.replace(/\.jpg$/, "-raw.png");
        await writeFile(raw, Buffer.from(await response.arrayBuffer()));
        await runFfmpeg(["-i", raw, "-vf", "scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720", output]);
        return "openai";
      }
    } catch {
      // Template below still produces a usable thumbnail.
    }
  }
  const safe = title.replace(/[\\'%:[\]]/g, " ").replace(/[^\x20-\x7E]/g, " ");
  const words = safe.split(/\s+/).filter(Boolean).slice(0, 8);
  const mid = Math.ceil(words.length / 2);
  const line1 = words.slice(0, mid).join(" ");
  const line2 = words.slice(mid).join(" ");
  const draw = [
    `drawtext=${fontFilter()}text='${line1}':fontcolor=white:fontsize=52:x=(w-text_w)/2:y=${line2 ? "(h/2)-70" : "(h-text_h)/2"}`,
    line2 ? `drawtext=${fontFilter()}text='${line2}':fontcolor=white:fontsize=52:x=(w-text_w)/2:y=(h/2)+10` : "",
  ].filter(Boolean).join(",");
  await runFfmpeg([
    "-f",
    "lavfi",
    "-i",
    "color=c=0x142016:s=1280x720:d=1",
    "-vf",
    draw,
    "-frames:v",
    "1",
    output,
  ]);
  return "template";
}
