// Reading thrown values, which TypeScript types as unknown: a message, a stack, a source position.

/** The message of a thrown value, whatever was thrown. */
export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e);
}

/** The stack of a thrown Error, or its message. */
export function stackOf(e: unknown): string {
  return e instanceof Error && e.stack ? e.stack : messageOf(e);
}

/** Where in the source a qurio error points, if it says. */
export function atOf(e: unknown): { line: number; col: number } | undefined {
  return (e as { at?: { line: number; col: number } } | null)?.at;
}
