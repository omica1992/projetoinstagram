-- DropIndex
DROP INDEX "Reference_clientId_idx";

-- AlterTable
ALTER TABLE "Asset" ADD COLUMN     "aiError" TEXT,
ADD COLUMN     "aiStatus" TEXT NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "aiTaggedAt" TIMESTAMP(3),
ADD COLUMN     "uploadedById" TEXT;

-- AlterTable
ALTER TABLE "Reference" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "mimeType" TEXT;

-- CreateIndex
CREATE INDEX "Reference_clientId_type_idx" ON "Reference"("clientId", "type");
