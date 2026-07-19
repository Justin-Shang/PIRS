import { db } from "@workspace/db";
import { settingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger";

interface HermesConfig {
  enabled: boolean;
  endpoint_url: string;
  auth_token: string;
  timeout_ms: number;
  model_name: string;
  tenant_id: string;
}

async function getHermesConfig(): Promise<HermesConfig | null> {
  const [s] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
  if (!s) return null;
  const hc = (s.hermesConfig as Record<string, unknown>) || {};
  if (!hc.enabled || !hc.endpoint_url) return null;
  return {
    enabled: true,
    endpoint_url: (hc.endpoint_url as string).replace(/\/$/, ""),
    auth_token: (hc.auth_token as string) ?? "",
    timeout_ms: (hc.timeout_ms as number) ?? 60000,
    model_name: (hc.model_name as string) || "hermes",
    tenant_id: (hc.tenant_id as string) || "default",
  };
}

async function callHermes(hc: HermesConfig, systemPrompt: string, userMessage: string): Promise<string> {
  const sessionKey = `pirs:llm:${hc.tenant_id}:default_user:utility`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Hermes-Session-Key": sessionKey,
  };
  if (hc.auth_token) headers["Authorization"] = `Bearer ${hc.auth_token}`;

  const body = JSON.stringify({
    model: hc.model_name,
    input: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userMessage },
    ],
    stream: false,
  });

  const runsUrl = `${hc.endpoint_url}/v1/runs`;
  const responsesUrl = `${hc.endpoint_url}/v1/responses`;

  let resp: Response;
  try {
    const first = await fetch(runsUrl, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.timeout(hc.timeout_ms),
    });
    if (first.status === 404 || first.status === 405 || first.status === 501) {
      resp = await fetch(responsesUrl, { method: "POST", headers, body, signal: AbortSignal.timeout(hc.timeout_ms) });
    } else {
      resp = first;
    }
  } catch {
    resp = await fetch(responsesUrl, { method: "POST", headers, body, signal: AbortSignal.timeout(hc.timeout_ms) });
  }

  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Hermes ${resp.status}: ${txt}`);
  }

  const data = await resp.json() as Record<string, unknown>;

  // Responses API format
  if (data.output) {
    const output = data.output as Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
    for (const item of output) {
      if (item.type === "message" && item.content) {
        for (const c of item.content) {
          if (c.type === "output_text" && c.text) return c.text;
        }
      }
    }
  }
  // Runs API or chat-completions-style format
  const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
  if (choices?.[0]?.message?.content) return choices[0].message.content;

  throw new Error("Unexpected Hermes response shape");
}

export async function callLlm(
  systemPrompt: string,
  userMessage: string,
  _task = "default"
): Promise<string> {
  const hc = await getHermesConfig();
  if (!hc) {
    return "LLM 未配置。请在设置页面配置 Hermes。";
  }

  try {
    return await callHermes(hc, systemPrompt, userMessage);
  } catch (err) {
    logger.error({ err }, "callLlm via Hermes failed");
    return `LLM 调用失败：${err instanceof Error ? err.message : String(err)}`;
  }
}
