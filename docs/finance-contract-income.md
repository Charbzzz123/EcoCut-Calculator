# Finance contract income scope

FIN-1 proposal for Charbel to review. Finance currently shows address usage and estimated provider costs in USD. Jobs carry a quoted value and an opportunity status. Payments need their own records. See the [Finance and equipment proposal](finance-and-equipment.md) for spending, maintenance, equipment lifecycle, and later reporting.

## Owner workflow

1. Open **Finance → Contracts** for the selected company. See agreed value, net received, outstanding balances, and credits due. Search by client or contract and filter by status and date. Keep address usage in its own section.
2. From an accepted job, create one linked contract. Prefill a valid quoted job value and confirm the final amount the customer agreed to pay. Enter it manually if the quote is missing or invalid. An accepted job can have a contract while it is waiting to be scheduled.
3. Open the contract to record a deposit, a payment, or a refund made elsewhere. Show the updated balance and transaction history after saving.
4. Correct mistakes by reversing the original entry and recording the correct one. Keep the history of payments, changes to the agreed value, and cancellations.

| Item            | Proposed fields and rules                                                                                                                                                                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contract        | Company, linked accepted job, client from the job, accepted date, agreed payable amount in CAD, status, and reason for an amendment or cancellation                                                                                                                                                                                               |
| Transaction     | Type, amount, effective date, optional method and reference, operator, and recorded timestamp. Link refunds and reversals to the original transaction. Exclude card and bank details                                                                                                                                                              |
| Money           | Store exact cents. Validate positive amounts, the refundable balance, and company membership on the server. Later quote edits do not change the confirmed contract amount                                                                                                                                                                         |
| Contract totals | Use the accepted-date range in the company time zone. Sum the current agreed value of contracts excluding canceled ones. Show lifetime net received for the selected contracts, including canceled ones. Outstanding sums positive balances on non-canceled contracts. Show overpayments and unrefunded cash on canceled contracts as credits due |
| Cash activity   | Show payments less refunds and corrections by effective date across all contracts in that company, including earlier contracts. Label this separately from contract totals                                                                                                                                                                        |
| Access          | In the proposed first version, company owners can see and update Finance in their own workspace. Enforce access for direct links, API calls, and totals. Clear prior results on company switch                                                                                                                                                    |

## Acceptance examples

- A lead quoted at CAD 900 contributes nothing. After acceptance, the owner confirms CAD 1,000 and records a CAD 250 deposit. Finance shows CAD 1,000 agreed, CAD 250 received, and CAD 750 outstanding. Finishing the job leaves its payment balance unchanged.
- A January contract receives CAD 250 in February and refunds CAD 50 in March. The January contract view shows CAD 200 net received. February cash activity shows CAD 250 and March shows minus CAD 50.
- A double click or network retry records a payment once. Concurrent refunds cannot exceed the refundable amount. Reject an accidental overpayment and show the remaining balance. An approved price reduction can create a credit due.
- Canceling a contract with a deposit removes its agreed amount and outstanding balance from the totals. The deposit remains in net received and shows as credit due until refunded.
- Copying a job for next season starts it without the old contract or payments. A job with an active contract cannot be reopened or deleted until the owner resolves the contract. Preserve required financial records under the approved retention policy.
- An EcoAir owner cannot see EcoCut contracts through search, totals, or direct links. A failed load or save shows a retry. An empty workspace points to an accepted job as the starting point.

## Synthetic storage

FIN-3 uses an isolated SQLite database with fictional jobs owned by two test companies. The contract and history keys include the company. A write checks the latest history and appends its change in one transaction. Corrections preserve the original entries and require a reason. Repeat IDs with different dates or amounts are rejected. History keeps the effective date and the time the change was recorded.

The prototype takes company scope from its caller and has no application routes. The live version requires verified company membership, PostgreSQL integration and cross-company acceptance checks under PROD-3E.

## Contracts demo

Open **Finance → Open Contracts demo** in the development build. Choose EcoCut or EcoAir to see that sample company's jobs and totals. Search and filter by status and acceptance date. The accepted job shortcut in the Client book opens a fictional job without passing the client's data.

Create a contract for Sample Orchard at CAD 450, record CAD 100, then refund CAD 25. The outstanding amount is CAD 375. Canceling the contract makes the remaining CAD 75 a credit due. The demo stores changes in memory until the page reloads. It uses the shared balance rules with a static fixture and makes no finance API calls.

## Decisions before live use

- Confirm one contract per accepted job, or say if a single contract needs to cover several jobs.
- Confirm CAD, owner access, and whether the owner can enter the final payable amount directly. Invoice generation, tax calculation, collecting payments, accounting exports, and profit reports are outside this proposal.
- Choose whether to add contracts from accepted jobs or prompt during acceptance. Recommend a shortcut on the accepted job so the owner chooses when to confirm the amount.
- Apply the [company isolation plan](architecture/company-access-boundaries.md) and confirm the relevant [retention choices](data-retention.md) before enabling live records.
