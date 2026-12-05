-- CreateTable
CREATE TABLE "TvNewsShow" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "preset" TEXT NOT NULL DEFAULT 'heartland-prime',
    "anchorName" TEXT NOT NULL DEFAULT 'Arpit Meena',
    "topic" TEXT NOT NULL DEFAULT '',
    "timelineJson" TEXT NOT NULL DEFAULT '{}',
    "voiceKind" TEXT NOT NULL DEFAULT 'auto',
    "voicePath" TEXT,
    "avatarTier" TEXT NOT NULL DEFAULT 'A',
    "riskScore" INTEGER,
    "riskDetail" TEXT,
    "riskBlocked" BOOLEAN NOT NULL DEFAULT false,
    "progressScene" TEXT,
    "outputLandscape" TEXT,
    "outputShort" TEXT,
    "outputThumbnail" TEXT,
    "outputSrt" TEXT,
    "notices" TEXT NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TvNewsShow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TvNewsAsset" (
    "id" TEXT NOT NULL,
    "showId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "license" TEXT NOT NULL,
    "licenseUrl" TEXT,
    "author" TEXT,
    "sourceUrl" TEXT,
    "attribution" TEXT,
    "localPath" TEXT NOT NULL,
    "contentHash" TEXT,
    "keywords" TEXT NOT NULL DEFAULT '',
    "requiresCredit" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TvNewsAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TvNewsShow_projectId_key" ON "TvNewsShow"("projectId");

-- CreateIndex
CREATE INDEX "TvNewsShow_createdAt_idx" ON "TvNewsShow"("createdAt");

-- CreateIndex
CREATE INDEX "TvNewsAsset_showId_role_idx" ON "TvNewsAsset"("showId", "role");

-- AddForeignKey
ALTER TABLE "TvNewsShow" ADD CONSTRAINT "TvNewsShow_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "VideoProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TvNewsAsset" ADD CONSTRAINT "TvNewsAsset_showId_fkey" FOREIGN KEY ("showId") REFERENCES "TvNewsShow"("id") ON DELETE CASCADE ON UPDATE CASCADE;
