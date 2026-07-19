import pino, { type LoggerOptions } from "pino";

const isProduction = process.env.NODE_ENV === "production";

/**
 * The core pino options (level, redact list, etc.) shared between the
 * production singleton and the test harness.  Exporting this object lets
 * tests import the *real* redact configuration so they catch regressions in
 * the field list without duplicating it.
 */
export const pinoBaseOptions: LoggerOptions = {
  level: process.env.LOG_LEVEL ?? "info",
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "res.headers['set-cookie']",
  ],
};

export const logger = pino({
  ...pinoBaseOptions,
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }),
});
