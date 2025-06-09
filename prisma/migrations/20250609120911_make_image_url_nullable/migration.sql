-- DropForeignKey
ALTER TABLE "Page" DROP CONSTRAINT "Page_storyId_fkey";

-- AlterTable
ALTER TABLE "Profil" ALTER COLUMN "imageUrl" DROP NOT NULL,
ALTER COLUMN "storyCoin" SET DEFAULT 0;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "refreshToken" TEXT;

-- AddForeignKey
ALTER TABLE "Page" ADD CONSTRAINT "Page_storyId_fkey" FOREIGN KEY ("storyId") REFERENCES "Story"("id") ON DELETE CASCADE ON UPDATE CASCADE;
