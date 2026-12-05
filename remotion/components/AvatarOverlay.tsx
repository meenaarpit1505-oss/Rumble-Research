import React from "react";
import {
  AbsoluteFill,
  Img,
  OffthreadVideo,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import {
  findSceneAtFrame,
  normalizePipCorner,
  type TimelineAvatar,
  type TimelineScene,
  type WordTiming,
} from "../../lib/video/timeline";

type AvatarOverlayProps = {
  avatar: TimelineAvatar;
  scenes: TimelineScene[];
  words: WordTiming[];
};

function computeLayoutTarget(
  scene: TimelineScene,
  width: number,
  height: number,
): {
  x: number;
  y: number;
  size: number;
  borderRadius: number;
  backdropDim: number;
} {
  if (scene.avatarLayout === "hero") {
    const size = 470;
    return {
      x: Math.round((width - size) / 2),
      y: Math.round((height - size) / 2 - 36),
      size,
      borderRadius: 48,
      backdropDim: 0.56,
    };
  }

  const baseSize = 248;
  const size = Math.round(baseSize * (scene.pipScale || 1));
  const corner = normalizePipCorner(scene.pipCorner);
  const marginX = 52;
  const marginY = 46;
  const x = corner === "bottom-left" ? marginX : width - size - marginX;
  const y = height - size - marginY;
  const borderRadius = scene.pipShape === "circle" ? Math.round(size / 2) : 28;

  return {
    x,
    y,
    size,
    borderRadius,
    backdropDim: 0,
  };
}

export const AvatarOverlay: React.FC<AvatarOverlayProps> = ({ avatar, scenes, words }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const { current, previous, localFrame } = findSceneAtFrame(scenes, frame);

  const target = computeLayoutTarget(current, width, height);
  const prevTarget = previous ? computeLayoutTarget(previous, width, height) : target;

  const transitionSpring = spring({
    frame: localFrame,
    fps,
    config: {
      damping: 16,
      stiffness: 120,
      mass: 0.85,
    },
  });

  const x = interpolate(transitionSpring, [0, 1], [prevTarget.x, target.x]);
  const y = interpolate(transitionSpring, [0, 1], [prevTarget.y, target.y]);
  const size = interpolate(transitionSpring, [0, 1], [prevTarget.size, target.size]);
  const borderRadius = interpolate(
    transitionSpring,
    [0, 1],
    [prevTarget.borderRadius, target.borderRadius],
  );
  const backdropDim = interpolate(
    transitionSpring,
    [0, 1],
    [prevTarget.backdropDim, target.backdropDim],
  );

  // Check if a word is actively spoken on this frame to drive subtle "talking" pulse & glow
  const isSpeaking = words.some((w) => frame >= w.startFrame && frame <= w.endFrame);
  const pulseWave = isSpeaking ? (Math.sin(frame * 0.72) + 1) * 0.5 : 0;
  const talkingScale = 1 + pulseWave * 0.032;
  const glowAlpha = isSpeaking ? 0.35 + pulseWave * 0.45 : 0.18;

  const src = avatar.src || "/video-demo/avatar-presenter.svg";

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {/* Dim background slightly when Avatar is in Hero mode */}
      {backdropDim > 0.01 ? (
        <AbsoluteFill
          style={{
            backgroundColor: `rgba(9, 12, 9, ${backdropDim})`,
            backdropFilter: `blur(${Math.round(backdropDim * 8)}px)`,
          }}
        />
      ) : null}

      <div
        style={{
          position: "absolute",
          left: x,
          top: y,
          width: size,
          height: size,
          borderRadius,
          overflow: "hidden",
          transform: `scale(${talkingScale})`,
          transformOrigin: "center center",
          border: `3px solid rgba(198, 242, 90, ${Math.min(1, glowAlpha + 0.35)})`,
          backgroundColor: avatar.transparent ? "rgba(18, 24, 18, 0.72)" : "#121812",
          boxShadow: `0 18px 48px rgba(0, 0, 0, 0.65), 0 0 ${Math.round(22 + pulseWave * 26)}px rgba(198, 242, 90, ${glowAlpha})`,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {avatar.type === "video" ? (
          <OffthreadVideo
            src={src}
            muted
            transparent={avatar.transparent}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />
        ) : (
          <Img
            src={src}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />
        )}

        {/* Subtle audio waveform indicator bar at bottom of avatar frame */}
        <div
          style={{
            position: "absolute",
            bottom: 12,
            left: "50%",
            transform: "translateX(-50%)",
            display: "flex",
            alignItems: "center",
            gap: 4,
            padding: "4px 10px",
            borderRadius: 999,
            backgroundColor: "rgba(9, 12, 9, 0.78)",
            border: "1px solid rgba(198, 242, 90, 0.35)",
          }}
        >
          {[0, 1, 2, 3, 4].map((bar) => {
            const barWave = isSpeaking
              ? 6 + Math.abs(Math.sin(frame * 0.65 + bar * 1.1)) * 12
              : 4;
            return (
              <span
                key={bar}
                style={{
                  width: 3,
                  height: Math.round(barWave),
                  borderRadius: 2,
                  backgroundColor: "#c6f25a",
                  display: "inline-block",
                }}
              />
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};
