"use client";

export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-4 px-6">
      <p className="text-xs uppercase tracking-[0.22em] text-lime">Rumble Radar</p>
      <h1 className="text-3xl font-semibold">The desk hit an unexpected error.</h1>
      <p className="text-sm text-muted">{error.message || "Reload the page and try the pipeline again."}</p>
      <button
        type="button"
        onClick={reset}
        className="w-fit rounded-full bg-lime px-4 py-2 text-sm font-semibold text-bg"
      >
        Try again
      </button>
    </main>
  );
}
