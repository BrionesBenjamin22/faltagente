CREATE TABLE "ThrottleBucket" (
    "key" VARCHAR(512) NOT NULL,
    "throttlerName" VARCHAR(128) NOT NULL,
    "blockedUntil" TIMESTAMPTZ(3),
    CONSTRAINT "ThrottleBucket_pkey" PRIMARY KEY ("key", "throttlerName")
);

CREATE TABLE "ThrottleHit" (
    "id" BIGSERIAL NOT NULL,
    "key" VARCHAR(512) NOT NULL,
    "throttlerName" VARCHAR(128) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ThrottleHit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ThrottleHit_bucket_fkey" FOREIGN KEY ("key", "throttlerName")
      REFERENCES "ThrottleBucket"("key", "throttlerName") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ThrottleHit_key_throttlerName_expiresAt_idx"
  ON "ThrottleHit"("key", "throttlerName", "expiresAt");
CREATE INDEX "ThrottleHit_expiresAt_idx" ON "ThrottleHit"("expiresAt");
