import { hash, verify } from "@node-rs/argon2";
import { randomInt } from "node:crypto";

// Argon2id with OWASP-recommended parameters (19 MiB, 2 iterations).
const OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(plain: string): Promise<string> {
  return hash(plain, OPTS);
}

export async function verifyPassword(stored: string, plain: string): Promise<boolean> {
  try {
    return await verify(stored, plain);
  } catch {
    return false;
  }
}

/** Returns a problem description, or null when the password is acceptable. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return "Use at least 8 characters.";
  if (pw.length > 128) return "Use at most 128 characters.";
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return "Include at least one letter and one number.";
  return null;
}

/** Readable temporary password, e.g. "Kano-7284-Pq". Users must change it at first sign-in. */
export function temporaryPassword(): string {
  const words = ["Kano", "Jos", "Ondo", "Benin", "Lagos", "Enugu", "Abuja", "Ibadan", "Owerri", "Calabar", "Ilorin", "Warri"];
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz";
  const w = words[randomInt(words.length)];
  const n = String(randomInt(1000, 10000));
  const l = letters[randomInt(letters.length)] + letters[randomInt(letters.length)];
  return `${w}-${n}-${l}`;
}
