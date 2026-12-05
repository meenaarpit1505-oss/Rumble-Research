import React from "react";
import { AbsoluteFill, Img, interpolate, useCurrentFrame } from "remotion";
import { findSceneAtFrame, type TimelineScene } from "../../lib/video/timeline";

type AnimatedBackgroundProps = {
  scenes: TimelineScene[];
};

function SceneSlide({
  scene,
  localFrame,
  opacity,
  sceneIndex,
  totalScenes,
}: {
  scene: TimelineScene;
  localFrame: number;
  opacity: number;
  sceneIndex: number;
  totalScenes: number;
}) {
  const duration = Math.max(1, scene.durationInFrames);
  const progress = Math.min(1, Math.max(0, localFrame / duration));

  const scale = interpolate(
    progress,
    [0, 1],
    [scene.kenBurns.zoomFrom, scene.kenBurns.zoomTo],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
  );
  const translateX = interpolate(progress, [0, 1], [0, scene.kenBurns.panX], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const translateY = interpolate(progress, [0, 1], [0, scene.kenBurns.panY], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const src = scene.imageSrc || "/video-demo/slide-1-architecture.svg";

  return (
    <AbsoluteFill style={{ opacity }}>
      {/* Blurred ambient backdrop */}
      <AbsoluteFill
        style={{
          backgroundColor: "#090c09",
          overflow: "hidden",
        }}
      >
        <Img
          src={src}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            filter: "blur(36px) brightness(0.32) saturate(1.2)",
            transform: `scale(${scale * 1.12})`,
          }}
        />
        <div
          style={{
            position: "absolute",
            inset: 0,
            background:
              "radial-gradient(1200px 600px at 15% 10%, rgba(198, 242, 90, 0.10), transparent 60%), linear-gradient(180deg, rgba(9,12,9,0.35) 0%, rgba(9,12,9,0.78) 100%)",
          }}
        />
      </AbsoluteFill>

      {/* Dark glassmorphic framing for sharp UI screenshots & diagrams */}
      <AbsoluteFill
        style={{
          padding: "46px 64px 128px 64px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <div
          style={{
            width: "100%",
            height: "100%",
            borderRadius: 28,
            border: "1.5px solid rgba(198, 242, 90, 0.24)",
            backgroundColor: "rgba(15, 21, 16, 0.76)",
            boxShadow: "0 28px 80px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.08)",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            position: "relative",
          }}
        >
          {/* Top glassmorphic window bar */}
          <div
            style={{
              height: 48,
              padding: "0 22px",
              borderBottom: "1px solid rgba(198, 214, 176, 0.14)",
              backgroundColor: "rgba(9, 12, 9, 0.72)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span
                style={{
                  width: 11,
                  height: 11,
                  borderRadius: "50%",
                  backgroundColor: "#fb7185",
                  display: "inline-block",
                }}
              />
              <span
                style={{
                  width: 11,
                  height: 11,
                  borderRadius: "50%",
                  backgroundColor: "#f5c451",
                  display: "inline-block",
                }}
              />
              <span
                style={{
                  width: 11,
                  height: 11,
                  borderRadius: "50%",
                  backgroundColor: "#c6f25a",
                  display: "inline-block",
                }}
              />
              <span
                style={{
                  marginLeft: 12,
                  color: "#e8f2e2",
                  fontSize: 17,
                  fontFamily: "monospace",
                  fontWeight: 600,
                  letterSpacing: "0.04em",
                }}
              >
                {scene.imageLabel || `Scene ${sceneIndex + 1}`}
              </span>
            </div>
            <div
              style={{
                color: "#c6f25a",
                fontSize: 15,
                fontFamily: "monospace",
                letterSpacing: "0.1em",
              }}
            >
              SCENE {String(sceneIndex + 1).padStart(2, "0")} / {String(totalScenes).padStart(2, "0")}
            </div>
          </div>

          {/* Crisp object-contain image viewport with Ken Burns transform */}
          <div
            style={{
              flex: 1,
              width: "100%",
              height: "100%",
              overflow: "hidden",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 18,
            }}
          >
            <Img
              src={src}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                transform: `scale(${scale}) translate(${translateX}px, ${translateY}px)`,
                transformOrigin: "center center",
              }}
            />
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}

export const AnimatedBackground: React.FC<AnimatedBackgroundProps> = ({ scenes }) => {
  const frame = useCurrentFrame();
  const { current, currentIndex, previous, localFrame } = findSceneAtFrame(scenes, frame);
  const crossfadeFrames = 14;

  const fadeInOpacity =
    previous && localFrame < crossfadeFrames
      ? interpolate(localFrame, [0, crossfadeFrames], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 1;

  return (
    <AbsoluteFill style={{ backgroundColor: "#090c09" }}>
      {previous && localFrame < crossfadeFrames ? (
        <SceneSlide
          scene={previous}
          localFrame={previous.durationInFrames - crossfadeFrames + localFrame}
          opacity={1}
          sceneIndex={Math.max(0, currentIndex - 1)}
          totalScenes={scenes.length}
        />
      ) : null}
      <SceneSlide
        scene={current}
        localFrame={localFrame}
        opacity={fadeInOpacity}
        sceneIndex={currentIndex}
        totalScenes={scenes.length}
      />
    </AbsoluteFill>
  );
};
