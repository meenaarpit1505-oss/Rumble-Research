import React from "react";
import { AbsoluteFill, Audio, Img, OffthreadVideo, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { brandFor, type StudioBrand } from "../lib/tv-news/brand";
import { shotAtFrame } from "../lib/tv-news/director";
import { smoothstep } from "../lib/tv-news/easing";
import { layoutFor } from "../lib/tv-news/layout";
import { breathScale, poseAtFrame } from "../lib/tv-news/motion";
import { stripCueTags } from "../lib/tv-news/emphasis";
import { isAnchorShot, type TvNewsShot, type TvNewsTimeline } from "../lib/tv-news/schema";

export type HeartlandReportProps = {
  timeline: TvNewsTimeline;
  graphicsOnly?: boolean;
};

const fontFace = `
@font-face { font-family: "Bebas Neue"; src: url("${staticFile("fonts/BebasNeue-Regular.ttf")}") format("truetype"); }
@font-face { font-family: "Oswald"; src: url("${staticFile("fonts/Oswald-Medium.ttf")}") format("truetype"); }
@font-face { font-family: "Inter"; src: url("${staticFile("fonts/Inter-Regular.ttf")}") format("truetype"); }
`;

function studioFiles(preset: string): { wall: string; desk: string } {
  if (preset === "heartland-night") return { wall: "/tv-news/night-wall.svg", desk: "/tv-news/night-desk.svg" };
  if (preset === "heartland-desk") return { wall: "/tv-news/desk-wall.svg", desk: "/tv-news/desk-desk.svg" };
  return { wall: "/tv-news/prime-wall.svg", desk: "/tv-news/prime-desk.svg" };
}

function mediaSrc(src: string | null | undefined): string | null {
  if (!src) return null;
  if (src.startsWith("/") || src.startsWith("http") || src.startsWith("data:")) return src;
  const name = src.split(/[/\\]/).pop();
  if (!name) return null;
  return `/api/media/${encodeURIComponent(name)}`;
}

function clockLabel(epochMs: number, frame: number, fps: number): string {
  const when = new Date(epochMs + (frame / fps) * 1000);
  const et = new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "America/New_York",
  }).format(when);
  const ist = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Asia/Kolkata",
  }).format(when);
  return `ET ${et}  IST ${ist}`;
}

const fontStack = '"Oswald", "Bebas Neue", "Inter", "Arial Narrow", Impact, sans-serif';

export const HeartlandReport: React.FC<HeartlandReportProps> = ({ timeline, graphicsOnly = false }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { shot, localFrame, index } = shotAtFrame(timeline.shots, frame);
  const brand = brandFor(timeline.preset);
  const layout = layoutFor(timeline.width, timeline.height);
  const files = studioFiles(timeline.preset);
  const shine = frame % (fps * 20) < fps * 0.35;
  const flash = shot.tag === "BREAKING" && localFrame < Math.round(fps * 0.08);
  const wipe = index > 0 && shot.paragraphStart && localFrame < Math.round(fps * 0.35);
  return (
    <AbsoluteFill style={{ background: graphicsOnly ? "transparent" : brand.wall, color: brand.ink, fontFamily: fontStack, overflow: "hidden" }}>
      <style>{fontFace}</style>
      {graphicsOnly ? null : (
        <Img
          src={files.wall}
          style={{ position: "absolute", width: "108%", height: "108%", left: "-4%", top: "-4%", objectFit: "cover", filter: "blur(6px)" }}
        />
      )}
      {graphicsOnly ? null : <StoryPlate shot={shot} localFrame={localFrame} />}
      {!graphicsOnly && (isAnchorShot(shot.type) || shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN") ? (
        <Anchor shot={shot} timeline={timeline} frame={frame} localFrame={localFrame} fps={fps} />
      ) : null}
      {!graphicsOnly && isAnchorShot(shot.type) ? (
        <Img src={files.desk} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      ) : null}
      {shot.type === "QUOTE_CARD" && shot.quote ? <QuotePlate shot={shot} brand={brand} /> : null}
      {shot.type === "DATA_CARD" && shot.data ? <DataPlate shot={shot} brand={brand} localFrame={localFrame} /> : null}
      {shot.type === "COLD_OPEN" || shot.type === "COMING_UP" || shot.type === "OUTRO" ? (
        <Bumper shot={shot} brand={brand} />
      ) : null}
      <Graphics shot={shot} timeline={timeline} brand={brand} frame={frame} localFrame={localFrame} fps={fps} shine={shine} layout={layout} />
      {wipe ? (
        <div
          style={{
            position: "absolute",
            left: `${smoothstep(localFrame / Math.max(1, fps * 0.35)) * 100}%`,
            top: 0,
            width: 36,
            height: "100%",
            background: brand.gold,
          }}
        />
      ) : null}
      {flash ? <AbsoluteFill style={{ background: "white", opacity: 0.85 }} /> : null}
      {!graphicsOnly && timeline.audio.src ? <Audio src={mediaSrc(timeline.audio.src) || timeline.audio.src} /> : null}
    </AbsoluteFill>
  );
};

