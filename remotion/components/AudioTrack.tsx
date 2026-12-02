import React from "react";
import { Audio } from "remotion";
import type { TimelineAudio } from "../../lib/video/timeline";

type AudioTrackProps = {
  audio: TimelineAudio;
};

export const AudioTrack: React.FC<AudioTrackProps> = ({ audio }) => {
  if (!audio?.src) return null;
  return <Audio src={audio.src} />;
};
