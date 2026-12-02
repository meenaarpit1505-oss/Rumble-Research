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

export function breathScale(frame: number, fps: number): number {
  const t = frame / Math.max(1, fps);
  return 1 + 0.005 * Math.sin((2 * Math.PI * t) / 3.6);
}

/** Blinks last about 120ms and land every 3–6 seconds. */
export function blinkFrames(durationInFrames: number, fps: number): number[] {
  const frames: number[] = [];
  const closed = Math.max(2, Math.round(0.12 * fps));
  let cursor = Math.round(3.4 * fps);
  let step = 0;
  while (cursor < durationInFrames) {
    for (let offset = 0; offset < closed && cursor + offset < durationInFrames; offset += 1) {
      frames.push(cursor + offset);
    }
    step += 1;
    const gapSeconds = 3 + ((step * 17) % 31) / 10;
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

export function emphasisTilt(loudness: number): number {
  if (loudness < 0.72) return 0;
  return loudness > 0.9 ? -2.2 : -1.1;
}