const StoryPlate: React.FC<{ shot: TvNewsShot; localFrame: number }> = ({ shot, localFrame }) => {
  const src = mediaSrc(shot.visual?.src);
  if (!src || shot.type === "COLD_OPEN" || shot.type === "QUOTE_CARD" || shot.type === "DATA_CARD") return null;
  const progress = shot.durationInFrames <= 1 ? 0 : smoothstep(localFrame / shot.durationInFrames);
  const zoom = shot.kenBurns.zoomFrom + (shot.kenBurns.zoomTo - shot.kenBurns.zoomFrom) * progress;
  const full = shot.type === "FULLSCREEN_BROLL";
  const ots = shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN";
  const style: React.CSSProperties = full
    ? { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", transform: `scale(${zoom})` }
    : ots
      ? {
          position: "absolute",
          right: "4%",
          top: "16%",
          width: "46%",
          height: "42%",
          objectFit: "cover",
          borderRadius: 18,
          transform: `scale(${zoom})`,
          filter: "blur(1.5px)",
          boxShadow: "0 18px 40px rgba(0,0,0,0.45)",
        }
      : {
          position: "absolute",
          left: "14%",
          top: "10%",
          width: "72%",
          height: "46%",
          objectFit: "cover",
          transform: `scale(${zoom})`,
          filter: "blur(1.5px)",
        };
  return <Img src={src} style={style} />;
};

const Anchor: React.FC<{
  shot: TvNewsShot;
  timeline: TvNewsTimeline;
  frame: number;
  localFrame: number;
  fps: number;
}> = ({ shot, timeline, frame, localFrame, fps }) => {
  const video = mediaSrc(timeline.avatar.animatorSrc || timeline.avatar.lipsyncSrc);
  const blink = !video && timeline.blinkFrames.includes(frame);
  const src =
    mediaSrc(blink ? null : timeline.avatar.halfBodySrc || timeline.avatar.cutoutSrc || timeline.avatar.src) ||
    (blink ? "/tv-news/anchor-blink.svg" : "/tv-news/anchor.svg");
  const loud = timeline.loudness[Math.min(Math.max(0, timeline.loudness.length - 1), frame)] ?? 0;
  const cue = (kind: "stress" | "brows" | "smile" | "point") =>
    timeline.cues.some((item) => item.kind === kind && frame >= item.startFrame && frame <= item.endFrame);
  const pose = poseAtFrame({
    frame: localFrame,
    fps,
    energy: loud,
    stress: cue("stress"),
    brows: cue("brows"),
    smile: cue("smile"),
    point: cue("point"),
  });
  const breath = breathScale(localFrame, fps);
  const push = 1 + 0.04 * smoothstep(localFrame / Math.max(1, shot.durationInFrames));
  const width = shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN" ? "42%" : `${34 * shot.scale}%`;
  const base: React.CSSProperties = {
    position: "absolute",
    left: shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN" ? "4%" : "50%",
    bottom: shot.type === "OTS_BOX" ? "18%" : "12%",
    width,
    filter: "drop-shadow(0 18px 18px rgba(0,0,0,0.45))",
    transformOrigin: "center bottom",
  };
  if (video) {
    return (
      <OffthreadVideo
        src={video}
        style={{
          ...base,
          transform: `translateX(${shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN" ? 0 : "-50%"}) scale(${push})`,
        }}
      />
    );
  }
  return (
    <Img
      src={src}
      style={{
        ...base,
        transform: `translateX(${shot.type === "OTS_BOX" || shot.type === "SPLIT_SCREEN" ? 0 : "-50%"}) translate(${pose.shoulder}px, ${pose.nod * 3}px) scale(${breath * push}) rotate(${pose.tilt}deg)`,
      }}
    />
  );
};

const QuotePlate: React.FC<{ shot: TvNewsShot; brand: StudioBrand }> = ({ shot, brand }) => (
  <AbsoluteFill style={{ background: "rgba(5, 8, 16, 0.78)", justifyContent: "center", padding: "8% 12%" }}>
    <div style={{ fontSize: 64, lineHeight: 1.15, color: brand.ink }}>&ldquo;{shot.quote?.text}&rdquo;</div>
    <div style={{ marginTop: 28, fontSize: 28, color: brand.gold }}>
      {shot.quote?.speaker}
      {shot.quote?.date ? ` · ${shot.quote.date}` : ""}
      {shot.quote?.source ? ` · ${shot.quote.source}` : ""}
    </div>
  </AbsoluteFill>
);

const DataPlate: React.FC<{ shot: TvNewsShot; brand: StudioBrand; localFrame: number }> = ({ shot, brand, localFrame }) => {
  const points = shot.data?.points ?? [];
  const max = Math.max(...points.map((point) => Math.abs(point.value)), 1);
  const reveal = smoothstep(Math.min(1, localFrame / 18));
  if (shot.data?.kind === "bignum") {
    return (
      <AbsoluteFill style={{ background: "rgba(5, 8, 16, 0.82)", justifyContent: "center", alignItems: "center" }}>
        <div style={{ fontFamily: '"Bebas Neue", Oswald, sans-serif', fontSize: 160, color: brand.gold }}>{points[0]?.raw}</div>
        <div style={{ marginTop: 12, fontSize: 28 }}>{shot.data.label}</div>
      </AbsoluteFill>
    );
  }
  return (
    <AbsoluteFill style={{ background: "rgba(5, 8, 16, 0.82)", padding: "12% 10%", justifyContent: "center" }}>
      <div style={{ fontSize: 36, color: brand.gold, marginBottom: 24 }}>{shot.data?.label}</div>
      {points.map((point, index) => (
        <div key={point.raw} style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 14 }}>
          <div style={{ width: 180, fontSize: 22 }}>{point.raw}</div>
          <div style={{ flex: 1, height: shot.data?.kind === "line" ? 8 : 28, background: "rgba(255,255,255,0.08)", position: "relative" }}>
            <div
              style={{
                width: `${(Math.abs(point.value) / max) * 100 * (shot.data?.kind === "line" ? (localFrame > index * 4 ? 1 : 0) : reveal)}%`,
                height: "100%",
                background: brand.accent,
              }}
            />
          </div>
        </div>
      ))}
      {shot.data?.sourceUrl ? (
        <div style={{ marginTop: 12, fontSize: 18, color: brand.muted }}>{shot.data.sourceUrl}</div>
      ) : null}
    </AbsoluteFill>
  );
};

