import React from "react";
import { Composition } from "remotion";
import { defaultKenBurnsForIndex, type Timeline } from "../lib/video/timeline";
import { directScript } from "../lib/tv-news/director";
import { ExplainerVideo, type ExplainerVideoProps } from "./ExplainerVideo";
import { HeartlandReport, type HeartlandReportProps } from "./HeartlandReport";

const defaultTimeline: Timeline = {
  fps: 30,
  width: 1920,
  height: 1080,
  durationInFrames: 180,
  audio: {
    src: null,
    durationInFrames: 180,
    kind: "mock",
  },
  avatar: {
    type: "image",
    src: "/video-demo/avatar-presenter.svg",
    transparent: true,
    mode: "static-glow",
  },
  scenes: [
    {
      id: "scene-1",
      startFrame: 0,
      durationInFrames: 180,
      imageId: "demo-asset-bg-1",
      imageSrc: "/video-demo/slide-1-architecture.svg",
      imageLabel: "1. Local-First Render Architecture",
      narration: "Welcome back to Rumble Radar.",
      avatarLayout: "hero",
      pipCorner: "bottom-right",
      pipShape: "circle",
      pipScale: 1,
      captionsEnabled: true,
      kenBurns: defaultKenBurnsForIndex(0),
    },
  ],
  words: [
    { word: "Welcome", startFrame: 0, endFrame: 25 },
    { word: "back", startFrame: 26, endFrame: 50 },
    { word: "to", startFrame: 51, endFrame: 70 },
    { word: "Rumble", startFrame: 71, endFrame: 115 },
    { word: "Radar.", startFrame: 116, endFrame: 170 },
  ],
  captionStyle: {
    enabled: true,
    fontSize: 44,
    highlightColor: "#c6f25a",
    textColor: "#f4f9f0",
    backgroundColor: "rgba(9, 12, 9, 0.84)",
    maxWordsPerPhrase: 5,
    bottomOffsetPx: 76,
  },
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
    <Composition
      id="ExplainerVideo"
      component={ExplainerVideo}
      durationInFrames={defaultTimeline.durationInFrames}
      fps={30}
      width={1920}
      height={1080}
      defaultProps={{
        timeline: defaultTimeline,
      }}
      calculateMetadata={({ props }: { props: ExplainerVideoProps }) => {
        const tl = props?.timeline ?? defaultTimeline;
        return {
          durationInFrames: Math.max(30, tl.durationInFrames || 300),
          fps: tl.fps || 30,
          width: tl.width || 1920,
          height: tl.height || 1080,
        };
      }}
    />
    <Composition
      id="HeartlandReport"
      component={HeartlandReport}
      durationInFrames={300}
      fps={30}
      width={1920}
      height={1080}
      defaultProps={{
        timeline: directScript("Good evening from Heartland Report. This is the desk.", { nowMs: 0 }),
      }}
      calculateMetadata={({ props }: { props: HeartlandReportProps }) => {
        const tl = props?.timeline;
        return {
          durationInFrames: Math.max(30, tl?.durationInFrames || 300),
          fps: tl?.fps || 30,
          width: tl?.width || 1920,
          height: tl?.height || 1080,
        };
      }}
    />
    </>
  );
};
