import { existsSync } from "node:fs";

if (!process.env.TEST_DATABASE_URL && existsSync(".env.local")) process.loadEnvFile(".env.local");

export const TEST_URL = process.env.TEST_DATABASE_URL!;
export const TEST_OWNER_URL = process.env.TEST_DATABASE_OWNER_URL!;
if (!TEST_URL || !TEST_OWNER_URL) throw new Error("TEST_DATABASE_URL and TEST_DATABASE_OWNER_URL must be set");
