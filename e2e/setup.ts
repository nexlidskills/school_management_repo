/**
 * Starts from a fresh copy of the demo school: resets the LOCAL database,
 * builds Termly and starts it on port 3200. Refuses any database that is not
 * on this computer, so it can never touch the live site.
 */
import { spawn, execSync, type ChildProcess } from "node:child_process";
import { resetDatabase } from "../scripts/reset";

export const E2E_PORT = 3200;
let server: ChildProcess | null = null;

function isLocal(url: string | undefined) {
  try { return ["localhost", "127.0.0.1", "::1"].includes(new URL(url ?? "").hostname); } catch { return false; }
}

export async function setup() {
  const owner = process.env.DATABASE_OWNER_URL;
  if (!isLocal(owner) || !isLocal(process.env.DATABASE_URL)) {
    throw new Error("End-to-end tests only run against a database on this computer (localhost). Check .env.local.");
  }
  await resetDatabase(owner!, true, () => {});
  if (!process.env.E2E_SKIP_BUILD) execSync("npx next build", { stdio: "ignore" });
  server = spawn("npx", ["next", "start", "-p", String(E2E_PORT)], { stdio: "ignore", env: { ...process.env, PORT: String(E2E_PORT) }, detached: true });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://localhost:${E2E_PORT}/api/health`)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("Termly did not start");
}

export async function teardown() {
  if (server?.pid) { try { process.kill(-server.pid); } catch { /* already stopped */ } }
}
