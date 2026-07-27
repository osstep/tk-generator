-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "confluenceText" TEXT,
ADD COLUMN     "figmaImages" JSONB,
ADD COLUMN     "jiraText" TEXT,
ALTER COLUMN "jiraUrl" DROP NOT NULL;
