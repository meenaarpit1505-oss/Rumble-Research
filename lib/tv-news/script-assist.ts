import { extractFigures } from "@/lib/tv-news/director";
import { injectEmphasis } from "@/lib/tv-news/emphasis";
import { getConfig } from "@/lib/env";

export type ScriptAssistInput = {
  topic?: string;
  sources?: string[];
  script?: string;
};

export type ScriptAssistResult = {
  script: string;
  note: string;
  fallbackUsed: boolean;
  provider: "llm" | "local";
};

export function corpusOf(input: ScriptAssistInput): string {
  return [input.topic ?? "", input.script ?? "", ...(input.sources ?? [])].join("\n");
}

/** True when a draft adds a number or a quotation that was not in the topic, script, or sources. */
export function inventedFacts(draft: string, corpus: string): boolean {
  const figures = extractFigures(draft);
  if (figures.some((figure) => !corpus.includes(figure.raw))) return true;
  const quoted = draft.match(/[“"]([^”"]{3,})[”"]/g) ?? [];
  return quoted.some((quote) => !corpus.includes(quote.slice(1, -1)));
}

export function localScriptAssist(input: ScriptAssistInput): ScriptAssistResult {
  const pasted = input.script?.trim() ?? "";
  if (pasted) {
    return {
      script: injectEmphasis(pasted),
      note: "Using your script. Cue tags were added only on numbers, names, and bills already in the text. No facts were added.",
      fallbackUsed: true,
      provider: "local",
    };
  }
  const topic = input.topic?.trim() || "the story you have not sourced yet";
  const sources = (input.sources ?? []).map((source) => source.trim()).filter(Boolean);
  if (sources.length === 0) {
    return {
      script: `I will not invent a report about ${topic}. Paste a script or add source URLs and this desk will only use those.`,
      note: "No sources were provided, so no facts were written.",
      fallbackUsed: true,
      provider: "local",
    };
  }
  const lines = [
    `Good evening. Tonight on Heartland Report: ${topic}.`,
    "What follows cites only the links you supplied. There are no added numbers and no added quotations.",
    ...sources.map((url) => `The record is at ${url}. Read that page before treating any detail as fact.`),
    "That is the sourced record. Follow Heartland Report on Rumble.",
  ];
  return {
    script: injectEmphasis(lines.join("\n\n")),
    note: "Drafted from your source URLs only. No model was asked to fill in facts. Cue tags mark names and numbers that are already in the draft.",
    fallbackUsed: true,
    provider: "local",
  };
}

export async function assistScript(input: ScriptAssistInput): Promise<ScriptAssistResult> {
  const local = localScriptAssist(input);
  const config = getConfig();
  if (!config.llmApiKey || !config.llmBaseUrl || !config.llmModel) {
    return {
      ...local,
      note: `${local.note} Set LLM_BASE_URL, LLM_API_KEY, and LLM_MODEL to draft with a model.`,
    };
  }
  const corpus = corpusOf(input);
  try {
    const response = await fetch(`${config.llmBaseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.llmApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.llmModel,
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content:
              "You write a 6 to 8 minute Heartland Report anchor script. Use only facts present in the user topic, pasted notes, and source URLs. Every number and every quotation must keep its source URL in the same sentence. If a fact is not in the input, leave it out. Never invent statistics, quotes, names, or dates. Return plain paragraphs.",
          },
          {
            role: "user",
            content: `Topic: ${input.topic ?? ""}\nSources:\n${(input.sources ?? []).join("\n")}\nNotes:\n${input.script ?? ""}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok) {
      return { ...local, note: `${local.note} The model request failed (${response.status}).` };
    }
    const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const draft = payload.choices?.[0]?.message?.content?.trim() ?? "";
    if (!draft || inventedFacts(draft, corpus)) {
      return {
        ...local,
        note: "The model draft added a number or quotation that was not in your sources, so it was discarded.",
      };
    }
    return {
      script: injectEmphasis(draft),
      note: "Drafted by the configured model. Numbers and quotations were checked against your sources. Cue tags mark names and numbers already in that draft.",
      fallbackUsed: false,
      provider: "llm",
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "request failed";
    return { ...local, note: `${local.note} Model call failed (${reason}).` };
  }
}
