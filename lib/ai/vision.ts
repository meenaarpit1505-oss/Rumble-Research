import OpenAI from "openai";
import { getConfig } from "@/lib/env";

export type VisionPattern = {
  palette: string;
  framing: string;
  textStyle: string;
  emotion: string;
  notes: string;
};

export function inferPattern(title: string): VisionPattern {
  const urgent = /\b(breaking|war|killed|crash|election|fed|rate)\b/i.test(title);
  return {
    palette: urgent ? "#f5c451, #14120c, #fb7185" : "#c6f25a, #121812, #e8f2e2",
    framing: urgent
      ? "Tight crop, subject filling the left two thirds, 15 percent of the right edge left for type."
      : "Medium desk shot, subject centered, one prop or chart in the lower third.",
    textStyle: "Three to five words, heavy sans, high contrast, no full sentence.",
    emotion: urgent ? "Direct eye line, urgent, no smile." : "Calm authority, slight lean toward the lens.",
    notes: "Inferred from the title because no vision model was available.",
  };
}

export async function analyzeThumbnail(input: { title: string; thumbnailUrl: string | null }): Promise<VisionPattern> {
  const config = getConfig();
  const fallback = inferPattern(input.title);
  if (!config.openaiKey || !input.thumbnailUrl) return fallback;
  try {
    const client = new OpenAI({
      apiKey: config.openaiKey,
      timeout: 45_000,
      ...(config.openaiBaseUrl ? { baseURL: config.openaiBaseUrl } : {}),
    });
    const completion = await client.chat.completions.create({
      model: config.visionModel,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You study a Rumble thumbnail. Reply with JSON keys palette, framing, textStyle, emotion, notes. Be specific and short. Do not invent text that is not visible.",
        },
        {
          role: "user",
          content: [
            { type: "text", text: `Title: ${input.title}` },
            { type: "image_url", image_url: { url: input.thumbnailUrl } },
          ],
        },
      ],
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const parsed = JSON.parse(raw) as Partial<VisionPattern>;
    return {
      palette: parsed.palette || fallback.palette,
      framing: parsed.framing || fallback.framing,
      textStyle: parsed.textStyle || fallback.textStyle,
      emotion: parsed.emotion || fallback.emotion,
      notes: parsed.notes || "Vision model read the thumbnail.",
    };
  } catch {
    return fallback;
  }
}
