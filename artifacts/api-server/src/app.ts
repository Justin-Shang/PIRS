import express, { type Express, type RequestHandler } from "express";
import cors from "cors";
import pinoHttp, { type Options as PinoHttpOptions } from "pino-http";
import { clerkMiddleware, getAuth } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import router from "./routes";
import healthRouter from "./routes/health";
import { logger } from "./lib/logger";
import { apiKeyAuth } from "./middlewares/apiKeyAuth";
import {
  CLERK_PROXY_PATH,
  clerkProxyMiddleware,
  getClerkProxyHost,
} from "./middlewares/clerkProxyMiddleware";
import { db } from "@workspace/db";
import { apiKeysTable } from "@workspace/db/schema";
import { isNull, eq, and } from "drizzle-orm";
import crypto from "node:crypto";

/**
 * The pino-http serializer config used by the production middleware.
 * Exported so tests can import the *real* serializers and catch regressions
 * without duplicating the field-omission logic.
 */
export const pinoHttpSerializers: PinoHttpOptions["serializers"] = {
  req(req) {
    // Intentionally omit headers to prevent Authorization / Cookie from
    // appearing in logs even when verbose logging is enabled.
    return {
      id: req.id,
      method: req.method,
      url: req.url?.split("?")[0],
    };
  },
  res(res) {
    return {
      statusCode: res.statusCode,
    };
  },
};

/**
 * Dual-mode auth middleware:
 * - If the request carries a Clerk session cookie → accept (browser users)
 * - If the request carries an Authorization: Bearer <key> → validate API key (Hermes / server)
 * - Otherwise → 401
 */
const dualAuth: RequestHandler = async (req, res, next) => {
  // 1. Clerk session (set by clerkMiddleware upstream)
  const auth = getAuth(req);
  if (auth?.userId) {
    return next();
  }

  // 2. API key Bearer token
  const header = req.headers["authorization"] || "";
  const match = header.match(/^Bearer (.+)$/i);
  if (match) {
    const rawKey = match[1].trim();
    const hash = crypto.createHash("sha256").update(rawKey).digest("hex");
    const [found] = await db
      .select()
      .from(apiKeysTable)
      .where(and(eq(apiKeysTable.keyHash, hash), isNull(apiKeysTable.revokedAt)));
    if (found) return next();
  }

  res.status(401).json({ error: "Unauthorized" });
};

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: pinoHttpSerializers,
  }),
);

// Clerk proxy — must come before body parsers (streams raw bytes)
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());

app.use(cors({ credentials: true, origin: true }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Clerk session middleware — populates getAuth(req) for every request
app.use(
  clerkMiddleware((req) => ({
    publishableKey: publishableKeyFromHost(
      getClerkProxyHost(req) ?? "",
      process.env.CLERK_PUBLISHABLE_KEY,
    ),
  })),
);

// Health check — no auth required
app.use("/api", healthRouter);

// All other API routes: accept Clerk session OR API key
app.use("/api", dualAuth, router);

export default app;
