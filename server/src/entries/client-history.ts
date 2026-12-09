import type {
  EntryFormDto,
  HedgeConfigDto,
  RabattageConfigDto,
  SalesStatus,
  TrimConfigDto,
} from './dto/create-entry.dto';
import type {
  ClientHistoryEntry,
  ClientSummary,
  StoredEntry,
} from './entries.types';
import { buildJobDisplayLabel } from './job-display-label';

const HEDGE_IDS = [
  'hedge-1',
  'hedge-2',
  'hedge-3',
  'hedge-4',
  'hedge-5',
  'hedge-6',
  'hedge-7',
  'hedge-8',
] as const;

const HEDGE_LABELS: Record<string, string> = {
  'hedge-1': 'Front Left',
  'hedge-2': 'Left',
  'hedge-3': 'Back',
  'hedge-4': 'Right',
  'hedge-5': 'Right House',
  'hedge-6': 'Left House',
  'hedge-7': 'Front Right',
  'hedge-8': 'Parking',
};

type HedgeId = (typeof HEDGE_IDS)[number];
type HedgeConfigMap = Record<string, HedgeConfigDto>;

export function toClientHistoryEntry(
  entry: StoredEntry,
  salesStatus: SalesStatus,
): ClientHistoryEntry {
  return {
    entryId: entry.id,
    createdAt: resolveJobTimestamp(entry),
    clientNameSnapshot: entry.clientNameSnapshot,
    displayLabel:
      entry.displayLabel ??
      buildJobDisplayLabel(
        entry.clientNameSnapshot ?? resolveClientName(entry.form),
        entry.form.jobType,
      ),
    variant: entry.variant,
    salesStatus: salesStatus,
    salesStatusChangedAt: entry.salesStatusChangedAt,
    followUpNote: entry.followUpNote,
    jobValue: entry.form.jobValue,
    jobType: entry.form.jobType,
    location: entry.form.address,
    contactPhone: entry.form.phone,
    contactEmail: entry.form.email,
    desiredBudget: entry.form.desiredBudget,
    additionalDetails: entry.form.additionalDetails,
    calendar: entry.calendar,
    execution: entry.execution,
    hedges: entry.hedges,
    hedgePlan: describeHedgePlan(entry.hedges),
    form: { ...entry.form },
  };
}

export function resolveRelationshipStatus(
  acceptedOpportunityCount: number,
  openOpportunityCount: number,
): ClientSummary['relationshipStatus'] {
  if (acceptedOpportunityCount > 0) {
    return 'customer';
  }
  return openOpportunityCount > 0 ? 'lead' : 'inactive';
}

export function resolveJobTimestamp(entry: StoredEntry): string {
  return entry.calendar?.start ?? entry.createdAt;
}

export function resolveClientName(form: EntryFormDto): string | null {
  return `${form.firstName} ${form.lastName}`.trim() || null;
}

function describeHedgePlan(hedges: HedgeConfigMap): string[] {
  const handled = new Set<string>();
  const lines: string[] = [];
  const pair = (a: HedgeId, b: HedgeId) => {
    const first = hedges[a];
    const second = hedges[b];
    if (
      first &&
      second &&
      first.state !== 'none' &&
      first.state === second.state
    ) {
      handled.add(a);
      handled.add(b);
      if (first.state === 'trim') {
        lines.push(`Front Trim ${describeMergedTrim(first.trim, second.trim)}`);
      } else if (first.state === 'rabattage') {
        lines.push(
          `Front Rabattage ${describeMergedRabattage(first.rabattage, second.rabattage)}`,
        );
      }
    }
  };
  pair('hedge-1', 'hedge-7');

  const orderedKeys: string[] = [
    ...HEDGE_IDS,
    ...Object.keys(hedges).filter((key) => !HEDGE_IDS.includes(key as HedgeId)),
  ];
  for (const key of orderedKeys) {
    if (handled.has(key)) {
      continue;
    }
    const config = hedges[key];
    if (!config || config.state === 'none') {
      continue;
    }
    const label = HEDGE_LABELS[key] ?? key;
    if (config.state === 'trim') {
      lines.push(`${label} Trim ${describeTrim(config.trim)}`);
    } else if (config.state === 'rabattage') {
      lines.push(`${label} Rabattage ${describeRabattage(config.rabattage)}`);
    } else {
      lines.push(`${label} (${config.state as string})`);
    }
  }
  return lines;
}

function describeTrim(config?: TrimConfigDto): string {
  if (!config) {
    return '(custom)';
  }
  if (config.mode === 'preset') {
    switch (config.preset) {
      case 'normal':
        return 'N';
      case 'total':
        return 'T';
      default:
        return '(custom)';
    }
  }
  const tags: string[] = [];
  if (config.inside) {
    tags.push('i');
  }
  if (config.top) {
    tags.push('t');
  }
  if (config.outside) {
    tags.push('o');
  }
  return tags.length ? `(${tags.join(',')})` : '(custom)';
}

function describeMergedTrim(a?: TrimConfigDto, b?: TrimConfigDto): string {
  const first = describeTrim(a);
  const second = describeTrim(b);
  if (!second || first === second) {
    return first;
  }
  if (first.startsWith('(') && second.startsWith('(')) {
    const combined = new Set<string>();
    const allowed = new Set(['i', 't', 'o']);
    first
      .slice(1, -1)
      .split(',')
      .map((tag) => tag.trim())
      .filter((tag) => allowed.has(tag))
      .forEach((tag) => combined.add(tag));
    second
      .slice(1, -1)
      .split(',')
      .map((tag) => tag.trim())
      .filter((tag) => allowed.has(tag))
      .forEach((tag) => combined.add(tag));
    if (combined.size > 0) {
      return `(${Array.from(combined).join(',')})`;
    }
  }
  return first;
}

function describeRabattage(config?: RabattageConfigDto): string {
  if (!config) {
    return 'T';
  }
  if (config.option === 'partial') {
    const text = config.partialAmountText?.trim();
    return text ? `P: ${text}` : 'P';
  }
  if (config.option === 'total_no_roots') {
    return 'TnoRoots';
  }
  return 'T';
}

function describeMergedRabattage(
  a?: RabattageConfigDto,
  b?: RabattageConfigDto,
): string {
  const first = describeRabattage(a);
  const second = describeRabattage(b);
  if (!second || first === second) {
    return first;
  }
  return first;
}
