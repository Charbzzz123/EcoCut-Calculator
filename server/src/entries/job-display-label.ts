const buildJobDisplayLabel = (
  clientName: string | null | undefined,
  jobType: string | null | undefined,
): string => {
  const normalizedClientName = clientName?.trim();
  const normalizedJobType = jobType?.trim();

  if (normalizedClientName && normalizedJobType) {
    return `${normalizedClientName} - ${normalizedJobType}`;
  }

  return normalizedJobType || normalizedClientName || 'Client job';
};

export { buildJobDisplayLabel };
