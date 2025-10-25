-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_CaboSettings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shopDomain" TEXT NOT NULL,
    "keyId" TEXT,
    "hmacSecret" TEXT,
    "webhookUrl" TEXT,
    "useProductIds" BOOLEAN NOT NULL DEFAULT false,
    "mapJson" JSONB,
    "functionActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_CaboSettings" ("createdAt", "hmacSecret", "id", "keyId", "mapJson", "shopDomain", "updatedAt", "useProductIds", "webhookUrl") SELECT "createdAt", "hmacSecret", "id", "keyId", "mapJson", "shopDomain", "updatedAt", "useProductIds", "webhookUrl" FROM "CaboSettings";
DROP TABLE "CaboSettings";
ALTER TABLE "new_CaboSettings" RENAME TO "CaboSettings";
CREATE UNIQUE INDEX "CaboSettings_shopDomain_key" ON "CaboSettings"("shopDomain");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
