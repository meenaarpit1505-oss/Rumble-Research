/** Bed sits 24 dB under the voiced track. The mix is then mastered to -14 LUFS integrated. */
export const BED_DUCK_DB = 24;
export const MASTER_LUFS = -14;

export function bedDuckLinear(db = BED_DUCK_DB): number {
  return 10 ** (-Math.abs(db) / 20);
}

export function newsBedSource(durationSeconds: number): string {
  const seconds = Math.max(1, durationSeconds).toFixed(2);
  return `aevalsrc=0.2*sin(2*PI*98*t)+0.1*sin(2*PI*147*t)+0.06*sin(2*PI*(196+3*sin(2*PI*0.08*t))*t):s=44100:d=${seconds}`;
}

export function whooshSource(): string {
  return "anoisesrc=color=white:d=0.35:r=44100,highpass=f=500,lowpass=f=2200,afade=t=in:st=0:d=0.03,afade=t=out:st=0.1:d=0.25,volume=0.35";
}

export function voiceBedFilter(bedGain = bedDuckLinear()): string {
  const gain = bedGain.toFixed(5);
  return `[0:a]loudnorm=I=-16:TP=-1.5:LRA=11[voice];[1:a]volume=${gain}[bed];[voice][bed]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[mix];[mix]loudnorm=I=${MASTER_LUFS}:TP=-1.5:LRA=11[out]`;
}

/** Labels: 1:a bed for the whole show, 2:a voice, 3:a whoosh. Voice is delayed by the cold open. */
export function showMixFilter(input: { leadMs: number; voiceSeconds: number; totalSeconds: number; outroMs: number }): string {
  const gain = bedDuckLinear().toFixed(5);
  const voiceSeconds = Math.max(0.4, input.voiceSeconds).toFixed(3);
  const total = Math.max(1, input.totalSeconds).toFixed(3);
  return [
    `[2:a]atrim=0:${voiceSeconds},asetpts=PTS-STARTPTS,adelay=${input.leadMs}|${input.leadMs},apad=whole_dur=${total}[raw]`,
    `[raw]loudnorm=I=-16:TP=-1.5:LRA=11[voice]`,
    `[1:a]volume=${gain}[bed]`,
    `[3:a]asplit=2[wa][wb]`,
    `[wa]adelay=0|0[hit]`,
    `[wb]adelay=${input.outroMs}|${input.outroMs}[sting]`,
    `[voice][bed][hit][sting]amix=inputs=4:duration=longest:dropout_transition=0:normalize=0[mix]`,
    `[mix]loudnorm=I=${MASTER_LUFS}:TP=-1.5:LRA=11[out]`,
  ].join(";");
}
