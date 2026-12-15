export interface DbErrorLike {
  code?: string | null;
  message?: string | null;
}

const BUSINESS_SQLSTATES = new Set(["P0001", "P0002"]);

/**
 * Preserves intentional business-rule messages raised by RPCs (`P0001`/`P0002`)
 * while masking internal Postgres/PostgREST diagnostics and schema details.
 */
export function sanitizeDatabaseErrorMessage(
  err: DbErrorLike | null | undefined,
  fallback = "Could not complete request. Please try again."
): string {
  if (!err) return fallback;

  const code = err.code ?? "";
  const rawMessage = typeof err.message === "string" ? err.message.trim() : "";

  if (code === "23505") {
    if (rawMessage && !/violates unique constraint/i.test(rawMessage)) {
      return rawMessage;
    }
    return "This item already exists.";
  }

  if (BUSINESS_SQLSTATES.has(code) && rawMessage) {
    return rawMessage;
  }

  if (code === "22023" && rawMessage && !/\b(relation|column|schema|constraint)\b/i.test(rawMessage)) {
    return rawMessage;
  }

  return fallback;
}
