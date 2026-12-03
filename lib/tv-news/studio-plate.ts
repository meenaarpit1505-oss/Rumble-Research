/** Shallow depth of field for the Heartland set. The plate itself does not pan. */

export function wallBlurSigma(width: number): number {
  return width >= 1280 ? 6 : 1.2;
}

export function insetBlurSigma(width: number): number {
  return width >= 1280 ? 1.4 : 0.4;
}

export function deskBlurSigma(): number {
  return 0;
}

export function plateFilter(role: "wall" | "desk" | "video-wall" | "fullscreen", width: number): string {
  if (role === "desk" || role === "fullscreen") return "";
  const sigma = role === "wall" ? wallBlurSigma(width) : insetBlurSigma(width);
  return `gblur=sigma=${sigma.toFixed(2)}`;
}

export const PLATE_CAMERA = "static";
