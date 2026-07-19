import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { stocksTable, stockMetricsTable, candidatesTable, historyTable } from "@workspace/db";
import { eq, desc, inArray } from "drizzle-orm";
import { v4 as uuidv4 } from "uuid";
import { callLlm } from "../lib/llm";
import { logger } from "../lib/logger";

const router: IRouter = Router();

interface ParsedFilters {
  industries?: string[];       // 行业白名单，空=不限
  roe_min?: number;
  pe_max?: number;
  pb_max?: number;
  gross_margin_min?: number;
  revenue_yoy_min?: number;
  dividend_min?: number;
  market_cap_min?: number;
  market_cap_max?: number;
  template?: string;
  environment?: string;
}

// 关键词 → 数据库 industry 列值的映射（支持模糊板块称谓）
const SECTOR_KEYWORDS: Record<string, string[]> = {
  新能源:     ["新能源", "新能源汽车", "光伏", "储能", "风电"],
  光伏:       ["光伏"],
  储能:       ["储能", "新能源"],
  新能源汽车: ["新能源汽车"],
  电动车:     ["新能源汽车"],
  半导体:     ["半导体", "芯片"],
  芯片:       ["半导体", "芯片"],
  银行:       ["银行"],
  保险:       ["保险"],
  证券:       ["证券"],
  金融:       ["银行", "保险", "证券", "互联网金融"],
  白酒:       ["白酒"],
  医药:       ["医药", "CRO"],
  医疗:       ["医药", "医疗器械", "CRO"],
  消费:       ["白酒", "家电", "零售", "消费电子"],
  家电:       ["家电"],
  互联网:     ["互联网金融", "互联网"],
  科技:       ["半导体", "消费电子", "显示面板", "互联网金融"],
  化工:       ["化工"],
  有色:       ["有色金属"],
  汽车:       ["汽车", "新能源汽车"],
  电力:       ["电力"],
};

function extractSectorIndustries(query: string): string[] {
  const matched = new Set<string>();
  for (const [keyword, industries] of Object.entries(SECTOR_KEYWORDS)) {
    if (query.includes(keyword)) {
      industries.forEach(i => matched.add(i));
    }
  }
  return [...matched];
}

// Parse NL query into structured filters using LLM or pattern matching
async function parseScreeningQuery(query: string, template?: string): Promise<ParsedFilters> {
  const templateFilters: Record<string, Omit<ParsedFilters, "industries">> = {
    value:   { roe_min: 0.12, pe_max: 25, gross_margin_min: 0.3, dividend_min: 0.005 },
    growth:  { roe_min: 0.15, revenue_yoy_min: 0.15, gross_margin_min: 0.35 },
    garp:    { roe_min: 0.12, pe_max: 30, revenue_yoy_min: 0.10 },
    quality: { roe_min: 0.18, gross_margin_min: 0.4, dividend_min: 0.01 },
  };

  // Pre-extract sector industries from keywords regardless of LLM
  const keywordIndustries = extractSectorIndustries(query);

  if (template && templateFilters[template]) {
    return { ...templateFilters[template], template, industries: keywordIndustries };
  }

  // Try LLM parsing
  try {
    const systemPrompt = `你是一个A股股票筛选条件解析器。将用户的自然语言查询转换为JSON格式的结构化过滤条件。
只返回JSON，不要其他文字。支持的字段：
- industries: 行业数组（字符串列表），从以下选择：新能源、新能源汽车、光伏、储能、半导体、银行、保险、证券、白酒、医药、家电、消费电子、化工、有色金属、汽车、电力、互联网金融、CRO、零售、显示面板。为空数组表示不限行业。
- roe_min: ROE最小值（小数，如0.15代表15%）
- pe_max: PE最大值（倍）
- pb_max: PB最大值（倍）
- gross_margin_min: 毛利率最小值（小数）
- revenue_yoy_min: 营收同比增长最小值（小数）
- dividend_min: 股息率最小值（小数）
- market_cap_min: 市值最小值（亿元）
- market_cap_max: 市值最大值（亿元）

示例：用户说"新能源板块中最符合价值投资买入点的股票"
返回：{"industries":["新能源","新能源汽车","光伏"],"roe_min":0.10,"pe_max":30,"dividend_min":0.005}`;

    const result = await callLlm(systemPrompt, query, "screening");
    const jsonMatch = result.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed: ParsedFilters = JSON.parse(jsonMatch[0]);
      // Merge: keyword-extracted industries take priority if LLM missed them
      if (keywordIndustries.length > 0 && (!parsed.industries || parsed.industries.length === 0)) {
        parsed.industries = keywordIndustries;
      }
      return parsed;
    }
  } catch (err) {
    logger.warn({ err }, "LLM query parsing failed, using fallback");
  }

  // Pattern matching fallback
  const filters: ParsedFilters = { industries: keywordIndustries };
  if (/ROE.*?(\d+)%/i.test(query)) filters.roe_min = parseInt(query.match(/ROE.*?(\d+)%/i)![1]) / 100;
  if (/PE.*?(\d+)/i.test(query)) filters.pe_max = parseInt(query.match(/PE.*?(\d+)/i)![1]);
  if (/毛利率.*?(\d+)%/i.test(query)) filters.gross_margin_min = parseInt(query.match(/毛利率.*?(\d+)%/i)![1]) / 100;
  if (/价值|分红/i.test(query)) Object.assign(filters, templateFilters.value);
  else if (/成长|高增长/i.test(query)) Object.assign(filters, templateFilters.growth);
  else if (Object.keys(filters).length === 1 && !filters.industries?.length) {
    // no filters extracted at all → gentle defaults
    Object.assign(filters, { roe_min: 0.10, pe_max: 35 });
  }

  return filters;
}

