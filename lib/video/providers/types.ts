import type { WordTiming } from "@/lib/video/timeline";

export type TTSResult = {
  audioPath: string;
  durationSeconds: number;
  durationInFrames: number;
  provider: "kokoro-http" | "kokoro-cli" | "system-tts" | "mock-wav";
  fallbackUsed: boolean;
  note: string;
};

export interface TTSProvider {
  synthesize(input: {
    text: string;
    outputPath: string;
    voice?: string;
    fps?: number;
  }): Promise<TTSResult>;
}

export type TranscriptResult = {
  words: WordTiming[];
  provider: "whisper-http" | "whisper-cli" | "estimated";
  fallbackUsed: boolean;
  note: string;
};

export interface TranscriptProvider {
  transcribe(input: {
    audioPath: string | null;
    scriptText: string;
    durationSeconds: number;
    fps?: number;
  }): Promise<TranscriptResult>;
}

export type AvatarResult = {
  type: "image" | "video";
  outputPath: string;
  transparent: boolean;
  mode: "musetalk" | "chromakey" | "static-glow";
  provider: "musetalk-http" | "ffmpeg-chromakey" | "static-portrait";
  fallbackUsed: boolean;
  note: string;
};

export interface AvatarProvider {
  prepareAvatar(input: {
    avatarAssetPath: string | null;
    avatarType: "image" | "video";
    audioPath: string | null;
    outputDir: string;
    chromaKeyColor?: string;
  }): Promise<AvatarResult>;
}
