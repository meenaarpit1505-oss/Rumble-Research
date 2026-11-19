-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "PipelineRun" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "trendCount" INTEGER NOT NULL DEFAULT 0,
    "nicheCount" INTEGER NOT NULL DEFAULT 0,
    "videoCount" INTEGER NOT NULL DEFAULT 0,
    "alertCount" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PipelineRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RunLog" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RunLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Trend" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "traffic" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "velocity" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "mentions" INTEGER NOT NULL DEFAULT 1,
    "geo" TEXT,
    "publishedAt" TIMESTAMP(3),
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Trend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Niche" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "velocity" DOUBLE PRECISION NOT NULL,
    "saturation24h" INTEGER NOT NULL,
    "avgViews" DOUBLE PRECISION NOT NULL,
    "medianViews" DOUBLE PRECISION NOT NULL,
    "avgOutlierRatio" DOUBLE PRECISION NOT NULL,
    "maxOutlierRatio" DOUBLE PRECISION NOT NULL,
    "smallChannelWins" INTEGER NOT NULL,
    "cpmTier" TEXT NOT NULL,
    "cpmMultiplier" DOUBLE PRECISION NOT NULL,
    "opportunityScore" DOUBLE PRECISION NOT NULL,
    "scoreBreakdown" TEXT NOT NULL,
    "reasoning" TEXT NOT NULL,
    "titles" TEXT NOT NULL,
    "thumbnailBrief" TEXT,
    "variants" TEXT NOT NULL DEFAULT '',
    "supplyMode" TEXT NOT NULL DEFAULT 'live',
    "alertSent" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Niche_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RumbleVideo" (
    "id" TEXT NOT NULL,
    "nicheId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "thumbnail" TEXT,
    "views" INTEGER NOT NULL DEFAULT 0,
    "viewsText" TEXT,
    "uploadText" TEXT,
    "uploadedAt" TIMESTAMP(3),
    "channelName" TEXT,
    "channelUrl" TEXT,
    "subscribers" INTEGER,
    "outlierRatio" DOUBLE PRECISION,
    "isLast24h" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL,

    CONSTRAINT "RumbleVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChannelCache" (
    "id" TEXT NOT NULL,
    "channelUrl" TEXT NOT NULL,
    "channelName" TEXT,
    "subscribers" INTEGER,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelCache_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "PortfolioChannel" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "nicheKeywords" TEXT NOT NULL,
    "rumbleUrl" TEXT,
    "estimatedRpm" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortfolioChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisualPatternRecord" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "durationText" TEXT,
    "thumbnailUrl" TEXT,
    "channelName" TEXT,
    "channelUrl" TEXT,
    "subscribers" INTEGER,
    "smallChannel" BOOLEAN NOT NULL DEFAULT false,
    "palette" TEXT NOT NULL,
    "framing" TEXT NOT NULL,
    "textStyle" TEXT NOT NULL,
    "emotion" TEXT NOT NULL,
    "notes" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VisualPatternRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RenderJob" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "stage" TEXT NOT NULL DEFAULT 'queued',
    "script" TEXT,
    "voicePath" TEXT,
    "srtPath" TEXT,
    "videoPath" TEXT,
    "shortPath" TEXT,
    "teaserPath" TEXT,
    "shortDescription" TEXT,
    "pinnedComment" TEXT,
    "hookLabel" TEXT,
    "thumbnailPath" TEXT,
    "description" TEXT,
    "tags" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RenderJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RenderLog" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RenderLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "XDraft" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "teaserPath" TEXT,
    "threadHook" TEXT NOT NULL,
    "replies" TEXT NOT NULL,
    "rumbleUrl" TEXT,
    "sourcePosts" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "XDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackedVideo" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT,
    "variant" TEXT NOT NULL DEFAULT 'A',
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "views" INTEGER NOT NULL DEFAULT 0,
    "viewThreshold" INTEGER NOT NULL DEFAULT 100,
    "windowHours" INTEGER NOT NULL DEFAULT 2,
    "status" TEXT NOT NULL DEFAULT 'watching',
    "variantBTitle" TEXT,
    "variantBThumb" TEXT,
    "swapPayload" TEXT,
    "alertSent" BOOLEAN NOT NULL DEFAULT false,
    "lastCheckedAt" TIMESTAMP(3),

    CONSTRAINT "TrackedVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AbCheck" (
    "id" TEXT NOT NULL,
    "trackedId" TEXT NOT NULL,
    "views" INTEGER NOT NULL,
    "note" TEXT,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AbCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PipelineRun_status_createdAt_idx" ON "PipelineRun"("status", "createdAt");

-- CreateIndex
CREATE INDEX "RunLog_runId_createdAt_idx" ON "RunLog"("runId", "createdAt");

-- CreateIndex
CREATE INDEX "Trend_runId_velocity_idx" ON "Trend"("runId", "velocity");

-- CreateIndex
CREATE INDEX "Trend_keyword_idx" ON "Trend"("keyword");

-- CreateIndex
CREATE INDEX "Niche_opportunityScore_idx" ON "Niche"("opportunityScore");

-- CreateIndex
CREATE INDEX "Niche_runId_idx" ON "Niche"("runId");

-- CreateIndex
CREATE INDEX "Niche_createdAt_idx" ON "Niche"("createdAt");

-- CreateIndex
CREATE INDEX "Niche_cpmTier_idx" ON "Niche"("cpmTier");

-- CreateIndex
CREATE INDEX "Niche_category_idx" ON "Niche"("category");

-- CreateIndex
CREATE INDEX "RumbleVideo_nicheId_idx" ON "RumbleVideo"("nicheId");

-- CreateIndex
CREATE UNIQUE INDEX "ChannelCache_channelUrl_key" ON "ChannelCache"("channelUrl");

-- CreateIndex
CREATE UNIQUE INDEX "PortfolioChannel_slug_key" ON "PortfolioChannel"("slug");

-- CreateIndex
CREATE INDEX "PortfolioChannel_createdAt_idx" ON "PortfolioChannel"("createdAt");

-- CreateIndex
CREATE INDEX "VisualPatternRecord_fetchedAt_idx" ON "VisualPatternRecord"("fetchedAt");

-- CreateIndex
CREATE INDEX "VisualPatternRecord_smallChannel_idx" ON "VisualPatternRecord"("smallChannel");

-- CreateIndex
CREATE INDEX "RenderJob_status_createdAt_idx" ON "RenderJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "RenderJob_channelId_idx" ON "RenderJob"("channelId");

-- CreateIndex
CREATE INDEX "RenderLog_jobId_createdAt_idx" ON "RenderLog"("jobId", "createdAt");

-- CreateIndex
CREATE INDEX "XDraft_channelId_createdAt_idx" ON "XDraft"("channelId", "createdAt");

-- CreateIndex
CREATE INDEX "TrackedVideo_channelId_status_idx" ON "TrackedVideo"("channelId", "status");

-- CreateIndex
CREATE INDEX "TrackedVideo_publishedAt_idx" ON "TrackedVideo"("publishedAt");

-- CreateIndex
CREATE INDEX "AbCheck_trackedId_checkedAt_idx" ON "AbCheck"("trackedId", "checkedAt");

-- AddForeignKey
ALTER TABLE "RunLog" ADD CONSTRAINT "RunLog_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Trend" ADD CONSTRAINT "Trend_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Niche" ADD CONSTRAINT "Niche_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PipelineRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RumbleVideo" ADD CONSTRAINT "RumbleVideo_nicheId_fkey" FOREIGN KEY ("nicheId") REFERENCES "Niche"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RenderJob" ADD CONSTRAINT "RenderJob_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "PortfolioChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RenderLog" ADD CONSTRAINT "RenderLog_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "RenderJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "XDraft" ADD CONSTRAINT "XDraft_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "PortfolioChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackedVideo" ADD CONSTRAINT "TrackedVideo_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "PortfolioChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AbCheck" ADD CONSTRAINT "AbCheck_trackedId_fkey" FOREIGN KEY ("trackedId") REFERENCES "TrackedVideo"("id") ON DELETE CASCADE ON UPDATE CASCADE;
