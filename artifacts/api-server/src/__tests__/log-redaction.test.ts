/**
 * Regression tests: sensitive HTTP headers must never appear in log output.
 *
 * The test wires up a minimal Express app using the *actual* production
 * pinoHttpSerializers (from app.ts) and the *actual* pinoBaseOptions including
 * the redact list (from lib/logger.ts).  Only the destination stream is
 * swapped for an in-memory capture stream.  This means any change to either
 * the serialiser config or the redact list will be caught by these tests.
 */
import { describe, it, expect, beforeEach } from "vitest";
import express from "express";
import pinoHttp from "pino-http";
import pino from "pino";
import supertest from "supertest";
import { Writable } from "node:stream";

// Import the real production configs — tests exercise the actual field lists
import { pinoHttpSerializers } from "../app.js";
import { pinoBaseOptions } from "../lib/logger.js";

// ---------------------------------------------------------------------------
// Helper: build a test app using production configs + in-memory log capture
// ---------------------------------------------------------------------------
function buildTestApp() {
  const lines: Record<string, unknown>[] = [];

  // A writable stream that collects newline-delimited JSON from pino
  const captureStream = new Writable({
    write(chunk, _enc, cb) {
      const text = chunk.toString().trim();
      if (text) {
        try {
          lines.push(JSON.parse(text));
        } catch {
          // non-JSON line (e.g. human-readable prefix) — skip
        }
      }
      cb();
    },
  });

  // Use the real pinoBaseOptions (level, redact list, …) but redirect output
  // to the capture stream instead of stdout, and force JSON format (no
  // pino-pretty transport in tests so output is always parseable JSON).
  const testLogger = pino(
    { ...pinoBaseOptions, level: "trace", transport: undefined },
    captureStream,
  );

  const app = express();

  // Use the real production serialisers from app.ts
  app.use(
    pinoHttp({
      logger: testLogger,
      serializers: pinoHttpSerializers,
    }),
  );

  // A trivial route that sets a set-cookie response header
  app.get("/test", (_req, res) => {
    res.setHeader("set-cookie", "session=supersecret; HttpOnly");
    res.json({ ok: true });
  });

  return { app, lines };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe("HTTP log redaction — production config", () => {
  let app: ReturnType<typeof express>;
  let lines: Record<string, unknown>[];

  beforeEach(() => {
    const built = buildTestApp();
    app = built.app;
    lines = built.lines;
  });

  it("does not log the raw Authorization header value", async () => {
    const SECRET_TOKEN = "Bearer super-secret-jwt-token-12345";

    await supertest(app)
      .get("/test")
      .set("Authorization", SECRET_TOKEN)
      .expect(200);

    const logText = JSON.stringify(lines);
    expect(logText).not.toContain(SECRET_TOKEN);
    expect(logText).not.toContain("super-secret-jwt-token-12345");
  });

  it("does not log the raw Cookie request header value", async () => {
    const SECRET_COOKIE = "sessionId=abc123verysecret";

    await supertest(app)
      .get("/test")
      .set("Cookie", SECRET_COOKIE)
      .expect(200);

    const logText = JSON.stringify(lines);
    expect(logText).not.toContain(SECRET_COOKIE);
    expect(logText).not.toContain("abc123verysecret");
  });

  it("does not log the raw set-cookie response header value", async () => {
    const SECRET_SESSION = "supersecret";

    await supertest(app).get("/test").expect(200);

    const logText = JSON.stringify(lines);
    expect(logText).not.toContain(SECRET_SESSION);
  });

  it("still logs method and URL (non-sensitive fields are preserved)", async () => {
    await supertest(app).get("/test").expect(200);

    // At least one log line should contain the request method and path
    const hasReqLog = lines.some((line) => {
      const req = line["req"] as Record<string, unknown> | undefined;
      return req?.["method"] === "GET" && req?.["url"] === "/test";
    });
    expect(hasReqLog).toBe(true);
  });
});
