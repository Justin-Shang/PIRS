import { pgTable, text, timestamp, boolean, real, integer, jsonb } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const stocksTable = pgTable("stocks", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  market: text("market").notNull().default("主板"),
  industry: text("industry").notNull().default("未分类"),
  sector: text("sector").notNull().default("未分类"),
  listingDate: text("listing_date"),
  isSt: boolean("is_st").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const stockMetricsTable = pgTable("stock_metrics", {
  code: text("code").primaryKey().references(() => stocksTable.code),
  peTtm: real("pe_ttm"),
  pb: real("pb"),
  ps: real("ps"),
  roe: real("roe"),
  grossMargin: real("gross_margin"),
  netMargin: real("net_margin"),
  revenueYoy: real("revenue_yoy"),
  profitYoy: real("profit_yoy"),
  operatingCashflow: real("operating_cashflow"),
  debtToEquity: real("debt_to_equity"),
  dividendYield: real("dividend_yield"),
  dividendConsecutiveYears: integer("dividend_consecutive_years"),
  marketCap: real("market_cap"),
  price: real("price"),
  priceChangePct: real("price_change_pct"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertStockSchema = createInsertSchema(stocksTable).omit({ updatedAt: true });
export type InsertStock = z.infer<typeof insertStockSchema>;
export type Stock = typeof stocksTable.$inferSelect;
export type StockMetrics = typeof stockMetricsTable.$inferSelect;
