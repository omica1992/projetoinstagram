-- AlterTable
ALTER TABLE "ClientDocument" ADD COLUMN     "aiError" TEXT,
ADD COLUMN     "aiStatus" TEXT NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "keyFacts" TEXT[] DEFAULT ARRAY[]::TEXT[];
