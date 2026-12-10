import { BadRequestException } from '@nestjs/common';
import type { CreateEntryDto, HedgeConfigDto } from './create-entry.dto';

export interface OpportunityCreation {
  clientId?: string;
  entry: Omit<CreateEntryDto, 'calendar' | 'execution'>;
}

function readObject(value: unknown, label: string, fields?: readonly string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException(`Invalid ${label}.`);
  }
  const record = value as Record<string, unknown>;
  if (fields && Object.keys(record).some((key) => !fields.includes(key))) {
    throw new BadRequestException(`Unexpected field in ${label}.`);
  }
  return record;
}

function readText(value: unknown, field: string, required = false): string {
  if (value === undefined && !required) return '';
  if (
    typeof value !== 'string' ||
    /\p{Surrogate}/u.test(value) ||
    value.includes('\0') ||
    (required && !value.trim())
  ) {
    throw new BadRequestException(`Invalid ${field}.`);
  }
  return value.trim();
}

function readBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined || typeof value === 'boolean') return value;
  throw new BadRequestException(`Invalid ${field}.`);
}

function parseHedge(value: unknown): HedgeConfigDto {
  const { state, trim, rabattage } = readObject(value, 'hedge', [
    'state',
    'trim',
    'rabattage',
  ]);
  if (state !== 'none' && state !== 'trim' && state !== 'rabattage') {
    throw new BadRequestException('Invalid hedge state.');
  }
  const config: HedgeConfigDto = { state };
  if (trim !== undefined) {
    const { mode, preset, inside, top, outside } = readObject(trim, 'trim', [
      'mode',
      'preset',
      'inside',
      'top',
      'outside',
    ]);
    if (
      (mode !== 'custom' && mode !== 'preset') ||
      (preset !== undefined && preset !== 'normal' && preset !== 'total') ||
      (mode === 'preset' && preset === undefined)
    ) {
      throw new BadRequestException('Invalid trim configuration.');
    }
    config.trim = {
      mode,
      preset,
      inside: readBoolean(inside, 'inside'),
      top: readBoolean(top, 'top'),
      outside: readBoolean(outside, 'outside'),
    };
  }
  if (rabattage !== undefined) {
    const { option, partialAmountText } = readObject(rabattage, 'rabattage', [
      'option',
      'partialAmountText',
    ]);
    if (
      option !== 'partial' &&
      option !== 'total' &&
      option !== 'total_no_roots'
    ) {
      throw new BadRequestException('Invalid rabattage configuration.');
    }
    config.rabattage = {
      option,
      partialAmountText:
        readText(partialAmountText, 'partial amount') || undefined,
    };
  }
  return config;
}

export function parseOpportunityCreation(body: unknown): OpportunityCreation {
  const record = readObject(body, 'opportunity', [
    'variant',
    'form',
    'hedges',
    'followUpNote',
    'clientId',
  ]);
  const { variant } = record;
  if (variant !== 'customer' && variant !== 'warm-lead') {
    throw new BadRequestException('Invalid opportunity variant.');
  }
  const clientId = readText(
    record.clientId,
    'client ID',
    record.clientId !== undefined,
  );
  if (clientId && !/^[a-f0-9]{64}$/.test(clientId)) {
    throw new BadRequestException('Invalid client ID.');
  }
  const form = readObject(record.form, 'form', [
    'firstName',
    'lastName',
    'address',
    'phone',
    'email',
    'jobType',
    'jobValue',
    'desiredBudget',
    'additionalDetails',
  ]);
  const address = readText(form.address, 'address');
  const phone = readText(form.phone, 'phone');
  const email = readText(form.email, 'email');
  if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw new BadRequestException('Invalid email.');
  }
  if (phone && !/\d/.test(phone))
    throw new BadRequestException('Invalid phone.');
  if (!clientId && !email && !address && !phone) {
    throw new BadRequestException('Provide a client email, address or phone.');
  }
  const hedges = record.hedges;
  return {
    clientId: clientId || undefined,
    entry: {
      variant,
      form: {
        firstName: readText(form.firstName, 'first name', true),
        lastName: readText(form.lastName, 'last name', true),
        address,
        phone,
        email: email || undefined,
        ...parseWorkDetails(form),
      },
      hedges: parseHedges(hedges),
      followUpNote:
        readText(record.followUpNote, 'follow-up note') || undefined,
    },
  };
}

const workFields = [
  'jobType',
  'jobValue',
  'desiredBudget',
  'additionalDetails',
];

export function parseOpportunityDetails(body: unknown) {
  const record = readObject(body, 'opportunity details', [
    'form',
    'hedges',
    'followUpNote',
  ]);
  return {
    form: parseWorkDetails(readObject(record.form, 'work details', workFields)),
    hedges: parseHedges(record.hedges),
    followUpNote:
      record.followUpNote === undefined
        ? undefined
        : readText(record.followUpNote, 'follow-up note'),
  };
}

function parseWorkDetails(form: Record<string, unknown>) {
  return {
    jobType: readText(form.jobType, 'job type', true),
    jobValue: readText(form.jobValue, 'job value', true),
    desiredBudget: readText(form.desiredBudget, 'desired budget') || undefined,
    additionalDetails:
      readText(form.additionalDetails, 'additional details') || undefined,
  };
}

function parseHedges(value: unknown): Record<string, HedgeConfigDto> {
  const hedges = readObject(value, 'hedges');
  return Object.fromEntries(
    Object.keys(hedges)
      .sort()
      .map((key) => {
        if (readText(key, 'hedge name', true) !== key) {
          throw new BadRequestException('Invalid hedge name.');
        }
        return [key, parseHedge(hedges[key])];
      }),
  );
}
