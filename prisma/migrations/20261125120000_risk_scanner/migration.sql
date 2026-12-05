-- CreateTable
CREATE TABLE "RiskScan" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "stage" TEXT NOT NULL DEFAULT 'queued',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "sourceType" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "filePath" TEXT,
    "fileName" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "tags" TEXT NOT NULL DEFAULT '[]',
    "rumbleLicense" TEXT NOT NULL DEFAULT 'unknown',
    "thumbnailPath" TEXT,
    "durationSec" DOUBLE PRECISION,
    "fileSha256" TEXT,
    "safetyScore" INTEGER,
    "verdict" TEXT,
    "coverage" DOUBLE PRECISION,
    "criticalCount" INTEGER NOT NULL DEFAULT 0,
    "warningCount" INTEGER NOT NULL DEFAULT 0,
    "infoCount" INTEGER NOT NULL DEFAULT 0,
    "checks" TEXT NOT NULL DEFAULT '[]',
    "transcript" TEXT,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RiskScan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RiskFlag" (
    "id" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startSec" DOUBLE PRECISION,
    "endSec" DOUBLE PRECISION,
    "confidence" DOUBLE PRECISION NOT NULL,
    "evidence" TEXT NOT NULL DEFAULT '',
    "remediation" TEXT NOT NULL DEFAULT '',
    "meta" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RiskFlag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChannelAssetHash" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'own',
    "platform" TEXT NOT NULL,
    "channelName" TEXT NOT NULL DEFAULT '',
    "externalId" TEXT NOT NULL,
    "url" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "titleNorm" TEXT NOT NULL DEFAULT '',
    "filePath" TEXT,
    "fileSha256" TEXT,
    "frameHashes" TEXT NOT NULL DEFAULT '[]',
    "durationSec" DOUBLE PRECISION,
    "hashStatus" TEXT NOT NULL DEFAULT 'none',
    "hashError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelAssetHash_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RiskScan_status_createdAt_idx" ON "RiskScan"("status", "createdAt");

-- CreateIndex
CREATE INDEX "RiskScan_createdAt_idx" ON "RiskScan"("createdAt");

-- CreateIndex
CREATE INDEX "RiskFlag_scanId_severity_idx" ON "RiskFlag"("scanId", "severity");

-- CreateIndex
CREATE INDEX "RiskFlag_scanId_startSec_idx" ON "RiskFlag"("scanId", "startSec");

-- CreateIndex
CREATE INDEX "ChannelAssetHash_fileSha256_idx" ON "ChannelAssetHash"("fileSha256");

-- CreateIndex
CREATE INDEX "ChannelAssetHash_hashStatus_idx" ON "ChannelAssetHash"("hashStatus");

-- CreateIndex
CREATE UNIQUE INDEX "ChannelAssetHash_platform_externalId_key" ON "ChannelAssetHash"("platform", "externalId");

-- AddForeignKey
ALTER TABLE "RiskFlag" ADD CONSTRAINT "RiskFlag_scanId_fkey" FOREIGN KEY ("scanId") REFERENCES "RiskScan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