router.post("/screen", async (req, res): Promise<void> => {
  const { query, framework_id, environment = "neutral", template } = req.body;

  if (!query) {
    res.status(400).json({ error: "query is required" });
    return;
  }

  // Apply environment multiplier
  const envMultiplier = environment === "tight" ? 1.2 : environment === "loose" ? 0.8 : 1.0;
  const parsedFilters = await parseScreeningQuery(query, template);

  // Get all stocks with metrics
  const stocks = await db
    .select({ s: stocksTable, m: stockMetricsTable })
    .from(stocksTable)
    .leftJoin(stockMetricsTable, eq(stocksTable.code, stockMetricsTable.code))
    .where(eq(stocksTable.isSt, false));

  const totalScanned = stocks.length;

  // Build industry set for fast lookup
  const industrySet = parsedFilters.industries?.length
    ? new Set(parsedFilters.industries.map(i => i.toLowerCase()))
    : null;

  // Apply filters
  const candidates = stocks
    .filter(({ s, m }) => {
      if (!m) return false;
      // Industry filter (if specified)
      if (industrySet && (!s.industry || !industrySet.has(s.industry.toLowerCase()))) return false;
      // Financial filters
      if (parsedFilters.roe_min != null && (m.roe || 0) < parsedFilters.roe_min * envMultiplier) return false;
      if (parsedFilters.pe_max != null && (m.peTtm || 999) > parsedFilters.pe_max / envMultiplier) return false;
      if (parsedFilters.pb_max != null && (m.pb || 999) > parsedFilters.pb_max / envMultiplier) return false;
      if (parsedFilters.gross_margin_min != null && (m.grossMargin || 0) < parsedFilters.gross_margin_min * envMultiplier) return false;
      if (parsedFilters.revenue_yoy_min != null && (m.revenueYoy || 0) < parsedFilters.revenue_yoy_min) return false;
      if (parsedFilters.dividend_min != null && (m.dividendYield || 0) < parsedFilters.dividend_min) return false;
      if (parsedFilters.market_cap_min != null && (m.marketCap || 0) < parsedFilters.market_cap_min) return false;
      if (parsedFilters.market_cap_max != null && (m.marketCap || 0) > parsedFilters.market_cap_max) return false;
      return true;
    })
    .map(({ s, m }) => {
      // Composite score
      const roeScore = (m!.roe || 0) * 100;
      const peScore = m!.peTtm ? Math.max(0, 50 - m!.peTtm) : 0;
      const gmScore = (m!.grossMargin || 0) * 50;
      const score = Math.round(roeScore * 0.4 + peScore * 0.3 + gmScore * 0.3);

      return {
        code: s.code,
        name: s.name,
        market: s.market,
        industry: s.industry,
        score,
        pe_ttm: m!.peTtm || null,
        pb: m!.pb || null,
        roe: m!.roe || null,
        gross_margin: m!.grossMargin || null,
        revenue_yoy: m!.revenueYoy || null,
        market_cap: m!.marketCap || null,
        framework_id: framework_id || null,
        screened_at: new Date().toISOString(),
        tags: [] as string[],
      };
    })
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, 30);

  // Save to candidate pool
  if (candidates.length > 0) {
    await db.delete(candidatesTable);
    await db.insert(candidatesTable).values(
      candidates.map((c) => ({
        code: c.code,
        name: c.name,
        market: c.market,
        industry: c.industry,
        score: c.score,
        peTtm: c.pe_ttm,
        pb: c.pb,
        roe: c.roe,
        grossMargin: c.gross_margin,
        revenueYoy: c.revenue_yoy,
        marketCap: c.market_cap,
        frameworkId: framework_id || null,
        tags: [],
      }))
    );

    // Log history
    await db.insert(historyTable).values({
      id: uuidv4(),
      type: "screening",
      description: `全市场初筛：${query.slice(0, 50)} → 找到 ${candidates.length} 只`,
      triggeredBy: "user",
      metadata: { filters: parsedFilters, total_scanned: totalScanned, found: candidates.length },
    });
  }

  res.json({
    job_id: uuidv4(),
    status: "done",
    total_scanned: totalScanned,
    candidates,
    parsed_filters: parsedFilters,
    message: candidates.length < 10 ? "结果较少，建议放宽筛选条件或调整环境旋钮" : null,
    completed_at: new Date().toISOString(),
  });
});

router.get("/candidates", async (req, res): Promise<void> => {
  const { group_id, framework_id } = req.query;
  const candidates = await db.select().from(candidatesTable).orderBy(desc(candidatesTable.score));

  res.json(
    candidates.map((c) => ({
      code: c.code,
      name: c.name,
      market: c.market,
      industry: c.industry,
      score: c.score || null,
      pe_ttm: c.peTtm || null,
      pb: c.pb || null,
      roe: c.roe || null,
      gross_margin: c.grossMargin || null,
      revenue_yoy: c.revenueYoy || null,
      market_cap: c.marketCap || null,
      framework_id: c.frameworkId || null,
      screened_at: c.screenedAt.toISOString(),
      tags: c.tags || [],
    }))
  );
});

router.delete("/candidates/:code", async (req, res): Promise<void> => {
  const code = Array.isArray(req.params.code) ? req.params.code[0] : req.params.code;
  await db.delete(candidatesTable).where(eq(candidatesTable.code, code));
  res.json({ success: true, message: "Removed from candidates" });
});

export default router;
