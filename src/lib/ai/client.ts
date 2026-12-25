import "server-only";
import Anthropic from "@anthropic-ai/sdk";

/**
 * The AI provider connection. Termly uses Anthropic's Claude API. The key is a
 * server environment variable (ANTHROPIC_API_KEY, set in Vercel); without it
 * every AI feature says it is not connected instead of pretending.
 */
export const AI_MODEL = process.env.TERMLY_AI_MODEL?.trim() || "claude-opus-5-6";

export function aiConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY?.trim();
}

const g = globalThis as unknown as { __termlyAi?: Anthropic };

export function aiClient(): Anthropic {
  if (!aiConfigured()) throw new AiNotConnected();
  g.__termlyAi ??= new Anthropic({ timeout: 110_000, maxRetries: 2 });
  return g.__termlyAi;
}

export class AiNotConnected extends Error {
  constructor() {
    super("The AI assistant is not connected yet. The Termly administrator must add the AI provider key.");
  }
}

/** A short, safe message for the school (never the provider's raw error text). */
export function aiErrorMessage(e: unknown): string {
  if (e instanceof AiNotConnected) return e.message;
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
    return "The AI provider refused Termly's key. The Termly administrator must check it.";
  if (e instanceof Anthropic.RateLimitError) return "The AI service is busy. Please try again in a minute.";
  if (e instanceof Anthropic.APIConnectionTimeoutError) return "The AI service took too long. Please try again with fewer students, or later.";
  if (e instanceof Anthropic.APIConnectionError) return "Termly could not reach the AI service. Please try again.";
  if (e instanceof Anthropic.BadRequestError) return "The AI service could not handle this request.";
  if (e instanceof Anthropic.APIError) return "The AI service had a problem. Please try again later.";
  if (e instanceof AiOutputError) return e.message;
  return "The AI drafts could not be made. Please try again.";
}

export class AiOutputError extends Error {}

/** Detail kept in the usage log for the platform administrator (no student data). */
export function aiErrorDetail(e: unknown): string {
  if (e instanceof Anthropic.APIError) return `${e.constructor.name} ${e.status ?? ""}`.trim().slice(0, 500);
  if (e instanceof Error) return `${e.constructor.name}: ${e.message}`.slice(0, 500);
  return String(e).slice(0, 500);
}
