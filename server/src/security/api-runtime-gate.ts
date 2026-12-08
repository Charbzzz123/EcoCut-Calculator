export function assertApiRuntimeCanStart(
  nodeEnvironment = process.env.NODE_ENV,
): void {
  if (nodeEnvironment === 'production') {
    throw new Error(
      'Production API startup is blocked until identity, company authorization, and isolation are complete.',
    );
  }
}
