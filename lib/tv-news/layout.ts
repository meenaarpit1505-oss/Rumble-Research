export type Band = { x: number; y: number; w: number; h: number };

export type NewsLayout = {
  width: number;
  height: number;
  bug: Band;
  tag: Band;
  lowerThird: Band;
  nameStrap: Band;
  ticker: Band;
  clock: Band;
  captions: Band;
  videoWall: Band;
  desk: Band;
};

/** Reference bands at 1920×1080. Captions end above the lower third. */
const REF: NewsLayout = {
  width: 1920,
  height: 1080,
  bug: { x: 1508, y: 28, w: 376, h: 64 },
  tag: { x: 36, y: 28, w: 300, h: 52 },
  lowerThird: { x: 40, y: 860, w: 1500, h: 136 },
  nameStrap: { x: 40, y: 808, w: 640, h: 48 },
  ticker: { x: 0, y: 1004, w: 1640, h: 76 },
  clock: { x: 1640, y: 1004, w: 280, h: 76 },
  captions: { x: 160, y: 700, w: 1600, h: 96 },
  videoWall: { x: 250, y: 96, w: 1420, h: 520 },
  desk: { x: 0, y: 690, w: 1920, h: 390 },
};

function scaleBand(band: Band, sx: number, sy: number): Band {
  return {
    x: Math.round(band.x * sx),
    y: Math.round(band.y * sy),
    w: Math.round(band.w * sx),
    h: Math.round(band.h * sy),
  };
}

export function layoutFor(width = 1920, height = 1080): NewsLayout {
  const sx = width / REF.width;
  const sy = height / REF.height;
  return {
    width,
    height,
    bug: scaleBand(REF.bug, sx, sy),
    tag: scaleBand(REF.tag, sx, sy),
    lowerThird: scaleBand(REF.lowerThird, sx, sy),
    nameStrap: scaleBand(REF.nameStrap, sx, sy),
    ticker: scaleBand(REF.ticker, sx, sy),
    clock: scaleBand(REF.clock, sx, sy),
    captions: scaleBand(REF.captions, sx, sy),
    videoWall: scaleBand(REF.videoWall, sx, sy),
    desk: scaleBand(REF.desk, sx, sy),
  };
}

export function captionsClearOfGraphics(layout: NewsLayout = layoutFor()): boolean {
  const captionBottom = layout.captions.y + layout.captions.h;
  const tagRight = layout.tag.x + layout.tag.w;
  return (
    captionBottom <= layout.nameStrap.y &&
    captionBottom <= layout.lowerThird.y &&
    captionBottom <= layout.ticker.y &&
    layout.nameStrap.y + layout.nameStrap.h <= layout.lowerThird.y &&
    layout.bug.x >= tagRight - 1 &&
    layout.clock.x >= layout.ticker.x
  );
}

/** Steps the compositor must paint, back to front. The desk is after the avatar. */
export function compositeSteps(): string[] {
  return ["wall", "video-wall", "avatar", "desk", "graphics", "captions"];
}
