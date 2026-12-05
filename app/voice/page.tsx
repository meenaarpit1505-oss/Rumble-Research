"use client";

import { useEffect, useState } from "react";
import { SiteNav } from "@/components/site-nav";
import { Button } from "@/components/ui/button";

type Profile = {
  provider: string;
  samplePath: string | null;
  rate: number;
  emphasis: number;
  elevenVoiceId: string;
};

export default function VoicePage() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [estimate, setEstimate] = useState<string | null>(null);
  const [sentence, setSentence] = useState("Good evening. This is a Heartland Report voice check.");

  useEffect(() => {
    void fetch("/api/video/tv-news/voice-profile", { cache: "no-store" })
      .then((res) => res.json())
      .then((body: { profile?: Profile; estimate?: { note: string } }) => {
        if (body.profile) setProfile(body.profile);
        if (body.estimate) setEstimate(body.estimate.note);
      })
      .catch(() => setNote("Voice profile could not be loaded."));
  }, []);

  async function send(form: FormData) {
    const res = await fetch("/api/video/tv-news/voice-profile", { method: "POST", body: form });
    const body = (await res.json()) as { note?: string; error?: string; estimate?: { note: string }; profile?: Profile };
    setNote(body.error || body.note || "Saved.");
    if (body.profile) setProfile(body.profile);
    if (body.estimate) setEstimate(body.estimate.note);
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-5 bg-[#071426] px-4 py-6 text-[#f7f1e4]">
      <SiteNav />
      <section className="rounded-2xl border border-[#d4a24c]/40 bg-[#0d1c33] p-5">
        <p className="text-xs uppercase tracking-[0.2em] text-[#d4a24c]">Heartland Report</p>
        <h1 className="mt-1 text-2xl font-semibold">Voice profile</h1>
        <p className="mt-2 text-sm text-[#c9b89a]">
          Upload 20 to 60 seconds of your voice. The sample stays in storage/voices and is not committed. Chatterbox is the free commercial-use default. ElevenLabs is optional and spends credits on preview.
        </p>
        <label className="mt-4 block text-sm">
          Sample
          <input
            className="mt-1 block"
            type="file"
            accept="audio/mpeg,audio/wav,audio/mp4"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              const form = new FormData();
              form.set("action", "sample");
              form.set("file", file);
              void send(form);
            }}
          />
        </label>
        <p className="mt-2 text-xs text-[#c9b89a]">{profile?.samplePath ? `Sample stored as ${profile.samplePath}` : "No sample yet."}</p>
        <label className="mt-4 block text-sm">
          Default provider
          <select
            className="mt-1 w-full rounded-xl border border-[#d4a24c]/30 bg-[#071426] px-3 py-2"
            value={profile?.provider || "chatterbox"}
            onChange={(event) => {
              const form = new FormData();
              form.set("action", "save");
              form.set("provider", event.target.value);
              void send(form);
            }}
          >
            <option value="chatterbox">Chatterbox (local, MIT, free)</option>
            <option value="openvoice">OpenVoice V2 (local, MIT, free)</option>
            <option value="elevenlabs">ElevenLabs (paid)</option>
            <option value="upload">Recording or uploaded narration</option>
            <option value="kokoro">Kokoro</option>
            <option value="edge-tts">edge-tts</option>
          </select>
        </label>
        <label className="mt-3 block text-sm">
          Speaking rate {profile?.rate ?? 1}
          <input
            type="range"
            min={0.8}
            max={1.2}
            step={0.05}
            value={profile?.rate ?? 1}
            onChange={(event) => setProfile((current) => (current ? { ...current, rate: Number(event.target.value) } : current))}
            onMouseUp={(event) => {
              const form = new FormData();
              form.set("action", "save");
              form.set("rate", (event.target as HTMLInputElement).value);
              void send(form);
            }}
          />
        </label>
        <label className="mt-3 block text-sm">
          Test sentence
          <textarea className="mt-1 h-24 w-full rounded-xl border border-[#d4a24c]/30 bg-[#071426] px-3 py-2" value={sentence} onChange={(event) => setSentence(event.target.value)} />
        </label>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            type="button"
            onClick={() => {
              const form = new FormData();
              form.set("action", "preview");
              form.set("text", sentence);
              form.set("provider", profile?.provider || "chatterbox");
              void send(form);
            }}
          >
            Preview
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const form = new FormData();
              form.set("action", "eleven");
              void send(form);
            }}
          >
            Create ElevenLabs voice
          </Button>
        </div>
        {estimate ? <p className="mt-3 text-sm text-[#d4a24c]">{estimate}</p> : null}
        {note ? <p className="mt-2 text-sm">{note}</p> : null}
      </section>
    </main>
  );
}
