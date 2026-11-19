function ffmpeg(): never {
  throw new Error("ffmpeg runs on the worker service. The dashboard only talks to it over WORKER_URL.");
}

ffmpeg.ffprobe = ffmpeg;

export default ffmpeg;
