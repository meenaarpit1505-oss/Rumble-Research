-- CreateTable
CREATE TABLE "KeywordWatch" (
    "id" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Other',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KeywordWatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KeywordSnapshot" (
    "id" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "cpmTier" TEXT NOT NULL,
    "cpmMultiplier" DOUBLE PRECISION NOT NULL,
    "resultCount" INTEGER NOT NULL DEFAULT 0,
    "competitionScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "competitionLevel" TEXT NOT NULL DEFAULT 'Medium',
    "velocity" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "saturation24h" INTEGER NOT NULL DEFAULT 0,
    "avgViews" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "medianViews" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "avgOutlierRatio" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "maxOutlierRatio" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "smallChannelWins" INTEGER NOT NULL DEFAULT 0,
    "opportunityScore" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "scoreBreakdown" TEXT NOT NULL,
    "relatedKeywords" TEXT NOT NULL,
    "topVideos" TEXT NOT NULL,
    "recentVideos" TEXT NOT NULL,
    "supplyMode" TEXT NOT NULL DEFAULT 'live',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KeywordSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GeneratorHistory" (
    "id" TEXT NOT NULL,
    "input" TEXT NOT NULL,
    "inputType" TEXT NOT NULL DEFAULT 'keyword',
    "resolvedKeyword" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Other',
    "cpmTier" TEXT NOT NULL DEFAULT 'Medium',
    "provider" TEXT NOT NULL DEFAULT 'local',
    "titles" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "tags" TEXT NOT NULL,
    "contextTitles" TEXT NOT NULL,
    "saved" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GeneratorHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompetitorChannel" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "channelUrl" TEXT NOT NULL,
    "avatarUrl" TEXT,
    "description" TEXT,
    "category" TEXT NOT NULL DEFAULT 'Other',
    "followers" INTEGER NOT NULL DEFAULT 0,
    "totalViews" INTEGER NOT NULL DEFAULT 0,
    "videoCount" INTEGER NOT NULL DEFAULT 0,
    "avgViews" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cadencePerWeek" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "bestDay" TEXT,
    "bestHour" INTEGER,
    "lastScannedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompetitorChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompetitorSnapshot" (
    "id" TEXT NOT NULL,
    "competitorId" TEXT NOT NULL,
    "followers" INTEGER NOT NULL DEFAULT 0,
    "totalViews" INTEGER NOT NULL DEFAULT 0,
    "videoCount" INTEGER NOT NULL DEFAULT 0,
    "avgViews" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompetitorSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompetitorVideo" (
    "id" TEXT NOT NULL,
    "competitorId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "thumbnail" TEXT,
    "durationText" TEXT,
    "views" INTEGER NOT NULL DEFAULT 0,
    "previousViews" INTEGER NOT NULL DEFAULT 0,
    "viewsText" TEXT,
    "uploadText" TEXT,
    "uploadedAt" TIMESTAMP(3),
    "outlierScore" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompetitorVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MyChannelProfile" (
    "id" TEXT NOT NULL,
    "channelUrl" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "avatarUrl" TEXT,
    "description" TEXT,
    "followers" INTEGER NOT NULL DEFAULT 0,
    "totalViews" INTEGER NOT NULL DEFAULT 0,
    "videoCount" INTEGER NOT NULL DEFAULT 0,
    "avgViews" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "portfolioChannelId" TEXT,
    "manualRevenue" DOUBLE PRECISION,
    "manualCtr" DOUBLE PRECISION,
    "manualWatchHours" DOUBLE PRECISION,
    "manualRpm" DOUBLE PRECISION,
    "manualUpdatedAt" TIMESTAMP(3),
    "studioSyncStatus" TEXT NOT NULL DEFAULT 'unavailable',
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MyChannelProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MyChannelSnapshot" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "followers" INTEGER NOT NULL DEFAULT 0,
    "totalViews" INTEGER NOT NULL DEFAULT 0,
    "videoCount" INTEGER NOT NULL DEFAULT 0,
    "avgViews" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MyChannelSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MyChannelVideo" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "thumbnail" TEXT,
    "durationText" TEXT,
    "views" INTEGER NOT NULL DEFAULT 0,
    "viewsText" TEXT,
    "uploadText" TEXT,
    "uploadedAt" TIMESTAMP(3),
    "viewsPerDay" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "outlierScore" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "topic" TEXT NOT NULL DEFAULT 'General',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MyChannelVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AlertItem" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'info',
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "url" TEXT,
    "channelName" TEXT,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "notifiedExternal" BOOLEAN NOT NULL DEFAULT false,
    "metadata" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AlertItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "KeywordWatch_keyword_key" ON "KeywordWatch"("keyword");

-- CreateIndex
CREATE INDEX "KeywordWatch_createdAt_idx" ON "KeywordWatch"("createdAt");

-- CreateIndex
CREATE INDEX "KeywordSnapshot_keyword_createdAt_idx" ON "KeywordSnapshot"("keyword", "createdAt");

-- CreateIndex
CREATE INDEX "KeywordSnapshot_opportunityScore_idx" ON "KeywordSnapshot"("opportunityScore");

-- CreateIndex
CREATE INDEX "GeneratorHistory_createdAt_idx" ON "GeneratorHistory"("createdAt");

-- CreateIndex
CREATE INDEX "GeneratorHistory_resolvedKeyword_idx" ON "GeneratorHistory"("resolvedKeyword");

-- CreateIndex
CREATE UNIQUE INDEX "CompetitorChannel_channelUrl_key" ON "CompetitorChannel"("channelUrl");

-- CreateIndex
CREATE INDEX "CompetitorChannel_createdAt_idx" ON "CompetitorChannel"("createdAt");

-- CreateIndex
CREATE INDEX "CompetitorSnapshot_competitorId_createdAt_idx" ON "CompetitorSnapshot"("competitorId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CompetitorVideo_competitorId_url_key" ON "CompetitorVideo"("competitorId", "url");

-- CreateIndex
CREATE INDEX "CompetitorVideo_competitorId_views_idx" ON "CompetitorVideo"("competitorId", "views");

-- CreateIndex
CREATE INDEX "CompetitorVideo_competitorId_uploadedAt_idx" ON "CompetitorVideo"("competitorId", "uploadedAt");

-- CreateIndex
CREATE UNIQUE INDEX "MyChannelProfile_channelUrl_key" ON "MyChannelProfile"("channelUrl");

-- CreateIndex
CREATE INDEX "MyChannelSnapshot_profileId_createdAt_idx" ON "MyChannelSnapshot"("profileId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MyChannelVideo_profileId_url_key" ON "MyChannelVideo"("profileId", "url");

-- CreateIndex
CREATE INDEX "MyChannelVideo_profileId_views_idx" ON "MyChannelVideo"("profileId", "views");

-- CreateIndex
CREATE INDEX "MyChannelVideo_profileId_uploadedAt_idx" ON "MyChannelVideo"("profileId", "uploadedAt");

-- CreateIndex
CREATE INDEX "AlertItem_read_createdAt_idx" ON "AlertItem"("read", "createdAt");

-- CreateIndex
CREATE INDEX "AlertItem_type_createdAt_idx" ON "AlertItem"("type", "createdAt");

-- AddForeignKey
ALTER TABLE "CompetitorSnapshot" ADD CONSTRAINT "CompetitorSnapshot_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "CompetitorChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompetitorVideo" ADD CONSTRAINT "CompetitorVideo_competitorId_fkey" FOREIGN KEY ("competitorId") REFERENCES "CompetitorChannel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MyChannelSnapshot" ADD CONSTRAINT "MyChannelSnapshot_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "MyChannelProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MyChannelVideo" ADD CONSTRAINT "MyChannelVideo_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "MyChannelProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
