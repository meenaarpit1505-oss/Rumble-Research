"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import {
  Clock,
  Hash,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { CopyButton } from "@/components/copy-button";
import { SiteNav } from "@/components/site-nav";
import { BestTimeWidget } from "@/components/best-time-widget";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCompact, titleCase } from "@/lib/utils";

type TitleOption = {
  title: string;
  ctrScore: number;
  charCount: number;
  angle: string;
  reason: string;
};

type ScoredTag = {
  tag: string;
  score: number;
  frequency: number;
  avgViews: number;
  reason: string;
};

type GeneratorRecord = {
  id: string;
  input: string;
  inputType: string;
  resolvedKeyword: string;
  category: string;
  cpmTier: string;
  provider: string;
  titles: TitleOption[];
  description: string;
  tags: ScoredTag[];
  contextTitles: string[];
  saved: boolean;
  createdAt: string;
};

const QUICK_IDEAS = [
  "federal reserve rate cut",
  "bitcoin treasury buyback",
  "senate election map shift",
  "nvidia earnings guidance",
];

function SeoGeneratorInner() {
  const searchParams = useSearchParams();
  const initialQuery = searchParams.get("q") ?? "";

  const [input, setInput] = useState(initialQuery);
  const [descriptionText, setDescriptionText] = useState("");
  const [current, setCurrent] = useState<GeneratorRecord | null>(null);
  const [history, setHistory] = useState<GeneratorRecord[]>([]);
  const [openaiConfigured, setOpenaiConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/generate", { cache: "no-store" });
      const body = (await res.json()) as {
        openaiConfigured?: boolean;
        history?: GeneratorRecord[];
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || "Could not load generator history.");
      setOpenaiConfigured(Boolean(body.openaiConfigured));
      const rows = body.history ?? [];
      setHistory(rows);
      if (rows.length > 0 && !current) {
        setCurrent(rows[0]);
        setDescriptionText(rows[0].description);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load generator.");
    } finally {
      setLoading(false);
    }
  }, [current]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const runGenerate = useCallback(async (rawInput: string) => {
    const clean = rawInput.trim();
    if (!clean) return;
    setInput(clean);
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate", input: clean, save: true }),
      });
      const body = (await res.json()) as { result?: GeneratorRecord; error?: string };
      if (!res.ok || !body.result) {
        throw new Error(body.error || "Could not generate SEO package.");
      }
      setCurrent(body.result);
      setDescriptionText(body.result.description);
      setHistory((prev) => [body.result!, ...prev.filter((item) => item.id !== body.result!.id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate SEO package.");
    } finally {
      setGenerating(false);
    }
  }, []);

  useEffect(() => {
    if (initialQuery.trim()) {
      void runGenerate(initialQuery);
    }
  }, [initialQuery, runGenerate]);

  async function deleteHistoryItem(id: string) {
    await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete", id }),
    });
    setHistory((prev) => prev.filter((item) => item.id !== id));
    if (current?.id === id) {
      const remaining = history.filter((item) => item.id !== id);
      setCurrent(remaining[0] ?? null);
      setDescriptionText(remaining[0]?.description ?? "");
    }
  }

  const allTitlesText = (current?.titles ?? [])
    .map((item, idx) => `${idx + 1}. ${item.title} [CTR ${item.ctrScore} · ${item.charCount} chars]`)
    .join("\n");

  const allTagsText = (current?.tags ?? []).map((item) => item.tag).join(", ");

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-6">
      <SiteNav />

      <header className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-lime">
            <Sparkles className="h-5 w-5" />
            <p className="text-xs font-semibold uppercase tracking-[0.22em]">
              Title, Description &amp; Tag Generator
            </p>
          </div>
          <h1 className="max-w-2xl text-3xl font-semibold tracking-tight md:text-4xl">
            10 scored titles, full SEO description, and 15–25 ranked tags.
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Paste a topic, keyword, draft title, or Rumble video URL. Uses current top Rumble titles as context and scores every tag by how often it appears in top results and how those videos perform.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge className="text-lime">
            {openaiConfigured
              ? "OpenAI + Competitor Mining Active"
              : "Free Local Engine (Templates + Competitor Mining)"}
          </Badge>
        </div>
      </header>

      <section className="rounded-2xl border border-line bg-panel/90 p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runGenerate(input);
          }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Enter a keyword, topic, draft title, or https://rumble.com/v... URL"
            aria-label="Topic, keyword, draft title, or Rumble URL"
            className="flex-1"
          />
          <Button type="submit" disabled={generating || !input.trim()}>
            {generating ? (
              <RefreshCw className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {generating ? "Generating Package..." : "Generate SEO Package"}
          </Button>
        </form>

        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
          <span>Quick topics:</span>
          {QUICK_IDEAS.map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => void runGenerate(idea)}
              className="rounded-full border border-line bg-bg/60 px-2.5 py-1 text-xs text-ink transition hover:border-lime"
            >
              {idea}
            </button>
          ))}
        </div>
      </section>

      {error ? (
        <div className="rounded-2xl border border-rose/40 bg-rose/10 px-4 py-3 text-sm text-rose">
          {error}
        </div>
      ) : null}

      {loading && !current ? (
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <div className="h-96 animate-pulse rounded-2xl border border-line bg-panel/70" />
          <div className="h-96 animate-pulse rounded-2xl border border-line bg-panel/70" />
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_330px]">
        <div className="space-y-6">
          {!current && !loading ? (
            <div className="rounded-2xl border border-dashed border-line px-6 py-12 text-center">
              <p className="text-lg font-semibold">Ready to generate your Rumble package.</p>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted">
                Enter any topic, keyword, draft title, or Rumble URL above to generate 10 CTR-scored titles, an SEO description, and 15–25 ranked tags.
              </p>
            </div>
          ) : null}

          {current ? (
            <>
              <section className="rounded-2xl border border-line bg-panel/85 p-4">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                        10 Title Options (Ranked by CTR Score)
                      </p>
                      <Badge>{current.category} · {current.cpmTier} CPM</Badge>
                      <Badge>Input: {current.inputType}</Badge>
                      <Badge>Engine: {current.provider}</Badge>
                    </div>
                    <h2 className="mt-1 text-xl font-semibold">
                      Target Keyword: {titleCase(current.resolvedKeyword)}
                    </h2>
                  </div>
                  <CopyButton value={allTitlesText} label="Copy all 10 titles" />
                </div>

                <div className="space-y-2.5">
                  {current.titles.map((option, index) => (
                    <div
                      key={`${option.title}-${index}`}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-line bg-bg/60 p-3 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs text-muted">#{index + 1}</span>
                          <span className="rounded-full border border-line bg-panel px-2 py-0.5 text-[11px] text-muted">
                            {option.angle}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
                              option.ctrScore >= 82
                                ? "bg-lime/20 text-lime"
                                : option.ctrScore >= 70
                                  ? "bg-amber/20 text-amber"
                                  : "bg-panel text-muted"
                            }`}
                          >
                            CTR {option.ctrScore}/100
                          </span>
                          <span className="font-mono text-[11px] text-muted">
                            {option.charCount} chars
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm font-medium text-ink">{option.title}</p>
                        <p className="mt-0.5 text-xs text-muted">{option.reason}</p>
                      </div>
                      <div className="shrink-0">
                        <CopyButton value={option.title} label="Copy title" />
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="rounded-2xl border border-line bg-panel/85 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                      Full SEO Description
                    </p>
                    <h2 className="text-lg font-semibold">
                      Hook, Summary, Timestamps, CTA &amp; Hashtags
                    </h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-muted">
                      {descriptionText.length} chars
                    </span>
                    <CopyButton value={descriptionText} label="Copy description" />
                    <a
                      href={`/risk-scanner?title=${encodeURIComponent(current.titles[0]?.title ?? "")}&description=${encodeURIComponent(descriptionText.slice(0, 1500))}&tags=${encodeURIComponent(allTagsText.slice(0, 1000))}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-bg/70 px-3 text-xs text-ink transition hover:border-lime"
                      title="Open the Risk Check with this title, description and tags filled in"
                    >
                      Check risk
                    </a>
                  </div>
                </div>
                <textarea
                  value={descriptionText}
                  onChange={(e) => setDescriptionText(e.target.value)}
                  rows={12}
                  aria-label="SEO Description"
                  className="w-full rounded-xl border border-line bg-bg/75 p-3 font-mono text-xs leading-6 text-ink focus:border-lime focus:outline-none"
                />
              </section>

              <section className="rounded-2xl border border-line bg-panel/85 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                      Scored Discovery Tags ({current.tags.length} tags)
                    </p>
                    <h2 className="text-lg font-semibold">
                      Scored by Rumble Result Frequency &amp; View Performance
                    </h2>
                  </div>
                  <CopyButton value={allTagsText} label="Copy all tags (CSV)" />
                </div>

                <div className="mb-3 rounded-xl border border-line bg-bg/60 p-3 font-mono text-xs text-muted">
                  {allTagsText}
                </div>

                <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
                  {current.tags.map((item) => (
                    <div
                      key={item.tag}
                      className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg/50 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <Hash className="h-3 w-3 text-lime" />
                          <span className="truncate font-medium text-ink">{item.tag}</span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-muted">
                          {item.frequency > 0
                            ? `${item.frequency} top hits · ${formatCompact(item.avgViews)} avg`
                            : item.reason}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
                          item.score >= 80
                            ? "bg-lime/20 text-lime"
                            : "bg-panel text-muted"
                        }`}
                      >
                        {item.score}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              {current.contextTitles.length > 0 ? (
                <section className="rounded-2xl border border-line bg-panel/85 p-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                    Competing Rumble Context Used ({current.contextTitles.length} titles)
                  </p>
                  <ul className="mt-2 space-y-1.5 text-xs text-muted">
                    {current.contextTitles.map((title, i) => (
                      <li key={i} className="truncate">
                        <span className="font-mono text-ink/70">{i + 1}.</span> {title}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </>
          ) : null}
        </div>

        <aside className="space-y-3">
          {current ? <BestTimeWidget niche={current.resolvedKeyword} fallbackToAll /> : null}
          <div className="rounded-2xl border border-line bg-panel/90 p-4">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-lime" />
                <p className="text-sm font-semibold">Saved History</p>
              </div>
              <Badge>{history.length}</Badge>
            </div>
            {history.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted">
                Generated packages are automatically saved here so you can reload them anytime.
              </p>
            ) : (
              <div className="max-h-[680px] space-y-2 overflow-y-auto pr-1">
                {history.map((item) => {
                  const selected = current?.id === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-3 text-xs transition ${
                        selected
                          ? "border-lime bg-panel-2"
                          : "border-line bg-bg/60 hover:border-lime/40"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setCurrent(item);
                            setDescriptionText(item.description);
                            setInput(item.input);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate font-semibold text-ink">
                            {titleCase(item.resolvedKeyword)}
                          </p>
                          <p className="mt-0.5 truncate text-[11px] text-muted">
                            {item.titles[0]?.title ?? item.input}
                          </p>
                          <p className="mt-1 font-mono text-[10px] text-muted">
                            {item.category} · {item.tags.length} tags ·{" "}
                            {item.createdAt.slice(5, 16).replace("T", " ")}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteHistoryItem(item.id)}
                          className="text-muted hover:text-rose"
                          aria-label="Delete history item"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}

export function SeoGenerator() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted">Loading generator...</div>}>
      <SeoGeneratorInner />
    </Suspense>
  );
}
