/** Tier A talking-head drivers. All of these are deterministic and CPU-only. */

export function rmsEnvelope(samples: ArrayLike<number>, sampleRate: number, fps: number): number[] {
  const rate = Math.max(1, sampleRate);
  const frameRate = Math.max(1, fps);
  const samplesPerFrame = Math.max(1, Math.floor(rate / frameRate));
  const frames: number[] = [];
  for (let index = 0; index < samples.length; index += samplesPerFrame) {
    const end = Math.min(samples.length, index + samplesPerFrame);
    let sum = 0;
    for (let cursor = index; cursor < end; cursor += 1) {
      const value = samples[cursor] / 32768;
      sum += value * value;
    }
    const rms = Math.sqrt(sum / Math.max(1, end - index));
    frames.push(Math.max(0, Math.min(1, rms / 0.2)));
  }
  return frames;
}

/** Chest breath plus a slower shoulder shift. Both keep running through pauses. */
export function breathScale(frame: number, fps: number): number {
  const t = frame / Math.max(1, fps);
  const chest = 0.0042 * Math.sin((2 * Math.PI * t) / 3.8);
  const shoulder = 0.0018 * Math.sin((2 * Math.PI * t) / 5.6 + 0.7);
  return 1 + chest + shoulder;
}

export function shoulderShift(frame: number, fps: number): number {
  const t = frame / Math.max(1, fps);
  return 3.2 * Math.sin((2 * Math.PI * t) / 5.6 + 0.4);
}

/** Blinks last about 120ms and land every 3–5 seconds, with a changing gap. */
export function blinkFrames(durationInFrames: number, fps: number): number[] {
  const frames: number[] = [];
  const closed = Math.max(2, Math.round(0.12 * fps));
  let cursor = Math.round(3.15 * fps);
  let step = 0;
  while (cursor < durationInFrames) {
    for (let offset = 0; offset < closed && cursor + offset < durationInFrames; offset += 1) {
      frames.push(cursor + offset);
    }
    step += 1;
    const jitter = ((step * 13) % 17) / 10;
    const gapSeconds = 3.15 + jitter;
    cursor += Math.round(gapSeconds * fps);
  }
  return frames;
}

export function blinkGapsSeconds(frames: number[], fps: number): number[] {
  if (frames.length === 0) return [];
  const starts: number[] = [frames[0]];
  for (let index = 1; index < frames.length; index += 1) {
    if (frames[index] > frames[index - 1] + 1) starts.push(frames[index]);
  }
  const gaps: number[] = [];
  for (let index = 1; index < starts.length; index += 1) {
    gaps.push((starts[index] - starts[index - 1]) / fps);
  }
  return gaps;
}

export type HeadPose = {
  nod: number;
  tilt: number;
  brow: number;
  smile: number;
  point: number;
  breath: number;
  shoulder: number;
};

/** Idle motion plus stress, pitch, and cue tags. The head is not driven by volume alone. */
export function poseAtFrame(input: {
  frame: number;
  fps: number;
  energy?: number;
  pitchPeak?: boolean;
  stress?: boolean;
  brows?: boolean;
  smile?: boolean;
  point?: boolean;
}): HeadPose {
  const fps = Math.max(1, input.fps);
  const t = input.frame / fps;
  const energy = input.energy ?? 0;
  const idleNod = 0.7 * Math.sin(t * 1.37) + 0.35 * Math.sin(t * 0.51 + 0.4);
  const idleTilt = 0.55 * Math.sin(t * 1.11 + 0.2) + 0.28 * Math.sin(t * 0.46);
  const stressed = Boolean(input.stress || input.pitchPeak || energy >= 0.72);
  const nod = idleNod + (stressed ? (energy > 0.9 || input.pitchPeak ? -2.6 : -1.45) : 0);
  const tilt = idleTilt + (input.stress ? 1.15 : 0) + (input.pitchPeak ? -0.85 : 0);
  return {
    nod,
    tilt,
    brow: input.brows || input.stress ? 1 : 0,
    smile: input.smile ? 1 : 0,
    point: input.point ? 1 : 0,
    breath: breathScale(input.frame, fps),
    shoulder: shoulderShift(input.frame, fps),
  };
}

export function emphasisTilt(loudness: number, frame = 0, fps = 30): number {
  return poseAtFrame({
    frame,
    fps,
    energy: loudness,
    stress: loudness >= 0.72,
  }).tilt;
}
