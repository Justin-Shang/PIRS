import { pgTable, text, timestamp, jsonb } from "drizzle-orm/pg-core";

export const userProfileTable = pgTable("user_profile", {
  id: text("id").primaryKey().default("default"),
  riskPreference: text("risk_preference").notNull().default("neutral"),
  focusIndustries: text("focus_industries").array().notNull().default([]),
  holdingPeriod: text("holding_period").notNull().default("medium"),
  defaultFrameworkId: text("default_framework_id"),
  bio: text("bio"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const settingsTable = pgTable("settings", {
  id: text("id").primaryKey().default("default"),
  llmModels: jsonb("llm_models").notNull().default([]),
  hermesConfig: jsonb("hermes_config").notNull().default({}),
  tushareToken: text("tushare_token"),
  dataSourceConfig: jsonb("data_source_config").notNull().default({}),
  cronWatchlistRefresh: text("cron_watchlist_refresh").notNull().default("0 8 * * *"),
  cronScreening: text("cron_screening").notNull().default("0 8 * * 1"),
  defaultScreeningFrameworkId: text("default_screening_framework_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const apiKeysTable = pgTable("api_keys", {
  keyPrefix: text("key_prefix").primaryKey(),
  keyHash: text("key_hash").notNull(),
  keyValue: text("key_value").notNull().default(""),
  label: text("label"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export type UserProfile = typeof userProfileTable.$inferSelect;
export type Settings = typeof settingsTable.$inferSelect;
export type ApiKey = typeof apiKeysTable.$inferSelect;
