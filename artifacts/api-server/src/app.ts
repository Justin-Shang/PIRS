import express, { type Express } from "express";
import cors from "cors";
import pinoHttp, { type Options as PinoHttpOptions } from "pino-http";
import router from "./routes";
import healthRouter from "./routes/health";
import { logger } from "./lib/logger";
import { apiKeyAuth } from "./middlewares/apiKeyAuth";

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

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: pinoHttpSerializers,
  }),
);
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Health check — no auth required
app.use("/api", healthRouter);

// All other API routes require a valid API key
app.use("/api", apiKeyAuth, router);

export default app;
