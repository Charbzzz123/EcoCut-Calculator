const SAFE_ERROR_NAMES: Readonly<Record<string, string>> = {
  AbortError: 'ABORTED',
  Error: 'ERROR',
  RangeError: 'RANGE_ERROR',
  SyntaxError: 'SYNTAX_ERROR',
  TimeoutError: 'TIMEOUT',
  TypeError: 'TYPE_ERROR',
};

const SAFE_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EAI_AGAIN',
  'ENOTFOUND',
  'ETIMEDOUT',
  'SQLITE_BUSY',
  'SQLITE_CONSTRAINT',
  'SQLITE_CORRUPT',
  'SQLITE_IOERR',
  'SQLITE_LOCKED',
]);

/** Return only allowlisted error identifiers; never return provider text or stack data. */
export function safeErrorCode(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'UNKNOWN';
  }

  const code = (error as NodeJS.ErrnoException).code;
  if (code && SAFE_ERROR_CODES.has(code)) {
    return code;
  }

  return SAFE_ERROR_NAMES[error.name] ?? 'UNKNOWN';
}
