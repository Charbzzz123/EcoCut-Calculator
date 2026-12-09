import { BadRequestException } from '@nestjs/common';
import type { CreateClockActionDto } from './create-clock-action.dto';

export function parseClockAction(body: unknown): CreateClockActionDto {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Provide a clock action.');
  }
  const { employeeId, action, siteLabel } = body as Record<string, unknown>;
  if (
    typeof employeeId !== 'string' ||
    !employeeId.trim() ||
    employeeId.includes('\0') ||
    (action !== 'clock_in' && action !== 'clock_out') ||
    (siteLabel !== undefined &&
      (typeof siteLabel !== 'string' || siteLabel.includes('\0')))
  ) {
    throw new BadRequestException('Invalid clock action fields.');
  }
  return { employeeId: employeeId.trim(), action, siteLabel };
}
