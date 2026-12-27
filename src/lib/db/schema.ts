/**
 * Drizzle table definitions used for typed queries of the Phase 0 tables. Later
 * tables are queried with SQL through rows()/one() in src/lib/db/index.ts.
 * The source of truth for the database is db/migrations/*.sql (tables, Row-Level
 * Security, triggers and functions). Keep this file in step with them.
 */
import { pgTable, text, boolean, integer, timestamp, date, bigint, jsonb, unique } from "drizzle-orm/pg-core";

/** Every table's primary key: an auto-numbered BIGINT identity column called id. */
const id = () => bigint("id", { mode: "number" }).primaryKey().generatedByDefaultAsIdentity();
const ref = (name: string) => bigint(name, { mode: "number" });

export const plans = pgTable("plans", {
  id: id(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  priceKoboPerTerm: bigint("price_kobo_per_term", { mode: "number" }).notNull(),
  sortOrder: integer("sort_order").notNull(),
});

export const features = pgTable("features", {
  id: id(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  sortOrder: integer("sort_order").notNull(),
});

export const planFeatures = pgTable(
  "plan_features",
  { id: id(), planId: ref("plan_id").notNull(), featureId: ref("feature_id").notNull() },
  (t) => [unique().on(t.planId, t.featureId)],
);

export const schools = pgTable("schools", {
  id: id(),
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
  planId: ref("plan_id").notNull(),
  subscriptionEndsOn: date("subscription_ends_on"),
  brandColor: text("brand_color"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const schoolFeatureOverrides = pgTable(
  "school_feature_overrides",
  {
    id: id(),
    schoolId: ref("school_id").notNull(),
    featureId: ref("feature_id").notNull(),
    enabled: boolean("enabled").notNull(),
    reason: text("reason").notNull(),
    updatedBy: ref("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.schoolId, t.featureId)],
);

export const users = pgTable("users", {
  id: id(),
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
  id: id(),
  schoolId: ref("school_id").notNull(),
  userId: ref("user_id").notNull(),
  role: text("role").notNull(),
  title: text("title").notNull().default(""),
  status: text("status").notNull().default("active"),
  createdBy: ref("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditLogs = pgTable("audit_logs", {
  id: id(),
  schoolId: ref("school_id"),
  actorUserId: ref("actor_user_id"),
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
