import React, { useMemo } from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import {
  findActiveCaptionPhrase,
  findSceneAtFrame,
  groupWordsIntoPhrases,
  type CaptionStyle,
  type TimelineScene,
  type WordTiming,
} from "../../lib/video/timeline";

type DynamicCaptionsProps = {
  words: WordTiming[];
  scenes: TimelineScene[];
  captionStyle: CaptionStyle;
};

export const DynamicCaptions: React.FC<DynamicCaptionsProps> = ({
  words,
  scenes,
  captionStyle,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const phrases = useMemo(
    () => groupWordsIntoPhrases(words, captionStyle.maxWordsPerPhrase || 5),
    [words, captionStyle.maxWordsPerPhrase],
  );

  const { current: currentScene } = findSceneAtFrame(scenes, frame);
  if (!captionStyle.enabled || currentScene.captionsEnabled === false) {
    return null;
  }

  const active = findActiveCaptionPhrase(phrases, frame);
  if (!active) return null;

  const { phrase, activeWordIndex } = active;
  const phraseLocalFrame = Math.max(0, frame - phrase.startFrame);
  const pop = spring({
    frame: phraseLocalFrame,
    fps,
    config: { damping: 18, stiffness: 200, mass: 0.6 },
  });
  const translateY = interpolate(pop, [0, 1], [14, 0]);
  const opacity = interpolate(pop, [0, 1], [0.25, 1]);

  // Keep captions safely centered and clear of bottom-left/bottom-right PiP
  const bottomOffset = Math.max(54, captionStyle.bottomOffsetPx || 76);

  return (
    <AbsoluteFill
      style={{
        pointerEvents: "none",
        justifyContent: "flex-end",
        alignItems: "center",
        paddingBottom: bottomOffset,
      }}
    >
      <div
        style={{
          maxWidth: 1120,
          padding: "16px 30px",
          borderRadius: 22,
          backgroundColor: captionStyle.backgroundColor || "rgba(9, 12, 9, 0.86)",
          border: "1.5px solid rgba(198, 242, 90, 0.34)",
          boxShadow: "0 18px 42px rgba(0, 0, 0, 0.72)",
          transform: `translateY(${translateY}px)`,
          opacity,
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "center",
          gap: "10px 14px",
        }}
      >
        {phrase.words.map((item, idx) => {
          const isCurrent = idx === activeWordIndex;
          const isPast = idx < activeWordIndex;
          return (
            <span
              key={`${item.word}-${item.startFrame}-${idx}`}
              style={{
                fontSize: captionStyle.fontSize || 44,
                fontWeight: 800,
                fontFamily: "sans-serif",
                letterSpacing: "-0.01em",
                padding: isCurrent ? "3px 12px" : "3px 4px",
                borderRadius: 12,
                backgroundColor: isCurrent
                  ? captionStyle.highlightColor || "#c6f25a"
                  : "transparent",
                color: isCurrent
                  ? "#090c09"
                  : isPast
                    ? captionStyle.textColor || "#f4f9f0"
                    : "rgba(232, 242, 226, 0.72)",
                transform: isCurrent ? "scale(1.06)" : "scale(1)",
                display: "inline-block",
              }}
            >
              {item.word}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
