import { BadRequestException } from '@nestjs/common';
export function paymentMethod(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (
    typeof value !== 'string' ||
    !['cash', 'e-transfer', 'card', 'cheque', 'other'].includes(value)
  )
    throw new BadRequestException('Choose a payment method.');
  return value;
}
