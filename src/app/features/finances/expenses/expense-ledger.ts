export const categories = {
  materials: 'Job materials and consumables',
  services: 'Job services and rentals',
  labor: 'Labor and reimbursements',
  travel: 'Fleet fuel and travel',
  maintenance: 'Equipment maintenance',
  acquisitions: 'Equipment acquisitions and upgrades',
  fleet: 'Fleet and equipment overhead',
  operations: 'Operations and administration',
  sales: 'Sales and training',
  other: 'Other or needs review',
} as const;

export type Category = keyof typeof categories;
export type DemoCompany = 'ecocut' | 'ecoair';
export type ExpenseAction =
  | { kind: 'credit'; cents: number }
  | { kind: 'reverse-credit'; target: string }
  | { kind: 'reverse-expense' };

export interface ExpenseActivity {
  id: string;
  on: string;
  note: string;
  action: ExpenseAction;
  cashCents: number;
}

export interface Expense {
  id: string;
  company: DemoCompany;
  on: string;
  cents: number;
  category: Category;
  description: string;
  vendor: string;
  jobId: string;
  reference: string;
  history: readonly ExpenseActivity[];
}

export function requireDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Enter a valid date.');
  const date = new Date(value + 'T00:00:00.000Z');
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('Enter a valid date.');
  }
}

export function expenseState(expense: Expense) {
  const reversed = expense.history.some((item) => item.action.kind === 'reverse-expense');
  const reversedCredits = new Set(
    expense.history.flatMap((item) =>
      item.action.kind === 'reverse-credit' ? [item.action.target] : [],
    ),
  );
  const credits = expense.history.filter(
    (item) => item.action.kind === 'credit' && !reversedCredits.has(item.id),
  );
  const creditCents = credits.reduce((total, item) => total - item.cashCents, 0);
  return { reversed, credits, creditCents, netCents: reversed ? 0 : expense.cents - creditCents };
}

export function addActivity(expense: Expense, input: Omit<ExpenseActivity, 'cashCents'>): Expense {
  requireDate(input.on);
  if (input.on < expense.on) throw new Error('The date cannot be before the expense.');
  if (expense.history.some((item) => item.on > input.on)) {
    throw new Error('Use a date on or after the last activity.');
  }
  if (!input.note.trim()) throw new Error('Enter a reason or reference for this activity.');
  if (expense.history.some((item) => item.id === input.id)) {
    throw new Error('This activity has already been recorded.');
  }

  const { reversed, credits, netCents } = expenseState(expense);
  if (reversed) throw new Error('This expense has already been reversed.');
  const action = input.action;
  let cashCents: number;
  switch (action.kind) {
    case 'credit':
      if (!Number.isSafeInteger(action.cents) || action.cents <= 0 || action.cents > netCents) {
        throw new Error('Enter a credit greater than zero and no more than the remaining expense.');
      }
      cashCents = -action.cents;
      break;
    case 'reverse-credit': {
      const original = credits.find((item) => item.id === action.target);
      if (!original) throw new Error('Choose a credit that has not been reversed.');

      cashCents = -original.cashCents;
      break;
    }
    case 'reverse-expense':
      if (credits.length)
        throw new Error('Reverse the vendor credits before reversing the expense.');
      cashCents = -expense.cents;
      break;
  }
  return { ...expense, history: [...expense.history, { ...input, cashCents }] };
}

export function expenseTotals(expenses: readonly Expense[], from: string, through: string) {
  const includes = (date: string) => (!from || date >= from) && (!through || date <= through);
  let paid = 0;
  let credits = 0;
  let corrections = 0;
  for (const expense of expenses) {
    if (includes(expense.on)) paid += expense.cents;
    for (const item of expense.history) {
      if (!includes(item.on)) continue;
      if (item.action.kind === 'reverse-expense') corrections += item.cashCents;
      else credits -= item.cashCents;
    }
  }
  return { paid, credits, corrections, net: paid - credits + corrections };
}
