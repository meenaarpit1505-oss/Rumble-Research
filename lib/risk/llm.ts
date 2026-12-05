// LLM ToS / ban-risk classifier over timestamped transcript segments + OCR text.
// OpenAI-compatible chat completions (OpenAI, xAI, Groq, OpenRouter, Ollama...).
// The model must return strict JSON; we validate with zod and retry with the
// validation error when it doesn't.
import { z } from "zod";
import { clamp01, type RiskFlagDraft, type TextSpan } from "@/lib/risk/types";

export const LLM_CATEGORIES = ["violence_incitement", "illegal_acts", "graphic_gore", "doxxing_pii", "defamation"] as const;

export const LlmFlagSchema = z.object({
  span_ids: z.array(z.string()).min(1),
  category: z.enum(LLM_CATEGORIES),
  severity: z.enum(["CRITICAL", "WARNING", "INFO"]),
  confidence: z.number().min(0).max(1),
  evidence: z.string().min(1).max(500),
  rationale: z.string().max(600).default(""),
  remediation: z.string().max(400).default(""),
});

export const LlmResponseSchema = z.object({
  flags: z.array(LlmFlagSchema).max(50),
});
export type LlmResponse = z.infer<typeof LlmResponseSchema>;

export const LLM_SYSTEM_PROMPT = `You are a content-policy reviewer for Rumble video uploads. You review timestamped speech transcript segments and on-screen text (OCR) from ONE video and flag only real risks under Rumble's Terms of Service.

Flag these categories only:
- "violence_incitement": calls or encouragement to harm, attack, or kill people or destroy property; threats. Reporting on, describing, or condemning violence is NOT incitement.
- "illegal_acts": instructions for, or encouragement of, serious crimes (making weapons/explosives, buying/selling drugs, fraud, hacking, evading law enforcement). News about crimes is NOT a flag.
- "graphic_gore": graphic descriptions of injury, mutilation, dead bodies, torture, or animal cruelty.
- "doxxing_pii": exposing a PRIVATE person's home address, phone number, email, ID numbers, workplace, or urging viewers to find/harass them. Public officials' office contact details are not doxxing.
- "defamation": specific false-sounding factual accusations of crimes or misconduct against PRIVATE individuals (not public figures, politicians, celebrities, or organizations). Opinion, satire, and criticism of public figures are NOT defamation.

Severity:
- "CRITICAL" = likely removal, strike, or ban (direct incitement, real doxxing of a private person, how-to for serious crime, explicit gore, a specific criminal accusation against a named private person).
- "WARNING" = likely demonetization or limited reach (heated violent rhetoric without a direct call, graphic but newsworthy description, borderline accusations).
- "INFO" = worth a human look, probably fine (ambiguous phrasing, quoting someone else's threat for commentary).

Rules:
- Political, religious, and controversial opinions are allowed. Do not flag a viewpoint just because it is controversial.
- Only flag text that is actually present. Quote the exact words in "evidence" (max ~200 chars).
- "span_ids" must be ids from the input. Use the fewest spans that cover the issue.
- "confidence" is 0..1: how sure you are this would be judged a violation at that severity.
- "remediation" is one short, concrete fix.
- If nothing qualifies, return {"flags": []}.

Respond with ONLY a JSON object, no prose, no markdown fences, matching:
{"flags":[{"span_ids":["seg-3"],"category":"violence_incitement","severity":"WARNING","confidence":0.6,"evidence":"exact quote","rationale":"why","remediation":"fix"}]}`;

export function buildUserPrompt(spans: TextSpan[], meta: { title: string; chunk: number; chunks: number }): string {
  const lines = spans.map((s) => {
    const when = s.start === null ? s.source : `${s.source} ${s.start.toFixed(1)}-${(s.end ?? s.start).toFixed(1)}s`;
    return `[${s.id}] (${when}) ${s.text}`;
  });
  return `Video title: ${meta.title || "(none)"}\nPart ${meta.chunk} of ${meta.chunks}.\n\nSegments:\n${lines.join("\n")}`;
}

/** Split spans into batches under maxChars so long videos fit in the context window. */
export function batchSpans(spans: TextSpan[], maxChars: number): TextSpan[][] {
  const batches: TextSpan[][] = [];
  let cur: TextSpan[] = [];
  let size = 0;
  for (const s of spans) {
    const len = s.text.length + s.id.length + 24;
    if (cur.length && size + len > maxChars) {
      batches.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(s.text.length > maxChars ? { ...s, text: s.text.slice(0, maxChars - 50) } : s);
    size += len;
  }
  if (cur.length) batches.push(cur);
  return batches;
}

/** Pull a JSON object out of a model reply (tolerates code fences / leading prose). */
export function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error("Reply was not JSON.");
  }
}

