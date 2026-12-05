import React from "react";
import { AbsoluteFill } from "remotion";
import type { Timeline } from "../lib/video/timeline";
import { AnimatedBackground } from "./components/AnimatedBackground";
import { AudioTrack } from "./components/AudioTrack";
import { AvatarOverlay } from "./components/AvatarOverlay";
import { DynamicCaptions } from "./components/DynamicCaptions";

export type ExplainerVideoProps = {
  timeline: Timeline;
};

export const ExplainerVideo: React.FC<ExplainerVideoProps> = ({ timeline }) => {
  return (
    <AbsoluteFill style={{ backgroundColor: "#090c09" }}>
      <AnimatedBackground scenes={timeline.scenes} />
      <AvatarOverlay
        avatar={timeline.avatar}
        scenes={timeline.scenes}
        words={timeline.words}
      />
      <DynamicCaptions
        words={timeline.words}
        scenes={timeline.scenes}
        captionStyle={timeline.captionStyle}
      />
      <AudioTrack audio={timeline.audio} />
    </AbsoluteFill>
  );
};
