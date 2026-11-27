CREATE TABLE "OwnerTotp" (
  "userId" UUID PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "secretEnc" TEXT NOT NULL,
  "confirmedAt" TIMESTAMP(3),
  "lastUsedStep" INTEGER
);
CREATE TABLE "OwnerLoginChallenge" (
  "id" UUID PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX "OwnerLoginChallenge_tokenHash_key" ON "OwnerLoginChallenge"("tokenHash");
CREATE INDEX "OwnerLoginChallenge_userId_idx" ON "OwnerLoginChallenge"("userId");
CREATE TABLE "OwnerRecoveryCode" (
  "id" UUID PRIMARY KEY,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "codeHash" TEXT NOT NULL,
  "usedAt" TIMESTAMP(3)
);
CREATE INDEX "OwnerRecoveryCode_userId_idx" ON "OwnerRecoveryCode"("userId");
