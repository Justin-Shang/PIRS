import { boolean, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const hermesConversationsTable = pgTable("hermes_conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull().default("新对话"),
  hermesSessionKey: text("hermes_session_key").notNull(),
  lastResponseId: text("last_response_id"),
  status: text("status").notNull().default("active"),
  // Optional link to a research report for context injection
  reportId: text("report_id"),
  stockCode: text("stock_code"),
  stockName: text("stock_name"),
  // Tracks whether the current report's context has been injected into Hermes.
  // Reset to false when the report is switched via PATCH so next turn re-injects.
  reportContextInjected: boolean("report_context_injected").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const hermesMessagesTable = pgTable("hermes_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: uuid("conversation_id")
    .notNull()
    .references(() => hermesConversationsTable.id, { onDelete: "cascade" }),
  role: text("role").notNull(), // 'user' | 'assistant'
  content: text("content").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type HermesConversation = typeof hermesConversationsTable.$inferSelect;
export type HermesMessage = typeof hermesMessagesTable.$inferSelect;
