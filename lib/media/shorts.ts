import path from "path";
import { cutClip } from "@/lib/media/ffmpeg";
import { pickHook, type ScriptBeat } from "@/lib/media/script";
import { getConfig } from "@/lib/env";
import OpenAI from "openai";

export function shortDescription(keyword: string, hook: string): string {
  return [
    `${hook}`,
    `A 45 second cut on ${keyword}. The full commentary is on the main video.`,
    `#${keyword.split(" ")[0]?.replace(/[^a-z0-9]/gi, "") || "rumble"} #commentary`,
  ].join("\n\n");
}

export function pinnedComment(keyword: string, rumbleUrl: string): string {
  return `The full ${keyword} breakdown, with the sources named, is here: ${rumbleUrl}`;
}

export async function chooseHook(beats: ScriptBeat[]): Promise<{ start: number; label: string; via: "model" | "structure" }> {
  const structural = pickHook(beats);
  const config = getConfig();
  if (!config.openaiKey) return { ...structural, via: "structure" };
  try {
    const client = new OpenAI({
      apiKey: config.openaiKey,
      timeout: 30_000,
      ...(config.openaiBaseUrl ? { baseURL: config.openaiBaseUrl } : {}),
    });
    const transcript = beats.map((beat, index) => `${index}. (${beat.seconds}s) ${beat.text}`).join("\n");
    const completion = await client.chat.completions.create({
      model: config.openaiModel,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: "Pick the strongest 45-second hook in a commentary script. Reply JSON {\"index\": number}. Choose the line a cold viewer would stop scrolling for. There is no retention data yet.",
        },
        { role: "user", content: transcript },
      ],
    });
    const parsed = JSON.parse(completion.choices[0]?.message?.content ?? "{}") as { index?: number };
    if (typeof parsed.index !== "number" || !beats[parsed.index]) return { ...structural, via: "structure" };
    let start = 0;
    for (let i = 0; i < parsed.index; i += 1) start += beats[i].seconds;
    const duration = beats.reduce((sum, beat) => sum + beat.seconds, 0);
    return {
      start: Math.max(0, Math.min(start, Math.max(0, duration - 45))),
      label: beats[parsed.index].text.slice(0, 90),
      via: "model",
    };
  } catch {
    return { ...structural, via: "structure" };
  }
}

export async function renderShort(source: string, output: string, start: number) {
  await cutClip({ source, output, start, duration: 45, width: 1080, height: 1920 });
}

export async function renderTeaser(source: string, output: string) {
  await cutClip({ source, output, start: 0, duration: 60, width: 1920, height: 1080 });
}

export function jobFile(directory: string, name: string): string {
  return path.join(directory, name);
}
