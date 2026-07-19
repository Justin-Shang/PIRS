import axios from "axios";
import { db } from "@workspace/db";
import { settingsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger";

interface LlmModelConfig {
  id: string;
  label: string;
  provider: string;
  model_name: string;
  api_key: string;
  api_base_url?: string | null;
  temperature: number;
  max_tokens: number;
  task_bindings: string[];
}

async function getModelForTask(task: string): Promise<LlmModelConfig | null> {
  const [settings] = await db.select().from(settingsTable).where(eq(settingsTable.id, "default"));
  if (!settings) return null;

  const models = (settings.llmModels as LlmModelConfig[]) || [];
  // First try task-specific binding
  const taskModel = models.find((m) => m.task_bindings.includes(task));
  if (taskModel) return taskModel;
  // Fall back to default binding
  const defaultModel = models.find((m) => m.task_bindings.includes("default"));
  if (defaultModel) return defaultModel;
  // Use first model
  return models[0] || null;
}

function getBaseUrl(model: LlmModelConfig): string {
  if (model.api_base_url) return model.api_base_url;
  // Auto-detect by provider
  const providerMap: Record<string, string> = {
    deepseek: "https://api.deepseek.com/v1",
    openai: "https://api.openai.com/v1",
    anthropic: "https://api.anthropic.com/v1",
    "openai-compatible": "https://api.openai.com/v1",
  };
  return providerMap[model.provider.toLowerCase()] || "https://api.deepseek.com/v1";
}

export async function callLlm(
  systemPrompt: string,
  userMessage: string,
  task = "default"
): Promise<string> {
  const model = await getModelForTask(task);
  if (!model) {
    return "LLM 未配置。请在设置页面添加 LLM 模型配置。";
  }

  const baseUrl = getBaseUrl(model);

  try {
    const response = await axios.post(
      `${baseUrl}/chat/completions`,
      {
        model: model.model_name,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMessage },
        ],
        temperature: model.temperature,
        max_tokens: model.max_tokens,
      },
      {
        headers: {
          Authorization: `Bearer ${model.api_key}`,
          "Content-Type": "application/json",
        },
        timeout: 120000,
      }
    );

    return response.data.choices[0]?.message?.content || "无法生成分析结果。";
  } catch (err) {
    logger.error({ err }, "LLM call failed");
    if (axios.isAxiosError(err)) {
      const msg = err.response?.data?.error?.message || err.message;
      return `LLM 调用失败：${msg}`;
    }
    return "LLM 调用失败，请检查 API 配置。";
  }
}
