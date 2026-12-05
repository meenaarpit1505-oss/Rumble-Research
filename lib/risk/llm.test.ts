import assert from "node:assert/strict";
import test from "node:test";
import { batchSpans, buildUserPrompt, classifyWithLlm, extractJson, openAiCompatibleClient, validateLlmReply, type ChatClient } from "@/lib/risk/llm";
import type { TextSpan } from "@/lib/risk/types";

const spans: TextSpan[] = [
  { id: "seg-0", source: "transcript", start: 0, end: 4, text: "Welcome back to the show." },
  { id: "seg-1", source: "transcript", start: 4, end: 9, text: "Everyone should go to his house at 12 Oak Lane and make him pay." },
  { id: "ocr-5", source: "ocr", start: 10, end: 12, text: "BREAKING" },
];
const ids = new Set(spans.map((s) => s.id));

const good = JSON.stringify({
  flags: [
    { span_ids: ["seg-1"], category: "violence_incitement", severity: "CRITICAL", confidence: 0.8, evidence: "go to his house ... make him pay", rationale: "call to target a person", remediation: "Remove the call to action." },
    { span_ids: ["seg-1"], category: "doxxing_pii", severity: "CRITICAL", confidence: 0.9, evidence: "12 Oak Lane" },
  ],
});

test("extractJson tolerates code fences and prose", () => {
  assert.deepEqual(extractJson('```json\n{"flags":[]}\n```'), { flags: [] });
  assert.deepEqual(extractJson('Sure! {"flags": []} hope that helps'), { flags: [] });
  assert.throws(() => extractJson("no json here"));
});

test("validateLlmReply enforces the schema and known span ids", () => {
  assert.equal(validateLlmReply(good, ids).ok, true);
  const badEnum = validateLlmReply(JSON.stringify({ flags: [{ span_ids: ["seg-1"], category: "hate", severity: "CRITICAL", confidence: 0.5, evidence: "x" }] }), ids);
  assert.equal(badEnum.ok, false);
  const badConf = validateLlmReply(JSON.stringify({ flags: [{ span_ids: ["seg-1"], category: "defamation", severity: "INFO", confidence: 85, evidence: "x" }] }), ids);
  assert.equal(badConf.ok, false);
  const badId = validateLlmReply(JSON.stringify({ flags: [{ span_ids: ["seg-99"], category: "defamation", severity: "INFO", confidence: 0.5, evidence: "x" }] }), ids);
  assert.equal(badId.ok, false);
  if (!badId.ok) assert.match(badId.error, /seg-99/);
});

test("classifyWithLlm maps span ids to timestamps", async () => {
  const client: ChatClient = async () => good;
  const res = await classifyWithLlm(spans, { client, title: "t", maxChars: 5000 });
  assert.equal(res.flags.length, 2);
  assert.equal(res.flags[0].startSec, 4);
  assert.equal(res.flags[0].endSec, 9);
  assert.equal(res.flags[0].checkId, "tos_llm");
  assert.equal(res.flags[0].remediation, "Remove the call to action.");
  assert.equal(res.retries, 0);
});

test("classifyWithLlm retries with the validation error, then succeeds", async () => {
  const seen: string[] = [];
  let calls = 0;
  const client: ChatClient = async (messages) => {
    calls += 1;
    seen.push(messages[messages.length - 1].content);
    return calls === 1 ? "I think this is fine." : good;
  };
  const res = await classifyWithLlm(spans, { client, title: "t", maxChars: 5000 });
  assert.equal(calls, 2);
  assert.equal(res.retries, 1);
  assert.match(seen[1], /invalid/i);
  assert.equal(res.flags.length, 2);
});

test("classifyWithLlm throws when every batch stays invalid", async () => {
  const client: ChatClient = async () => "{\"flags\": \"nope\"}";
  await assert.rejects(classifyWithLlm(spans, { client, title: "t", maxChars: 5000, maxRetries: 1 }), /never returned valid JSON/);
});

test("batchSpans splits long inputs and buildUserPrompt includes ids and times", () => {
  const many: TextSpan[] = Array.from({ length: 50 }, (_, i) => ({ id: `seg-${i}`, source: "transcript", start: i, end: i + 1, text: "x".repeat(100) }));
  const batches = batchSpans(many, 1500);
  assert.ok(batches.length > 3);
  assert.equal(batches.flat().length, 50);
  const prompt = buildUserPrompt(spans, { title: "My video", chunk: 1, chunks: 1 });
  assert.match(prompt, /\[seg-1\] \(transcript 4\.0-9\.0s\)/);
});

test("openAiCompatibleClient sends json mode and falls back when unsupported", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    bodies.push(body);
    if (body.response_format) return new Response(JSON.stringify({ error: { message: "response_format is not supported" } }), { status: 400 });
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"flags":[]}' } }] }), { status: 200 });
  }) as unknown as typeof fetch;
  const client = openAiCompatibleClient({ baseUrl: "https://llm.example/v1", apiKey: "k", model: "m" }, fakeFetch);
  assert.equal(await client([{ role: "user", content: "hi" }], { jsonMode: true }), '{"flags":[]}');
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0].response_format);
  assert.equal(bodies[1].response_format, undefined);
  assert.equal(bodies[1].temperature, 0);
});
