# Finance pilot records

FIN-10 design approved by the owner. No PostgreSQL finance schema or live Finance API is implied. Reuse the [approved examples](../finance-and-equipment.md), [contract rules](../finance-contract-income.md) and synthetic [balance](../../server/src/finance/contract-balance.ts) and [store](../../server/src/finance/contract-store.ts) tests.

## Proposed records

Every record has company_id, an ID and a composite primary key (company_id, id). Resolve the actor from verified membership, require owner access, and apply company RLS in the same transaction as each operation. Store actor ID and recorded timestamp on postings. All references include company_id. The existing job key is crm_entries.jobs (company_id, opportunity_id), and client and roster keys are crm_entries.clients and crm_crew.roster (company_id, id). Preserve the job link when a job is completed.

| Record                    | Fields and constraints                                                                                                                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Money account             | Name, kind (cash, bank, card), opening amount and date. Keep account identifiers internal.                                                                                                                                                           |
| Contract                  | Job reference to jobs (company_id, opportunity_id), accepted date and original agreed cents. Unique (company_id, job_id). Confirm the accepted job in the write transaction.                                                                         |
| Contract change           | Contract ID, kind, cents where applicable, effective date, actor, recorded time, reason for amendments/cancellation/correction, target change for refund or reversal. Reference target within the same company and contract. Preserve posting order. |
| Account posting           | Account ID, signed cents, effective date, source and actor. One posting per tender. Require transfer legs to balance and prevent orphaned receipts or settlements.                                                                                   |
| Payment allocation        | Link receipt and contract within the company, amount allocated in cents. For pilot, one payment to one contract; keep receipt and allocation atomic. Refund links to original payment.                                                               |
| Supplier bill and expense | Category, supplier reference, due date, amount, optional job or asset reference. Record partial settlements with account and effective date; one cash posting per settlement.                                                                        |
| Inventory item            | Company category, item name, lifecycle status, optional acquisition date and employee assignment to roster. Link purchase and repair to one expense each. Retain sold and retired items. Record sale agreement separately from receipts.             |

Use PostgreSQL bigint cents and validate integer bounds at API boundaries. Pilot currency is CAD. Store effective dates as dates and recorded timestamps as timestamptz. Derive outstanding and credit due from current agreed value and net received. Canceled contracts retain net receipts as credit due. Cash activity uses effective dates across contracts. Transfers between accounts do not affect income or expense.

## Posting and corrections

Use a company-scoped retry key and canonical request fingerprint. In one transaction lock the contract or bill, check current balance and refundable amount, validate references, append the posting and store the retry result. Enforce a unique company/retry key and return the original result for identical requests. Reject changed payloads under the same key. Serialize competing requests on the affected record. Link reversals to original postings and require a reason. Reverse linked refunds before reversing their payment. Never edit posted history. Approved amendments may create a credit due.

## Proposed storage boundaries

Use a separate finance schema with company RLS and a non-owner runtime role. Every business foreign key includes the company ID. The API resolves the active owner membership inside the transaction. Keep migration ownership and runtime grants separate.

| Area               | Proposed keys and controls                                                                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts           | Company and account ID, kind, dated opening posting. Keep opening postings separate from income and expense.                                                                        |
| Contracts          | Company and contract ID, unique company and job ID, original agreed cents. Reference the existing job key. Append amendments and cancellations in posting order.                    |
| Posting            | Company and posting ID, account reference, signed cents, effective date, actor and recorded time. A transfer has two different accounts and equal opposite legs in one transaction. |
| Allocation         | Company, contract and posting references. Enforce one contract per payment for the pilot. Refunds and reversals reference their original posting and contract.                      |
| Bills and expenses | Company and record ID, supplier reference when supplied, category and optional job or asset reference. Settlements link to one bill and account posting.                            |
| Inventory          | Company and item ID, company-owned category and optional roster reference. Preserve lifecycle history and link purchase or repair costs once.                                       |
| Retry              | Unique company and retry key, canonical fingerprint and result reference. Store with the posting in the same transaction.                                                           |

Serialize writes on the affected contract or bill. Lock transfer accounts in stable ID order. Check membership again for each request. Deny direct cross-company references with composite foreign keys as well as RLS. Store monetary values as integer cents and reject values outside the API safe integer range.

## Acceptance probes

- Two companies cannot read, link, change or export each other’s records, including by direct ID. Revocation denies the next request.
- CAD 1,000 contract, CAD 250 deposit and CAD 50 refund yield CAD 800 outstanding. Effective-date cash activity shows +250 and -50 in their respective periods.
- Concurrent retries post once. Concurrent distinct refunds cannot exceed the original payment. Failed allocation rolls back the receipt and retry result.
- Cancellation retains receipts as credit due. Correct a payment with a linked reversal and verify original history remains visible.
- Partial supplier settlement reduces the bill once and changes cash once. Link a repair to an asset and verify no second expense. Restore into a disposable database and compare balances and links.

## Decisions remaining

The owner approved dated opening postings, paired transfer legs, supplier-scoped bill reference uniqueness when provided, and owner-created asset categories. Retention periods remain subject to company policy and accountant review before live data. Split tenders use separate account postings in one transaction under FIN-13. Multiple-contract allocations, tax automation, payroll and external payment processing require later decisions. The [disposable design probe](../../server/postgres/tests/finance-design-probe.sql) and [verification](../../server/scripts/verify-finance-design.cjs) test account balances, transfers, duplicate bills, company boundaries and logical restore. The probe is not a deployment migration. Full posting concurrency, refunds, allocation rollback and production migration grants still require implementation tests in the following tasks. FIN-10 is design only.