const Bumper: React.FC<{ shot: TvNewsShot; brand: StudioBrand }> = ({ shot, brand }) => (
  <AbsoluteFill style={{ background: "rgba(0,0,0,0.35)", justifyContent: "center", alignItems: "center", textAlign: "center" }}>
    <div style={{ fontSize: shot.type === "COLD_OPEN" ? 92 : 72, letterSpacing: 4, color: brand.gold }}>{shot.headline}</div>
    <div style={{ marginTop: 18, fontSize: 32, color: brand.ink }}>{shot.subhead}</div>
  </AbsoluteFill>
);

const Graphics: React.FC<{
  shot: TvNewsShot;
  timeline: TvNewsTimeline;
  brand: StudioBrand;
  frame: number;
  localFrame: number;
  fps: number;
  shine: boolean;
  layout: ReturnType<typeof layoutFor>;
}> = ({ shot, timeline, brand, frame, localFrame, fps, shine, layout }) => {
  const words = timeline.words.filter((word) => frame >= word.startFrame && frame <= word.endFrame);
  const phrase = timeline.words.filter(
    (word) => word.startFrame >= (words[0]?.startFrame ?? frame) - fps && word.endFrame <= (words[0]?.endFrame ?? frame) + fps * 2,
  );
  const caption = phrase.length > 0 ? phrase : [];
  const crawl = `${shot.headline || "Heartland Report"}   ·   FOLLOW ON RUMBLE   ·   `;
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {shot.tag ? (
        <div
          style={{
            position: "absolute",
            left: layout.tag.x,
            top: layout.tag.y,
            transform: `translateX(${(1 - smoothstep(Math.min(1, localFrame / 8))) * -28}px)`,
            minWidth: layout.tag.w,
            height: layout.tag.h,
            background: shot.tag === "COMING UP" ? brand.accent : brand.danger,
            color: "white",
            display: "flex",
            alignItems: "center",
            padding: "0 16px",
            fontSize: Math.max(16, layout.tag.h * 0.42),
            letterSpacing: 1,
          }}
        >
          {shot.tag}
        </div>
      ) : null}
      <div
        style={{
          position: "absolute",
          left: layout.bug.x,
          top: layout.bug.y,
          width: layout.bug.w,
          height: layout.bug.h,
          background: brand.gold,
          color: "#071426",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: Math.max(14, layout.bug.h * 0.34),
          letterSpacing: 1,
          boxShadow: shine ? "0 0 24px rgba(255,255,255,0.85)" : "none",
        }}
      >
        HEARTLAND REPORT
      </div>
      {shot.nameStrap ? (
        <div
          style={{
            position: "absolute",
            left: layout.nameStrap.x,
            top: layout.nameStrap.y,
            width: layout.nameStrap.w,
            height: layout.nameStrap.h,
            background: brand.gold,
            color: "#071426",
            display: "flex",
            alignItems: "center",
            padding: "0 12px",
            fontSize: Math.max(14, layout.nameStrap.h * 0.46),
          }}
        >
          {timeline.anchorName} | Heartland Report
        </div>
      ) : null}
      <div
        style={{
          position: "absolute",
          left: layout.lowerThird.x,
          top: layout.lowerThird.y,
          width: layout.lowerThird.w,
          height: layout.lowerThird.h,
          background: "rgba(6, 10, 16, 0.9)",
          borderLeft: `8px solid ${brand.gold}`,
          padding: "12px 18px",
          transform: `translateX(${(1 - smoothstep(Math.min(1, localFrame / 12))) * -100}%)`,
        }}
      >
        <div style={{ fontSize: Math.max(18, layout.lowerThird.h * 0.28) }}>{shot.headline}</div>
        <div style={{ marginTop: 6, fontSize: Math.max(14, layout.lowerThird.h * 0.18), color: brand.gold }}>{shot.subhead}</div>
      </div>
      {timeline.captionsEnabled ? (
        <div
          style={{
            position: "absolute",
            left: layout.captions.x,
            top: layout.captions.y,
            width: layout.captions.w,
            height: layout.captions.h,
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "center",
            textAlign: "center",
            fontSize: Math.max(18, layout.captions.h * 0.32),
            textShadow: "0 2px 8px rgba(0,0,0,0.8)",
          }}
        >
          {caption.length > 0
            ? caption.map((word) => (
                <span key={`${word.startFrame}-${word.word}`} style={{ color: frame >= word.startFrame && frame <= word.endFrame ? brand.gold : "white", marginRight: 8 }}>
                  {stripCueTags(word.word)}
                </span>
              ))
            : stripCueTags(shot.narration)}
        </div>
      ) : null}
      <div
        style={{
          position: "absolute",
          left: 0,
          top: layout.ticker.y,
          width: layout.ticker.w,
          height: layout.ticker.h,
          background: "rgba(0,0,0,0.78)",
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
        }}
      >
        <div style={{ whiteSpace: "nowrap", fontSize: Math.max(14, layout.ticker.h * 0.32), paddingLeft: `${100 - (frame % (fps * 12)) / (fps * 0.12)}%` }}>
          {crawl.repeat(4)}
          {shot.visual?.requiresCredit ? `  ${shot.visual.attribution}` : ""}
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          left: layout.clock.x,
          top: layout.clock.y,
          width: layout.clock.w,
          height: layout.clock.h,
          background: brand.danger,
          color: "white",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: Math.max(12, layout.clock.h * 0.28),
        }}
      >
        {clockLabel(timeline.clockEpochMs || Date.now(), frame, fps)}
      </div>
    </AbsoluteFill>
  );
};
