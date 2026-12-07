const CAD = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
const TORONTO_DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Toronto' });

export function formatCad(cents: number): string {
  return CAD.format(cents / 100);
}

export function todayInToronto(): string {
  return TORONTO_DATE.format(new Date());
}

export function parseCad(value: string): number {
  const amount = value.trim();
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(amount)) {
    throw new Error('Enter a CAD amount with up to two decimal places.');
  }
  const [dollars, fraction = ''] = amount.split('.');
  return Number(dollars) * 100 + Number(fraction.padEnd(2, '0'));
}
