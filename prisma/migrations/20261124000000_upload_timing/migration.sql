-- CreateTable
CREATE TABLE "VideoViewSnapshot" (
    "id" TEXT NOT NULL,
    "videoUrl" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "channelName" TEXT,
    "channelUrl" TEXT,
    "niche" TEXT,
    "publishedAt" TIMESTAMP(3),
    "publishTimePrecise" BOOLEAN NOT NULL DEFAULT false,
    "views" INTEGER NOT NULL DEFAULT 0,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VideoViewSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "VideoViewSnapshot_videoUrl_capturedAt_idx" ON "VideoViewSnapshot"("videoUrl", "capturedAt");

-- CreateIndex
CREATE INDEX "VideoViewSnapshot_capturedAt_idx" ON "VideoViewSnapshot"("capturedAt");

-- CreateIndex
CREATE INDEX "VideoViewSnapshot_source_capturedAt_idx" ON "VideoViewSnapshot"("source", "capturedAt");

