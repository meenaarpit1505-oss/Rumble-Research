"use client";

import { useState } from "react";
import { VideoGeneratorWorkspace } from "@/components/video-generator";
import { TvNewsWizard } from "@/components/tv-news/wizard";

export function VideoStudio() {
  const [mode, setMode] = useState<"tv-news" | "explainer">("tv-news");
  if (mode === "explainer") {
    return <VideoGeneratorWorkspace onOpenTvNews={() => setMode("tv-news")} />;
  }
  return <TvNewsWizard onOpenClassic={() => setMode("explainer")} />;
}