export type ValidationOutcome = { ok: true; value: LlmResponse } | { ok: false; error: string };

export function validateLlmReply(text: string, knownIds: Set<string>): ValidationOutcome {
  let raw: unknown;
  try {
    raw = extractJson(text);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Reply was not JSON." };
  }
  const parsed = LlmResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ") };
  }
  const unknown = parsed.data.flags.flatMap((f) => f.span_ids).filter((id) => !knownIds.has(id));
  if (unknown.length) return { ok: false, error: `Unknown span_ids: ${[...new Set(unknown)].slice(0, 5).join(", ")}. Use only ids from the input.` };
  return { ok: true, value: parsed.data };
}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
/** Minimal client interface so tests can inject a mock. Returns the assistant text. */
export type ChatClient = (messages: ChatMessage[], opts: { jsonMode: boolean }) => Promise<string>;

export function openAiCompatibleClient(cfg: { baseUrl: string; apiKey: string; model: string }, fetchImpl: typeof fetch = fetch): ChatClient {
  let jsonModeSupported = true;
  return async (messages, opts) => {
    const send = async (json: boolean) =>
      fetchImpl(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model: cfg.model,
          temperature: 0,
          messages,
          ...(json ? { response_format: { type: "json_object" } } : {}),
        }),
        signal: AbortSignal.timeout(120_000),
      });
    let res = await send(opts.jsonMode && jsonModeSupported);
    if (res.status === 400 && opts.jsonMode && jsonModeSupported) {
      // Some providers/models reject response_format; retry once without it.
      const body = await res.text();
      if (/response_format|json_object|json mode/i.test(body)) {
        jsonModeSupported = false;
        res = await send(false);
      } else throw new Error(`LLM HTTP 400: ${body.slice(0, 300)}`);
    }
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Error("LLM reply had no message content.");
    return content;
  };
}

export type ClassifyResult = { flags: RiskFlagDraft[]; batches: number; retries: number; invalidBatches: number };

export async function classifyWithLlm(
  spans: TextSpan[],
  opts: { client: ChatClient; title: string; maxChars: number; maxRetries?: number },
): Promise<ClassifyResult> {
  const usable = spans.filter((s) => s.text.trim().length > 1);
  const batches = batchSpans(usable, opts.maxChars);
  const maxRetries = opts.maxRetries ?? 2;
  const flags: RiskFlagDraft[] = [];
  let retries = 0;
  let invalidBatches = 0;
  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const byId = new Map(batch.map((s) => [s.id, s]));
    const messages: ChatMessage[] = [
      { role: "system", content: LLM_SYSTEM_PROMPT },
      { role: "user", content: buildUserPrompt(batch, { title: opts.title, chunk: i + 1, chunks: batches.length }) },
    ];
    let result: LlmResponse | null = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const reply = await opts.client(messages, { jsonMode: true });
      const v = validateLlmReply(reply, new Set(byId.keys()));
      if (v.ok) {
        result = v.value;
        break;
      }
      retries += 1;
      messages.push({ role: "assistant", content: reply.slice(0, 4000) });
      messages.push({ role: "user", content: `Your reply was invalid: ${v.error}\nReturn ONLY the corrected JSON object.` });
    }
    if (!result) {
      invalidBatches += 1;
      continue;
    }
    for (const f of result.flags) {
      const covered = f.span_ids.map((id) => byId.get(id)!).filter(Boolean);
      const timed = covered.filter((s) => s.start !== null);
      flags.push({
        severity: f.severity,
        category: f.category,
        checkId: "tos_llm",
        title: `${f.category.replace(/_/g, " ")}: ${f.rationale ? f.rationale.slice(0, 90) : "flagged by the LLM review"}`,
        startSec: timed.length ? Math.min(...timed.map((s) => s.start!)) : null,
        endSec: timed.length ? Math.max(...timed.map((s) => s.end ?? s.start!)) : null,
        confidence: clamp01(f.confidence),
        evidence: f.evidence,
        remediation: f.remediation || undefined,
        meta: { spanIds: f.span_ids, sources: [...new Set(covered.map((s) => s.source))] },
      });
    }
  }
  if (batches.length && invalidBatches === batches.length) {
    throw new Error(`The LLM never returned valid JSON (${retries} retries).`);
  }
  return { flags, batches: batches.length, retries, invalidBatches };
}
