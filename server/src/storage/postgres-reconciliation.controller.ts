import { CompanyOwnerApi } from '../security/api-access';
import {
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import { EntraTokenVerifier } from '../auth/entra-token-verifier.js';
import { withOwnerCompanyTransaction } from '../postgres/company-transaction';
import { SYNTHETIC_POSTGRES_POOL } from '../postgres/synthetic-postgres.module';

interface ReconciliationSummary {
  addresses: {
    accounts: number;
    counterRows: number;
    counterFingerprint: string;
    importedAccounts: number;
    importedCounterRows: number;
  };
  entries: {
    clients: number;
    clientDirectoryFingerprint: string;
    opportunities: number;
    openOpportunities: number;
    acceptedOpportunities: number;
    acceptedQuoteCents: string;
    acceptedQuotesNeedingReview: number;
    notProceedingOpportunities: number;
    opportunityFingerprint: string;
    jobs: number;
    bookedJobs: number;
    bookingFingerprint: string;
    jobsWithExecution: number;
    executionFingerprint: string;
    importRecorded: boolean;
  };
  crew: {
    roster: number;
    activeRoster: number;
    inactiveRoster: number;
    rosterFingerprint: string;
    history: number;
    scheduledHistory: number;
    completedHistory: number;
    cancelledHistory: number;
    historyFingerprint: string;
    assignments: number;
    assignmentFingerprint: string;
    hourEntries: number;
    totalHours: string;
    hoursFingerprint: string;
    importRecorded: boolean;
  };
  communications: {
    conversations: number;
    messages: number;
    chatRoutingFingerprint: string;
    importedReadMarkers: number;
    importedReadMarkerFingerprint: string;
    runtimeReadMarkers: number;
    importedSyncCursors: number;
    importedWebhookEvents: number;
    chatSyncFingerprint: string;
    importedQuoContacts: number;
    importedQuoPhoneLookups: number;
    quoContactIndexFingerprint: string;
    importedClientLinks: number;
    importedClientLinkFingerprint: string;
    runtimeClientLinks: number;
    importedSuppressions: number;
    importedSuppressionFingerprint: string;
    runtimeSuppressions: number;
    heldDispatches: number;
    heldDispatchFingerprint: string;
    importedBroadcastCampaigns: number;
    importedBroadcastAuditRecords: number;
    importedBroadcastDeliveryEvents: number;
    broadcastHistoryFingerprint: string;
    quoUsageMonths: number;
    quoUsageFingerprint: string;
    importRecorded: boolean;
  };
}

@CompanyOwnerApi()
@Controller('storage/postgres/companies/:companyId')
export class PostgresReconciliationController {
  constructor(
    private readonly verifier: EntraTokenVerifier,
    @Inject(SYNTHETIC_POSTGRES_POOL) private readonly pool: Pool | null,
  ) {}

  @Get('reconciliation')
  @Header('Cache-Control', 'no-store')
  async summary(
    @Headers('authorization') authorization: string | undefined,
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
  ) {
    const identity = await this.verifier.verifyAuthorization(authorization);
    if (!this.pool) throw new ServiceUnavailableException();
    return withOwnerCompanyTransaction(
      this.pool,
      { ...identity, companyId },
      'read',
      async (db) => {
        const { rows } = await db.query<{ summary: ReconciliationSummary }>(
          `WITH address_counters AS (
            SELECT count(DISTINCT account.account_key) AS accounts,
                   count(usage.month_key) AS counter_rows,
                   encode(sha256(convert_to(COALESCE(string_agg(
                     concat_ws(':', account.account_key, COALESCE(usage.month_key, '-'),
                       COALESCE(usage.metric, '-'), COALESCE(usage.count::text, '-')),
                     chr(10) ORDER BY account.account_key COLLATE "C",
                       usage.month_key COLLATE "C", usage.metric COLLATE "C"
                   ), ''), 'UTF8')), 'hex') AS fingerprint
            FROM crm_usage.address_accounts AS account
            LEFT JOIN crm_usage.address_monthly AS usage
              ON usage.company_id = account.company_id AND usage.account_id = account.id
            WHERE account.company_id = $1
          ), held_dispatches AS (
            SELECT count(campaign_id) AS total,
                   encode(sha256(convert_to(COALESCE(string_agg(
                     encode(convert_to(campaign_id, 'UTF8'), 'hex'),
                     chr(10) ORDER BY campaign_id COLLATE "C"
                   ), ''), 'UTF8')), 'hex') AS fingerprint
            FROM crm_communications.held_dispatches WHERE company_id = $1
          ), client_directory AS (
            SELECT count(*) AS total,
                   encode(sha256(convert_to(COALESCE(string_agg(
                     concat_ws(':',
                       encode(convert_to(id, 'UTF8'), 'hex'),
                       encode(convert_to(legacy_key, 'UTF8'), 'hex'),
                       encode(convert_to(COALESCE(contact_match_override, legacy_key), 'UTF8'), 'hex'),
                       CASE WHEN jsonb_typeof(contact->'firstName') = 'string'
                         THEN encode(convert_to(contact->>'firstName', 'UTF8'), 'hex')
                         ELSE '-' END,
                       CASE WHEN jsonb_typeof(contact->'lastName') = 'string'
                         THEN encode(convert_to(contact->>'lastName', 'UTF8'), 'hex')
                         ELSE '-' END,
                       CASE WHEN jsonb_typeof(contact->'address') = 'string'
                         THEN encode(convert_to(contact->>'address', 'UTF8'), 'hex')
                         ELSE '-' END,
                       CASE WHEN jsonb_typeof(contact->'phone') = 'string'
                         THEN encode(convert_to(contact->>'phone', 'UTF8'), 'hex')
                         ELSE '-' END,
                       CASE WHEN jsonb_typeof(contact->'email') = 'string'
                         THEN encode(convert_to(contact->>'email', 'UTF8'), 'hex')
                         ELSE '-' END
                     ), chr(10) ORDER BY id COLLATE "C"
                   ), ''), 'UTF8')), 'hex') AS fingerprint
            FROM crm_entries.clients WHERE company_id = $1
          ), sales AS (
            SELECT count(*) AS total,
                   count(*) FILTER (WHERE sales_status = 'open') AS open,
                   count(*) FILTER (WHERE sales_status = 'accepted') AS accepted,
                   count(*) FILTER (WHERE sales_status = 'not-proceeding') AS not_proceeding,
                   COALESCE(sum(quote_cents), 0)::text AS accepted_quote_cents,
                   count(*) FILTER (WHERE sales_status = 'accepted' AND quote_cents IS NULL) AS accepted_quotes_needing_review,
                   encode(sha256(convert_to(COALESCE(string_agg(
                     concat_ws(':',
                       encode(convert_to(id, 'UTF8'), 'hex'),
                       encode(convert_to(client_id, 'UTF8'), 'hex'),
                       encode(convert_to(sales_status, 'UTF8'), 'hex'),
                       encode(convert_to((extract(epoch FROM created_at) * 1000000)::numeric(30,0)::text, 'UTF8'), 'hex'),
                       encode(convert_to((extract(epoch FROM status_changed_at) * 1000000)::numeric(30,0)::text, 'UTF8'), 'hex'),
                       COALESCE(encode(convert_to((extract(epoch FROM accepted_at) * 1000000)::numeric(30,0)::text, 'UTF8'), 'hex'), '-'),
                       CASE WHEN jsonb_typeof(legacy_entry #> '{form,jobValue}') = 'string'
                         THEN encode(convert_to(legacy_entry #>> '{form,jobValue}', 'UTF8'), 'hex')
                         ELSE '-' END
                     ), chr(10) ORDER BY id COLLATE "C"
                   ), ''), 'UTF8')), 'hex') AS fingerprint
            FROM (
              SELECT id, client_id, sales_status, created_at, status_changed_at, accepted_at, legacy_entry, CASE
                WHEN sales_status = 'accepted'
                 AND jsonb_typeof(legacy_entry #> '{form,jobValue}') = 'string'
                 AND trim(legacy_entry #>> '{form,jobValue}') ~ '^[$]?[0-9]{1,18}([.][0-9]{1,2})?$'
                THEN (ltrim(trim(legacy_entry #>> '{form,jobValue}'), '$')::numeric * 100)::numeric(20,0)
              END AS quote_cents
              FROM crm_entries.opportunities WHERE company_id = $1
            ) AS opportunities
          ), job_summary AS (
            SELECT count(*) FILTER (WHERE calendar IS NOT NULL) AS booked_jobs,
                   encode(sha256(convert_to(COALESCE(string_agg(
                     concat_ws(':',
                       encode(convert_to(opportunity_id, 'UTF8'), 'hex'),
                       COALESCE(encode(convert_to(calendar->>'start', 'UTF8'), 'hex'), '-'),
                       COALESCE(encode(convert_to(calendar->>'end', 'UTF8'), 'hex'), '-'),
                       COALESCE(encode(convert_to(calendar->>'timeZone', 'UTF8'), 'hex'), '-'),
                       COALESCE(encode(convert_to(calendar->>'eventId', 'UTF8'), 'hex'), '-')
                     ), chr(10) ORDER BY opportunity_id COLLATE "C"
                   ) FILTER (WHERE calendar IS NOT NULL), ''), 'UTF8')), 'hex') AS fingerprint,
                   count(*) FILTER (WHERE execution IS NOT NULL) AS jobs_with_execution,
                   encode(sha256(convert_to(COALESCE(string_agg(
                     concat_ws(':',
                       encode(convert_to(opportunity_id, 'UTF8'), 'hex'),
                       CASE WHEN jsonb_typeof(execution->'status') = 'string'
                         THEN encode(convert_to(execution->>'status', 'UTF8'), 'hex')
                         ELSE '-' END,
                       CASE WHEN jsonb_typeof(execution->'startedAt') = 'string'
                         THEN encode(convert_to(execution->>'startedAt', 'UTF8'), 'hex')
                         ELSE '-' END,
                       CASE WHEN jsonb_typeof(execution->'endedAt') = 'string'
                         THEN encode(convert_to(execution->>'endedAt', 'UTF8'), 'hex')
                         ELSE '-' END,
                       CASE WHEN jsonb_typeof(execution->'completedByRole') = 'string'
                         THEN encode(convert_to(execution->>'completedByRole', 'UTF8'), 'hex')
                         ELSE '-' END,
                       CASE WHEN jsonb_typeof(execution->'totalHours') = 'number'
                         THEN encode(convert_to(trim_scale((execution->>'totalHours')::numeric)::text, 'UTF8'), 'hex')
                         ELSE '-' END,
                       COALESCE(encode(convert_to(crew.members, 'UTF8'), 'hex'), '-')
                     ), chr(10) ORDER BY opportunity_id COLLATE "C"
                   ) FILTER (WHERE execution IS NOT NULL), ''), 'UTF8')), 'hex') AS execution_fingerprint,
                   count(*) AS total_jobs
            FROM crm_entries.jobs
            LEFT JOIN LATERAL (
              SELECT COALESCE(string_agg(
                concat_ws(':',
                  CASE WHEN jsonb_typeof(member->'employeeId') = 'string'
                    THEN encode(convert_to(member->>'employeeId', 'UTF8'), 'hex')
                    ELSE '-' END,
                  CASE WHEN jsonb_typeof(member->'hoursWorked') = 'number'
                    THEN encode(convert_to(trim_scale((member->>'hoursWorked')::numeric)::text, 'UTF8'), 'hex')
                    ELSE '-' END
                ), chr(10) ORDER BY member_order
              ), '') AS members
              FROM jsonb_array_elements(
                CASE WHEN jsonb_typeof(execution->'crew') = 'array'
                  THEN execution->'crew' ELSE '[]'::jsonb END
              ) WITH ORDINALITY AS entries(member, member_order)
            ) AS crew ON jsonb_typeof(execution->'crew') = 'array'
            WHERE company_id = $1
          ), crew_roster AS (
            SELECT count(*) AS total,
                   count(*) FILTER (WHERE status = 'active') AS active,
                   count(*) FILTER (WHERE status = 'inactive') AS inactive,
                   encode(sha256(convert_to(COALESCE(string_agg(
                     concat_ws(':',
                       encode(convert_to(id, 'UTF8'), 'hex'),
                       CASE WHEN jsonb_typeof(legacy_record->'fullName') = 'string'
                         THEN encode(convert_to(legacy_record->>'fullName', 'UTF8'), 'hex')
                         ELSE '-' END,
                       encode(convert_to(status, 'UTF8'), 'hex'),
                       encode(convert_to(trim_scale(hourly_rate)::text, 'UTF8'), 'hex')
                     ), chr(10) ORDER BY id COLLATE "C"
                   ), ''), 'UTF8')), 'hex') AS fingerprint
            FROM crm_crew.roster WHERE company_id = $1
          ), crew_assignments AS (
            SELECT count(id) AS total,
                   encode(sha256(convert_to(COALESCE(string_agg(
                     concat_ws(':',
                       encode(convert_to(id, 'UTF8'), 'hex'),
                       COALESCE(encode(convert_to(job_id, 'UTF8'), 'hex'), '-')
                     ), chr(10) ORDER BY id COLLATE "C"
                   ), ''), 'UTF8')), 'hex') AS fingerprint
            FROM crm_crew.assignments WHERE company_id = $1
          ), history_counts AS (
            SELECT count(*) AS total,
                   count(*) FILTER (WHERE status = 'scheduled') AS scheduled,
                   count(*) FILTER (WHERE status = 'completed') AS completed,
                   count(*) FILTER (WHERE status = 'cancelled') AS cancelled,
                   encode(sha256(convert_to(COALESCE(string_agg(
                     concat_ws(':',
                       encode(convert_to(id, 'UTF8'), 'hex'),
                       encode(convert_to(employee_id, 'UTF8'), 'hex'),
                       COALESCE(encode(convert_to(job_id, 'UTF8'), 'hex'), '-'),
                       COALESCE(encode(convert_to(assignment_id, 'UTF8'), 'hex'), '-'),
                       COALESCE(encode(convert_to(continuity_id, 'UTF8'), 'hex'), '-'),
                       COALESCE(encode(convert_to(linked_hours_id, 'UTF8'), 'hex'), '-'),
                       encode(convert_to(status, 'UTF8'), 'hex'),
                       encode(convert_to(trim_scale(hours_worked)::text, 'UTF8'), 'hex'),
                       CASE WHEN jsonb_typeof(legacy_record->'scheduledStart') = 'string'
                         THEN encode(convert_to(legacy_record->>'scheduledStart', 'UTF8'), 'hex')
                         ELSE '-' END,
                       CASE WHEN jsonb_typeof(legacy_record->'scheduledEnd') = 'string'
                         THEN encode(convert_to(legacy_record->>'scheduledEnd', 'UTF8'), 'hex')
                         ELSE '-' END,
                       CASE WHEN jsonb_typeof(legacy_record->'runStartedAt') = 'string'
                         THEN encode(convert_to(legacy_record->>'runStartedAt', 'UTF8'), 'hex')
                         ELSE '-' END,
                       CASE WHEN jsonb_typeof(legacy_record->'runEndedAt') = 'string'
                         THEN encode(convert_to(legacy_record->>'runEndedAt', 'UTF8'), 'hex')
                         ELSE '-' END
                     ), chr(10) ORDER BY id COLLATE "C"
                   ), ''), 'UTF8')), 'hex') AS fingerprint
            FROM crm_crew.history WHERE company_id = $1
          )
          SELECT jsonb_build_object(
            'addresses', jsonb_build_object(
              'accounts', address_counters.accounts,
              'counterRows', address_counters.counter_rows,
              'counterFingerprint', address_counters.fingerprint,
              'importedAccounts', (SELECT count(company_id) FROM crm_usage.address_imports WHERE company_id = $1),
              'importedCounterRows', (
                SELECT COALESCE(sum(row_count), 0) FROM crm_usage.address_imports WHERE company_id = $1
              )
            ),
            'entries', jsonb_build_object(
              'clients', client_directory.total,
              'clientDirectoryFingerprint', client_directory.fingerprint,
              'opportunities', sales.total,
              'openOpportunities', sales.open,
              'acceptedOpportunities', sales.accepted,
              'acceptedQuoteCents', sales.accepted_quote_cents,
              'acceptedQuotesNeedingReview', sales.accepted_quotes_needing_review,
              'notProceedingOpportunities', sales.not_proceeding,
              'opportunityFingerprint', sales.fingerprint,
              'jobs', job_summary.total_jobs,
              'bookedJobs', job_summary.booked_jobs,
              'bookingFingerprint', job_summary.fingerprint,
              'jobsWithExecution', job_summary.jobs_with_execution,
              'executionFingerprint', job_summary.execution_fingerprint,
              'importRecorded', EXISTS (SELECT 1 FROM crm_entries.imports WHERE company_id = $1)
            ),
            'crew', (
              SELECT jsonb_build_object(
                'roster', crew_roster.total,
                'activeRoster', crew_roster.active,
                'inactiveRoster', crew_roster.inactive,
                'rosterFingerprint', crew_roster.fingerprint,
                'history', history_counts.total,
                'scheduledHistory', history_counts.scheduled,
                'completedHistory', history_counts.completed,
                'cancelledHistory', history_counts.cancelled,
                'historyFingerprint', history_counts.fingerprint,
                'assignments', crew_assignments.total,
                'assignmentFingerprint', crew_assignments.fingerprint,
                'hourEntries', count(*),
                'totalHours', COALESCE(sum(hours), 0)::text,
                'hoursFingerprint', encode(sha256(convert_to(COALESCE(string_agg(
                  concat_ws(':',
                    encode(convert_to(id, 'UTF8'), 'hex'),
                    encode(convert_to(employee_id, 'UTF8'), 'hex'),
                    COALESCE(encode(convert_to(job_id, 'UTF8'), 'hex'), '-'),
                    COALESCE(encode(convert_to(assignment_id, 'UTF8'), 'hex'), '-'),
                    COALESCE(encode(convert_to(history_id, 'UTF8'), 'hex'), '-'),
                    encode(convert_to(to_char(work_date, 'YYYY-MM-DD'), 'UTF8'), 'hex'),
                    encode(convert_to(source, 'UTF8'), 'hex'),
                    encode(convert_to(trim_scale(hours)::text, 'UTF8'), 'hex')
                  ), chr(10) ORDER BY id COLLATE "C"
                ), ''), 'UTF8')), 'hex'),
                'importRecorded', EXISTS (SELECT 1 FROM crm_crew.imports WHERE company_id = $1)
              )
              FROM crm_crew.hours WHERE company_id = $1
            ),
            'communications', (
              SELECT jsonb_build_object(
                'conversations', count(*) FILTER (WHERE kind = 'conversation'),
                'messages', count(*) FILTER (WHERE kind = 'message'),
                'chatRoutingFingerprint', encode(sha256(convert_to(COALESCE(string_agg(
                  concat_ws(':',
                    encode(convert_to(kind, 'UTF8'), 'hex'),
                    encode(convert_to(legacy_key, 'UTF8'), 'hex'),
                    CASE
                      WHEN kind = 'conversation' AND jsonb_typeof(payload #> '{payload,contactId}') = 'string'
                        THEN encode(convert_to(payload #>> '{payload,contactId}', 'UTF8'), 'hex')
                      WHEN kind = 'message' AND jsonb_typeof(payload->'conversation_id') = 'string'
                        THEN encode(convert_to(payload->>'conversation_id', 'UTF8'), 'hex')
                      ELSE '-'
                    END
                  ), chr(10) ORDER BY kind COLLATE "C", legacy_key COLLATE "C"
                ) FILTER (WHERE kind IN ('conversation', 'message')), ''), 'UTF8')), 'hex'),
                'importedReadMarkers', count(*) FILTER (WHERE kind = 'read_marker'),
                'importedReadMarkerFingerprint', encode(sha256(convert_to(COALESCE(string_agg(
                  concat_ws(':',
                    encode(convert_to(legacy_key, 'UTF8'), 'hex'),
                    CASE WHEN jsonb_typeof(payload->'conversation_id') = 'string'
                      THEN encode(convert_to(payload->>'conversation_id', 'UTF8'), 'hex') ELSE '-' END,
                    CASE WHEN jsonb_typeof(payload->'last_read_at') = 'string'
                      THEN encode(convert_to(payload->>'last_read_at', 'UTF8'), 'hex') ELSE '-' END
                  ), chr(10) ORDER BY legacy_key COLLATE "C"
                ) FILTER (WHERE kind = 'read_marker'), ''), 'UTF8')), 'hex'),
                'runtimeReadMarkers', (
                  SELECT count(*) FROM crm_communications.chat_read_markers WHERE company_id = $1
                ),
                'importedSyncCursors', count(*) FILTER (WHERE kind = 'cursor'),
                'importedWebhookEvents', count(*) FILTER (WHERE kind = 'webhook_event'),
                'chatSyncFingerprint', encode(sha256(convert_to(COALESCE(string_agg(
                  concat_ws(':',
                    encode(convert_to(kind, 'UTF8'), 'hex'),
                    encode(convert_to(legacy_key, 'UTF8'), 'hex'),
                    CASE WHEN kind = 'cursor' AND jsonb_typeof(payload->'cursor_value') = 'string'
                      THEN encode(convert_to(payload->>'cursor_value', 'UTF8'), 'hex') ELSE '-' END
                  ), chr(10) ORDER BY kind COLLATE "C", legacy_key COLLATE "C"
                ) FILTER (WHERE kind IN ('cursor', 'webhook_event')), ''), 'UTF8')), 'hex'),
                'importedQuoContacts', count(*) FILTER (WHERE kind = 'contact'),
                'importedQuoPhoneLookups', count(*) FILTER (WHERE kind = 'phone_lookup'),
                'quoContactIndexFingerprint', encode(sha256(convert_to(COALESCE(string_agg(
                  concat_ws(':',
                    encode(convert_to(kind, 'UTF8'), 'hex'),
                    encode(convert_to(legacy_key, 'UTF8'), 'hex'),
                    CASE
                      WHEN kind = 'contact' THEN encode(convert_to(
                        CASE WHEN payload->>'stale_at' IS NULL THEN 'active' ELSE 'stale' END, 'UTF8'), 'hex')
                      WHEN kind = 'phone_lookup' AND jsonb_typeof(payload->'contact_id') = 'string'
                        THEN encode(convert_to(payload->>'contact_id', 'UTF8'), 'hex')
                      ELSE '-'
                    END
                  ), chr(10) ORDER BY kind COLLATE "C", legacy_key COLLATE "C"
                ) FILTER (WHERE kind IN ('contact', 'phone_lookup')), ''), 'UTF8')), 'hex'),
                'importedClientLinks', count(*) FILTER (WHERE kind = 'client_link'),
                'importedClientLinkFingerprint', encode(sha256(convert_to(COALESCE(string_agg(
                  concat_ws(':',
                    encode(convert_to(legacy_key, 'UTF8'), 'hex'),
                    encode(convert_to(client_key, 'UTF8'), 'hex'),
                    CASE WHEN jsonb_typeof(payload->'quo_contact_id') = 'string'
                      THEN encode(convert_to(payload->>'quo_contact_id', 'UTF8'), 'hex')
                      ELSE '-' END
                  ), chr(10) ORDER BY legacy_key COLLATE "C"
                ) FILTER (WHERE kind = 'client_link'), ''), 'UTF8')), 'hex'),
                'runtimeClientLinks', (
                  SELECT count(*) FROM crm_communications.chat_client_links WHERE company_id = $1
                ),
                'importedSuppressions', count(*) FILTER (WHERE kind = 'suppression'),
                'importedSuppressionFingerprint', encode(sha256(convert_to(COALESCE(string_agg(
                  concat_ws(':',
                    encode(convert_to(legacy_key, 'UTF8'), 'hex'),
                    CASE WHEN jsonb_typeof(payload #> '{record,channel}') = 'string'
                      THEN encode(convert_to(payload #>> '{record,channel}', 'UTF8'), 'hex')
                      ELSE '-' END,
                    CASE WHEN jsonb_typeof(payload #> '{record,value}') = 'string'
                      THEN encode(convert_to(payload #>> '{record,value}', 'UTF8'), 'hex')
                      ELSE '-' END
                  ), chr(10) ORDER BY legacy_key COLLATE "C"
                ) FILTER (WHERE kind = 'suppression'), ''), 'UTF8')), 'hex'),
                'runtimeSuppressions', (
                  SELECT count(*) FROM crm_communications.runtime_suppressions WHERE company_id = $1
                ),
                'importRecorded', EXISTS (SELECT 1 FROM crm_communications.imports WHERE company_id = $1),
                'heldDispatches', held_dispatches.total,
                'heldDispatchFingerprint', held_dispatches.fingerprint,
                'importedBroadcastCampaigns', count(*) FILTER (WHERE kind = 'campaign'),
                'importedBroadcastAuditRecords', count(*) FILTER (WHERE kind = 'campaign_audit'),
                'importedBroadcastDeliveryEvents', count(*) FILTER (WHERE kind = 'campaign_event'),
                'broadcastHistoryFingerprint', encode(sha256(convert_to(COALESCE(string_agg(
                  concat_ws(':',
                    encode(convert_to(kind, 'UTF8'), 'hex'),
                    encode(convert_to(legacy_key, 'UTF8'), 'hex'),
                    CASE WHEN jsonb_typeof(payload #> '{record,campaignId}') = 'string'
                      THEN encode(convert_to(payload #>> '{record,campaignId}', 'UTF8'), 'hex') ELSE '-' END,
                    CASE
                      WHEN kind = 'campaign' AND jsonb_typeof(payload #> '{record,status}') = 'string'
                        THEN encode(convert_to(payload #>> '{record,status}', 'UTF8'), 'hex')
                      WHEN kind = 'campaign_audit' AND jsonb_typeof(payload #> '{record,action}') = 'string'
                        THEN encode(convert_to(payload #>> '{record,action}', 'UTF8'), 'hex')
                      WHEN kind = 'campaign_event' AND jsonb_typeof(payload #> '{record,eventType}') = 'string'
                        THEN encode(convert_to(payload #>> '{record,eventType}', 'UTF8'), 'hex')
                      ELSE '-'
                    END,
                    CASE WHEN kind IN ('campaign', 'campaign_event')
                        AND jsonb_typeof(payload #> '{record,channel}') = 'string'
                      THEN encode(convert_to(payload #>> '{record,channel}', 'UTF8'), 'hex') ELSE '-' END
                  ), chr(10) ORDER BY kind COLLATE "C", legacy_key COLLATE "C"
                ) FILTER (WHERE kind IN ('campaign', 'campaign_audit', 'campaign_event')), ''), 'UTF8')), 'hex'),
                'quoUsageMonths', count(*) FILTER (WHERE kind = 'monthly_usage'),
                'quoUsageFingerprint', encode(sha256(convert_to(COALESCE(string_agg(
                  concat_ws(':',
                    encode(convert_to(legacy_key, 'UTF8'), 'hex'),
                    CASE WHEN jsonb_typeof(payload->'month') = 'string'
                      THEN encode(convert_to(payload->>'month', 'UTF8'), 'hex') ELSE '-' END,
                    CASE WHEN jsonb_typeof(payload->'requests') = 'number'
                      THEN encode(convert_to(trim_scale((payload->>'requests')::numeric)::text, 'UTF8'), 'hex') ELSE '-' END,
                    CASE WHEN jsonb_typeof(payload->'successes') = 'number'
                      THEN encode(convert_to(trim_scale((payload->>'successes')::numeric)::text, 'UTF8'), 'hex') ELSE '-' END,
                    CASE WHEN jsonb_typeof(payload->'failures') = 'number'
                      THEN encode(convert_to(trim_scale((payload->>'failures')::numeric)::text, 'UTF8'), 'hex') ELSE '-' END,
                    CASE WHEN jsonb_typeof(payload->'rate_limited') = 'number'
                      THEN encode(convert_to(trim_scale((payload->>'rate_limited')::numeric)::text, 'UTF8'), 'hex') ELSE '-' END
                  ), chr(10) ORDER BY legacy_key COLLATE "C"
                ) FILTER (WHERE kind = 'monthly_usage'), ''), 'UTF8')), 'hex')
              )
              FROM crm_communications.records
              WHERE company_id = $1 AND kind IN ('conversation', 'message', 'read_marker', 'cursor', 'webhook_event', 'contact', 'phone_lookup', 'client_link', 'suppression', 'campaign', 'campaign_audit', 'campaign_event', 'monthly_usage')
            )
          ) AS summary FROM address_counters CROSS JOIN client_directory CROSS JOIN sales CROSS JOIN history_counts CROSS JOIN job_summary CROSS JOIN crew_roster CROSS JOIN crew_assignments CROSS JOIN held_dispatches`,
          [companyId],
        );
        return { companyId: companyId.toLowerCase(), ...rows[0].summary };
      },
    );
  }
}
