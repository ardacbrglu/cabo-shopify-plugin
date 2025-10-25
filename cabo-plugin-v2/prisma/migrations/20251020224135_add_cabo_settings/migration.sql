-- CreateTable
CREATE TABLE "CaboSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shopDomain" TEXT NOT NULL,
    "keyId" TEXT,
    "hmacSecret" TEXT,
    "webhookUrl" TEXT,
    "useProductIds" BOOLEAN NOT NULL DEFAULT false,
    "mapJson" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "CaboSettings_shopDomain_key" ON "CaboSettings"("shopDomain");
