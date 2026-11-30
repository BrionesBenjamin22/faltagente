-- Keep counter updates in one database round trip, under a per-bucket row lock.
CREATE FUNCTION falta_gente_increment_throttle(
  p_key TEXT, p_name TEXT, p_ttl INTEGER, p_limit INTEGER, p_block_duration INTEGER
) RETURNS TABLE (
  "totalHits" INTEGER, "timeToExpire" INTEGER,
  "isBlocked" BOOLEAN, "timeToBlockExpire" INTEGER
) LANGUAGE plpgsql AS $$
DECLARE
  v_now TIMESTAMPTZ;
  v_blocked_until TIMESTAMPTZ;
  v_next_expiry TIMESTAMPTZ;
  v_hits INTEGER;
BEGIN
  INSERT INTO "ThrottleBucket" ("key", "throttlerName") VALUES (p_key, p_name)
    ON CONFLICT ("key", "throttlerName") DO UPDATE SET "key" = EXCLUDED."key";
  SELECT bucket."blockedUntil" INTO v_blocked_until FROM "ThrottleBucket" bucket
    WHERE bucket."key" = p_key AND bucket."throttlerName" = p_name FOR UPDATE;
  v_now := clock_timestamp();
  DELETE FROM "ThrottleHit" WHERE "key" = p_key AND "throttlerName" = p_name AND "expiresAt" <= v_now;

  IF v_blocked_until IS NOT NULL AND v_blocked_until <= v_now THEN
    DELETE FROM "ThrottleHit" WHERE "key" = p_key AND "throttlerName" = p_name;
    UPDATE "ThrottleBucket" SET "blockedUntil" = NULL WHERE "key" = p_key AND "throttlerName" = p_name;
    v_blocked_until := NULL;
  END IF;

  SELECT COUNT(*)::INTEGER, MIN("expiresAt") INTO v_hits, v_next_expiry
    FROM "ThrottleHit" WHERE "key" = p_key AND "throttlerName" = p_name;

  IF v_blocked_until > v_now THEN
    RETURN QUERY SELECT v_hits,
      GREATEST(0, CEIL(EXTRACT(EPOCH FROM (COALESCE(v_next_expiry, v_now) - v_now))))::INTEGER,
      TRUE, GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_blocked_until - v_now))))::INTEGER;
    RETURN;
  END IF;

  IF p_block_duration = 0 AND v_hits >= p_limit THEN
    RETURN QUERY SELECT v_hits + 1,
      GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_next_expiry - v_now))))::INTEGER,
      TRUE, GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_next_expiry - v_now))))::INTEGER;
    RETURN;
  END IF;

  INSERT INTO "ThrottleHit" ("key", "throttlerName", "expiresAt")
    VALUES (p_key, p_name, v_now + p_ttl * INTERVAL '1 millisecond');
  v_hits := v_hits + 1;
  v_next_expiry := COALESCE(v_next_expiry, v_now + p_ttl * INTERVAL '1 millisecond');
  IF p_block_duration > 0 AND v_hits > p_limit THEN
    v_blocked_until := v_now + p_block_duration * INTERVAL '1 millisecond';
    UPDATE "ThrottleBucket" SET "blockedUntil" = v_blocked_until
      WHERE "key" = p_key AND "throttlerName" = p_name;
  END IF;
  RETURN QUERY SELECT v_hits,
    GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_next_expiry - v_now))))::INTEGER,
    COALESCE(v_blocked_until > v_now, FALSE),
    GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_blocked_until - v_now))))::INTEGER;
END;
$$;
