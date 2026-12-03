/** Small DSP on a narration wav. No native addon. */

export type ProsodyTrack = {
  energy: number[];
  pitch: number[];
  energyPeak: boolean[];
  pitchPeak: boolean[];
};

export function localPeaks(values: number[], floor: number): boolean[] {
  return values.map((value, index) => {
    if (value < floor) return false;
    const prev = values[index - 1] ?? -1;
    const next = values[index + 1] ?? -1;
    return value >= prev && value > next;
  });
}

export function pitchTrack(samples: Int16Array, sampleRate: number, fps: number): number[] {
  const rate = Math.max(1, sampleRate);
  const hop = Math.max(1, Math.floor(rate / Math.max(1, fps)));
  const frameCount = Math.max(1, Math.ceil(samples.length / hop));
  const minLag = Math.max(2, Math.floor(rate / 400));
  const maxLag = Math.max(minLag + 1, Math.min(hop * 2, Math.floor(rate / 70)));
  const pitches: number[] = [];
  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = frame * hop;
    const window = Math.min(samples.length - start, Math.max(hop, maxLag + 2));
    if (window <= maxLag + 2) {
      pitches.push(0);
      continue;
    }
    let bestLag = 0;
    let best = 0;
    for (let lag = minLag; lag <= maxLag; lag += 1) {
      let sum = 0;
      const length = window - lag;
      for (let index = 0; index < length; index += 2) {
        sum += samples[start + index] * samples[start + index + lag];
      }
      if (sum > best) {
        best = sum;
        bestLag = lag;
      }
    }
    pitches.push(bestLag > 0 && best > 0 ? rate / bestLag : 0);
  }
  return pitches;
}

export function energyTrack(samples: Int16Array, sampleRate: number, fps: number): number[] {
  const hop = Math.max(1, Math.floor(Math.max(1, sampleRate) / Math.max(1, fps)));
  const frames: number[] = [];
  for (let index = 0; index < samples.length; index += hop) {
    const end = Math.min(samples.length, index + hop);
    let sum = 0;
    for (let cursor = index; cursor < end; cursor += 1) {
      const value = samples[cursor] / 32768;
      sum += value * value;
    }
    const rms = Math.sqrt(sum / Math.max(1, end - index));
    frames.push(Math.max(0, Math.min(1, rms / 0.2)));
  }
  if (frames.length === 0) frames.push(0);
  return frames;
}

export function analyzeProsody(samples: Int16Array, sampleRate: number, fps: number): ProsodyTrack {
  const energy = energyTrack(samples, sampleRate, fps);
  const pitch = pitchTrack(samples, sampleRate, fps);
  return {
    energy,
    pitch,
    energyPeak: localPeaks(energy, 0.45),
    pitchPeak: localPeaks(pitch, 140),
  };
}

export function readPcm16Mono(buffer: Buffer): { samples: Int16Array; sampleRate: number } | null {
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF") return null;
  const channels = buffer.readUInt16LE(22);
  const sampleRate = buffer.readUInt32LE(24);
  const bits = buffer.readUInt16LE(34);
  if (bits !== 16 || channels < 1) return null;
  let dataStart = 44;
  if (buffer.toString("ascii", 36, 40) !== "data") {
    const found = buffer.indexOf("data", 12);
    if (found < 0) return null;
    dataStart = found + 8;
  }
  const data = buffer.subarray(dataStart);
  const frames = Math.floor(data.length / 2 / channels);
  const samples = new Int16Array(frames);
  for (let index = 0; index < frames; index += 1) {
    samples[index] = data.readInt16LE(index * channels * 2);
  }
  return { samples, sampleRate };
}

export function nodFrameIndexes(track: ProsodyTrack, stressFrames: number[] = []): number[] {
  const stress = new Set(stressFrames);
  const out: number[] = [];
  const length = Math.max(track.energy.length, track.pitch.length);
  for (let index = 0; index < length; index += 1) {
    if (track.energyPeak[index] || track.pitchPeak[index] || stress.has(index)) out.push(index);
  }
  return out;
}

export function synthesizeTone(sampleRate: number, seconds: number, hz: number, gain = 0.45): Int16Array {
  const total = Math.max(1, Math.round(sampleRate * seconds));
  const samples = new Int16Array(total);
  for (let index = 0; index < total; index += 1) {
    const envelope = index > total * 0.4 && index < total * 0.55 ? 1 : 0.15;
    samples[index] = Math.round(Math.sin((2 * Math.PI * hz * index) / sampleRate) * 32767 * gain * envelope);
  }
  return samples;
}
