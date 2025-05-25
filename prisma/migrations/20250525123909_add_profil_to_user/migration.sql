/*
  Warnings:

  - A unique constraint covering the columns `[profilId]` on the table `User` will be added. If there are existing duplicate values, this will fail.

*/
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "profilId" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "User_profilId_key" ON "User"("profilId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_profilId_fkey" FOREIGN KEY ("profilId") REFERENCES "Profil"("id") ON DELETE SET NULL ON UPDATE CASCADE;
