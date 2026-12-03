import { createHash } from "crypto";
import { existsSync } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { runFfmpeg } from "@/lib/media/ffmpeg";
import type { AvatarStyle } from "@/lib/tv-news/schema";

export type ChannelAvatarProfile = {
  channel: string;
  style: AvatarStyle;
  sourceHash: string;
  animeRef: string;
};

const DEFAULT_PROFILE: ChannelAvatarProfile = {
  channel: "heartland",
  style: "realistic",
  sourceHash: "",
  animeRef: "",
};

export function avatarRoot(root?: string): string {
  return root || process.env.AVATAR_PROFILE_DIR?.trim() || path.join(process.cwd(), "storage", "avatars");
}

export function avatarProfilePath(channel = "heartland", root?: string): string {
  const safe = channel.replace(/[^a-z0-9_-]/gi, "").slice(0, 40) || "heartland";
  return path.join(avatarRoot(root), safe, "profile.json");
}

export async function loadChannelAvatarStyle(input?: { channel?: string; root?: string }): Promise<ChannelAvatarProfile> {
  const channel = input?.channel || "heartland";
  try {
    const raw = JSON.parse(await readFile(avatarProfilePath(channel, input?.root), "utf8")) as Partial<ChannelAvatarProfile>;
    const style = raw.style === "anime" ? "anime" : "realistic";
    return { ...DEFAULT_PROFILE, ...raw, channel, style };
  } catch {
    return { ...DEFAULT_PROFILE, channel };
  }
}

export async function saveChannelAvatarStyle(input: {
  style: AvatarStyle;
  channel?: string;
  root?: string;
  sourceHash?: string;
  animeRef?: string;
}): Promise<ChannelAvatarProfile> {
  const channel = input.channel || "heartland";
  const current = await loadChannelAvatarStyle({ channel, root: input.root });
  const next: ChannelAvatarProfile = {
    ...current,
    channel,
    style: input.style,
    sourceHash: input.sourceHash ?? current.sourceHash,
    animeRef: input.animeRef ?? current.animeRef,
  };
  const dest = avatarProfilePath(channel, input.root);
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, JSON.stringify(next, null, 2), "utf8");
  return next;
}

/**
 * One anime plate per source photo. A second call with the same bytes returns the same file.
 * This is a deterministic grade plus an edge overlay, not a new generated face.
 */
export async function ensureAnimeReference(sourcePath: string, input?: { channel?: string; root?: string }): Promise<string | null> {
  if (!sourcePath || !existsSync(sourcePath)) return null;
  const bytes = await readFile(sourcePath);
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const channel = input?.channel || "heartland";
  const dest = path.join(avatarRoot(input?.root), channel.replace(/[^a-z0-9_-]/gi, "") || "heartland", `anime-${hash}.png`);
  if (!existsSync(dest)) {
    await mkdir(path.dirname(dest), { recursive: true });
    await runFfmpeg([
      "-i",
      sourcePath,
      "-filter_complex",
      "[0:v]scale=720:960:force_original_aspect_ratio=increase,crop=720:960,split[base][edge];[base]eq=saturation=1.7:contrast=1.28:gamma=0.96,unsharp=5:5:0.6[color];[edge]edgedetect=low=0.08:high=0.3,eq=contrast=1.4[line];[color][line]blend=all_mode=overlay:all_opacity=0.28",
      "-frames:v",
      "1",
      dest,
    ]);
  }
  const profile = await loadChannelAvatarStyle({ channel, root: input?.root });
  if (profile.animeRef !== dest || profile.sourceHash !== hash) {
    await saveChannelAvatarStyle({
      style: profile.style,
      channel,
      root: input?.root,
      sourceHash: hash,
      animeRef: dest,
    });
  }
  return dest;
}
