/**
 * Drizzle table definitions used for typed queries of the Phase 0 tables. Later
 * tables are queried with SQL through rows()/one() in src/lib/db/index.ts.
 * The source of truth for the database is db/migrations/*.sql (tables, Row-Level
 * Security, triggers and functions). Keep this file in step with them.
 */
import { pgTable, text, uuid, boolean, integer, timestamp, date, bigint, bigserial, jsonb, primaryKey } from "drizzle-orm/pg-core";

export const plans = pgTable("plans", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  priceKoboPerTerm: bigint("price_kobo_per_term", { mode: "number" }).notNull(),
  sortOrder: integer("sort_order").notNull(),
});

export const features = pgTable("features", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  sortOrder: integer("sort_order").notNull(),
});

export const planFeatures = pgTable(
  "plan_features",
  { planKey: text("plan_key").notNull(), featureKey: text("feature_key").notNull() },
  (t) => [primaryKey({ columns: [t.planKey, t.featureKey] })],
);

export const schools = pgTable("schools", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  shortCode: text("short_code").notNull(),
  levels: text("levels").array().notNull(),
  address: text("address").notNull(),
  city: text("city").notNull(),
  state: text("state").notNull(),
  phone: text("phone").notNull(),
  email: text("email"),
  motto: text("motto").notNull(),
  status: text("status").notNull().default("trial"),
  planKey: text("plan_key").notNull(),
  subscriptionEndsOn: date("subscription_ends_on"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const schoolFeatureOverrides = pgTable(
  "school_feature_overrides",
  {
    schoolId: uuid("school_id").notNull(),
    featureKey: text("feature_key").notNull(),
    enabled: boolean("enabled").notNull(),
    reason: text("reason").notNull(),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.schoolId, t.featureKey] })],
);

export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  fullName: text("full_name").notNull(),
  email: text("email"),
  phone: text("phone"),
  passwordHash: text("password_hash").notNull(),
  isPlatformAdmin: boolean("is_platform_admin").notNull().default(false),
  mustChangePassword: boolean("must_change_password").notNull().default(true),
  status: text("status").notNull().default("active"),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const memberships = pgTable("memberships", {
  id: uuid("id").primaryKey().defaultRandom(),
  schoolId: uuid("school_id").notNull(),
  userId: uuid("user_id").notNull(),
  role: text("role").notNull(),
  title: text("title").notNull().default(""),
  status: text("status").notNull().default("active"),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditLogs = pgTable("audit_logs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  schoolId: uuid("school_id"),
  actorUserId: uuid("actor_user_id"),
  actorName: text("actor_name").notNull().default(""),
  actorRole: text("actor_role").notNull().default(""),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id"),
  summary: text("summary").notNull().default(""),
  changes: jsonb("changes"),
  ip: text("ip"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
