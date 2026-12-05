import { copyFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { videoAssetsDir } from "@/lib/storage";
import { buildLocalStoryboard, type BackgroundAssetInput } from "@/lib/video/storyboard";
import { writeMockSpeechWav } from "@/lib/video/providers/tts";
import type { Timeline } from "@/lib/video/timeline";

export const DEMO_SCRIPT = `Welcome back to Rumble Radar. Today we are doing a complete technical breakdown of our local-first AI video pipeline, and how it cuts cloud rendering costs down to zero dollars.

First, look at the system architecture. Instead of paying per-minute fees to cloud avatar SaaS tools, the Next.js dashboard queues jobs to your local or Railway worker over a bearer-authenticated API.

Second, let's inspect the benchmark telemetry. Cloud avatar and rendering APIs charge four to fifteen dollars for a ten-minute 1080p video, whereas our local Kokoro TTS, Whisper word-level alignment, and Remotion compositor run 100% free on your own hardware.

Third, inside the Remotion frame compositor, four deterministic layers work in lockstep: a glassmorphic Ken Burns background, a spring-animated talking avatar that smoothly transitions from Hero mode into a corner PiP, phrase-grouped dynamic captions, and the master voiceover track.

Finally, looking at Rumble audience retention curves, opening with a centered Hero presenter hook before dropping into crisp diagram walkthroughs keeps viewer retention above seventy-four percent all the way to the call to action.`;

export const DEMO_INSTRUCTION =
  "65-second technical deep dive: avatar big in the intro and outro (hero layout), bottom-right & bottom-left PiP for the middle architecture and benchmark diagrams, with word-highlighted captions on.";

export const DEMO_BACKGROUNDS: BackgroundAssetInput[] = [
  {
    id: "demo-asset-bg-1",
    src: "/video-demo/slide-1-architecture.svg",
    label: "1. Local-First Render Architecture",
    order: 0,
  },
  {
    id: "demo-asset-bg-2",
    src: "/video-demo/slide-2-benchmarks.svg",
    label: "2. Cloud SaaS vs Local Benchmarks",
    order: 1,
  },
  {
    id: "demo-asset-bg-3",
    src: "/video-demo/slide-3-remotion-pipeline.svg",
    label: "3. Remotion 4-Layer Frame Compositor",
    order: 2,
  },
  {
    id: "demo-asset-bg-4",
    src: "/video-demo/slide-4-rumble-growth.svg",
    label: "4. Rumble Retention & CPM Curve",
    order: 3,
  },
];

export const DEMO_AVATAR = {
  id: "demo-asset-avatar",
  type: "image" as const,
  src: "/video-demo/avatar-presenter.svg",
  label: "AI Tech Host Portrait",
  transparent: true,
  mode: "static-glow" as const,
};

export const DEMO_AUDIO_FILENAME = "demo-explainer-voice.wav";

export async function ensureDemoAssetsOnDisk(): Promise<{
  audioPath: string;
  audioHref: string;
  timeline: Timeline;
}> {
  const dir = videoAssetsDir();
  await mkdir(dir, { recursive: true });

  // Copy demo SVGs into videoAssetsDir so they can also be served via /api/media/[name]
  const publicDemoDir = path.resolve(process.cwd(), "public", "video-demo");
  const demoFiles = [
    "slide-1-architecture.svg",
    "slide-2-benchmarks.svg",
    "slide-3-remotion-pipeline.svg",
    "slide-4-rumble-growth.svg",
    "avatar-presenter.svg",
  ];
  for (const file of demoFiles) {
    const srcFile = path.join(publicDemoDir, file);
    const destFile = path.join(dir, file);
    if (existsSync(srcFile)) {
      await copyFile(srcFile, destFile).catch(() => undefined);
    }
  }

  const built = buildLocalStoryboard({
    script: DEMO_SCRIPT,
    instruction: DEMO_INSTRUCTION,
    backgrounds: DEMO_BACKGROUNDS,
    avatar: {
      type: DEMO_AVATAR.type,
      src: DEMO_AVATAR.src,
      transparent: DEMO_AVATAR.transparent,
      mode: DEMO_AVATAR.mode,
    },
    fps: 30,
  });

  const durationSeconds = built.timeline.durationInFrames / built.timeline.fps;
  const audioPath = path.join(dir, DEMO_AUDIO_FILENAME);
  if (!existsSync(audioPath)) {
    await writeMockSpeechWav(audioPath, durationSeconds, DEMO_SCRIPT);
  }

  const audioHref = `/api/media/${DEMO_AUDIO_FILENAME}`;
  const timeline: Timeline = {
    ...built.timeline,
    audio: {
      src: audioHref,
      durationInFrames: built.timeline.durationInFrames,
      kind: "mock",
    },
  };

  return {
    audioPath,
    audioHref,
    timeline,
  };
}
