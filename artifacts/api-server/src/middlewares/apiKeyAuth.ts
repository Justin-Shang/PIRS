import { RequestHandler } from "express";
import crypto from "crypto";
import { db } from "@workspace/db";
import { apiKeysTable } from "@workspace/db";
import { eq, isNull } from "drizzle-orm";

/**
 * Express middleware that validates Bearer API keys.
 *
 * Reads the `Authorization: Bearer <key>` header, SHA-256 hashes the key,
 * and checks it against the `api_keys` table. Revoked keys (revokedAt IS NOT
 * NULL) are rejected. Returns 401 when the header is missing or the key does
 * not match.
 *
 * Bypass: mount this middleware only on protected routes; leave /healthz
 * unprotected by not applying the middleware there.
 */
export const apiKeyAuth: RequestHandler = async (req, res, next) => {
  const authHeader = req.headers["authorization"];

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorized", message: "Missing Authorization: Bearer <key> header" });
    return;
  }

  const rawKey = authHeader.slice("Bearer ".length).trim();

  if (!rawKey) {
    res.status(401).json({ error: "Unauthorized", message: "Empty API key" });
    return;
  }

  const keyHash = crypto.createHash("sha256").update(rawKey).digest("hex");

  try {
    const [match] = await db
      .select()
      .from(apiKeysTable)
      .where(eq(apiKeysTable.keyHash, keyHash))
      .limit(1);

    if (!match || match.revokedAt !== null) {
      res.status(401).json({ error: "Unauthorized", message: "Invalid or revoked API key" });
      return;
    }

    next();
  } catch (err) {
    next(err);
  }
};
