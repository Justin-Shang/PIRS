import { IStockDataProvider, StockMetrics } from "./types.js";
import { db } from "@workspace/db";
import { settingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { logger } from "../logger.js";

async function getHermesConfig() {
  const [s] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
  if (!s) return null;
  const hc = (s.hermesConfig as Record<string, unknown>) || {};
  if (!hc.enabled || !hc.endpoint_url) return null;
  return {
    endpoint_url: (hc.endpoint_url as string).replace(/\/$/, ""),
    auth_token:   (hc.auth_token  as string) ?? "",
    timeout_ms:   (hc.timeout_ms  as number) ?? 30000,
    model_name:   (hc.model_name  as string) || "hermes",
    tenant_id:    (hc.tenant_id   as string) || "default",
  };
}

/**
 * Uses Hermes to return structured stock metrics as JSON.
 * Hermes is asked to respond in strict JSON (no prose).
 */
export class HermesDataProvider implements IStockDataProvider {
  async fetchMetrics(code: string): Promise<StockMetrics | null> {
    const hc = await getHermesConfig();
    if (!hc) return null;

    const sessionKey = `pirs:data:${hc.tenant_id}:default_user:stock-fetch`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Hermes-Session-Key": sessionKey,
      "Idempotency-Key": uuidv4(),
    };
    if (hc.auth_token) headers["Authorization"] = `Bearer ${hc.auth_token}`;

    const systemPrompt = `你是一个 A 股数据查询助手。用户会提供股票代码，你需要返回该股票的最新财务指标，
严格按照如下 JSON 格式返回，不要包含任何其他文字或说明：
{
  "pe_ttm": <number or null>,
  "pb": <number or null>,
  "ps": <number or null>,
  "roe": <小数如0.18表示18%，null if unknown>,
  "gross_margin": <小数，null if unknown>,
  "net_margin": <小数，null if unknown>,
  "revenue_yoy": <小数，null if unknown>,
  "profit_yoy": <小数，null if unknown>,
  "dividend_yield": <小数，null if unknown>,
  "market_cap": <亿元，null if unknown>,
  "price": <元，null if unknown>,
  "price_change_pct": <百分比如1.23表示涨1.23%，null if unknown>
}`;

    const body = JSON.stringify({
      model: hc.model_name,
      input: [
        { role: "system", content: systemPrompt },
        { role: "user", content: `股票代码：${code}` },
      ],
      stream: false,
    });

    const runsUrl = `${hc.endpoint_url}/v1/runs`;
    const responsesUrl = `${hc.endpoint_url}/v1/responses`;

    let resp: Response;
    try {
      const first = await fetch(runsUrl, { method: "POST", headers, body, signal: AbortSignal.timeout(hc.timeout_ms) });
      if (first.status === 404 || first.status === 405 || first.status === 501) {
        resp = await fetch(responsesUrl, { method: "POST", headers, body, signal: AbortSignal.timeout(hc.timeout_ms) });
      } else {
        resp = first;
      }
    } catch {
      resp = await fetch(responsesUrl, { method: "POST", headers, body, signal: AbortSignal.timeout(hc.timeout_ms) });
    }

    if (!resp.ok) {
      logger.warn({ status: resp.status }, "Hermes data provider error");
      return null;
    }

    try {
      const data = await resp.json() as Record<string, unknown>;
      let text = "";

      // Responses API
      const output = data.output as Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }> | undefined;
      if (output) {
        for (const item of output) {
          if (item.type === "message" && item.content) {
            for (const c of item.content) {
              if (c.type === "output_text" && c.text) { text = c.text; break; }
            }
          }
        }
      }
      // Chat completions style
      const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
      if (!text && choices?.[0]?.message?.content) text = choices[0].message.content;

      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return null;
      return JSON.parse(jsonMatch[0]) as StockMetrics;
    } catch (err) {
      logger.error({ err }, "Hermes data provider parse failed");
      return null;
    }
  }
}
