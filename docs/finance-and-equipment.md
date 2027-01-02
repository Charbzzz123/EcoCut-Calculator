# Finance and Inventory plan

For EcoCut and EcoAir. This expands the [contract income scope](finance-contract-income.md). Each company gets its own records, categories, and reports. Start with owner access.

## What Finance could show

| Area         | What you can do                                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview     | See cash received, cash paid, outstanding customer balances, unpaid bills, spending by category, and equipment due for service. Filter by month, season, or custom dates. Open any total to see its entries |
| Contracts    | Confirm what the customer owes and record deposits, payments, refunds, and credits. Keep the contract balance separate from cash received during the period                                                 |
| Expenses     | Record a receipt or supplier bill once. Link it to a job, equipment, or overhead. Filter by category, vendor, job, equipment, and payment status                                                            |
| Equipment    | Find tools, machines, trucks, and trailers. See availability, past repairs, next service, running costs, and sale or retirement history                                                                     |
| Employee pay | Review approved hours and pay periods, reconcile external payroll, and understand labor cost by job and company                                                                                             |
| Reports      | Compare seasons, identify expensive equipment, and, once costs are complete, see estimated job contribution. Export the underlying records for an accountant                                                |

Jobber links expenses and receipts to jobs and tracks labor separately. Fleetio tracks service dates, readings, repair details, costs, and asset status. These are useful patterns for our workflows. [Jobber expenses](https://help.getjobber.com/en/articles/expenses/) · [Jobber job costing](https://help.getjobber.com/en/articles/job-costing/) · [Fleetio service history](https://help.fleetio.com/en-US/service-history-in-fleetio-go)

## Expenses and categories

Start with paid expenses, optional vendor and receipt, date, amount in CAD, category, description, and a job or equipment link when relevant. Keep receipt access company scoped. Support vendor credits and corrections, with the original record retained. Add supplier bill due dates, partial payments, and reimbursement tracking when needed. Record a supplier bill and payments against it once so an unpaid bill never appears as cash paid and paying it never creates a second expense.

| Category                            | Examples                                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Job materials and consumables       | Plants, materials, filters installed for customers, HVAC parts, fasteners, bags, blades and PPE supplies |
| Job services and rentals            | Subcontractors, equipment rental, disposal and tipping fees, job permits                                 |
| Labor and reimbursements            | Crew wages and employer costs, approved crew purchases, business travel reimbursements                   |
| Fleet fuel and travel               | Gas, diesel, oil, charging, tolls, parking                                                               |
| Equipment maintenance               | Preventive service, inspections, calibration, sharpening, replacement parts, shop labor                  |
| Equipment acquisitions and upgrades | Trimmers, generators, HVAC diagnostic tools, batteries, trucks, trailers, major upgrades                 |
| Fleet and equipment overhead        | Insurance, registration, leases, storage, telematics                                                     |
| Operations and administration       | Rent, utilities, phone, software, address lookup, bookkeeping, legal, bank and payment fees              |
| Sales and training                  | Marketing, uniforms, certifications and training                                                         |
| Other or needs review               | Unclassified purchases for the owner to review                                                           |

Allow company-specific labels and archive unused categories without changing history. Keep category separate from what the purchase supports. A repair can belong to a specific trailer and still be company overhead. Allow one receipt to be split between categories, jobs, or equipment, with the split amounts adding up to the receipt. Count reimbursements as settlement of the original expense. Keep equipment acquisitions, financing, sale proceeds, and ordinary operations separately visible for accountant review. Canadian guidance distinguishes routine repairs from improvements that may be capital expenses. [CRA guidance on current and capital expenses](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/sole-proprietorships-partnerships/business-expenses/current-capital-expenses.html)

### Expenses demo

In development, open **Finance → Open Expenses demo**. Record a paid expense under a category and link it to a fictional job or overhead. A matching vendor and receipt reference blocks duplicate entry while the original expense is active. Credits and reversals add dated entries to the history. Enter later activity on or after the last entry for that expense.

The date filters use the dates money moved or a correction was recorded. For example, a CAD 220 expense paid in November and a CAD 35 credit received in December show CAD 220 of net spending in November and CAD 35 returned in December.

Sample receipts open inside the selected company. Changes reset on reload. Live expenses and receipt files still need verified company access, private storage, and a privacy review before use.

## Employee pay and labor cost

In the company hub, choose a job in Finance to see recorded person-hours and the number of workers still clocked in. **View crew and hours** opens the same job in Runs. A scheduled duration can already exist in storage before a crew finishes. The summary counts only matching, closed assignment clocks and flags unverified completions. It excludes manual hours and separate time clocks. Recorded shifts use the existing nearest-quarter-hour rule with a 15-minute minimum. Elapsed time spans the first clock-in to final clock-out.

For example, two people starting at 09:00 and leaving at 10:30 and 11:00 record 3.5 person-hours over two elapsed hours. Hiring or finishing work leaves the contract, receivables and cash ledger unchanged. Profile rates can change. FIN-17 still needs historical compensation and approval before these hours can be used for pay or job costing. The table below describes future work.

| Area                   | Proposed behavior                                                                                                                                                                                                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compensation           | Support hourly rates and fixed salary, with company, effective date, amount, pay frequency, and approval history. Keep former employees and their historical pay records under the retention policy. Flag historical hours with no verified rate for review                                               |
| Hours review           | Review regular hours, approved overtime or premiums, paid leave, travel, training, and corrections. Separate job hours from overhead. Flag open shifts, duplicate or overlapping entries, and hours spanning a rate change. Use approved rates effective when the work happened                           |
| Salaried staff         | Record salary by pay period with effective dates. Allocate costs to jobs only under an agreed method, such as approved hours and an internal cost rate. Show unallocated salary as overhead and distinguish estimates from actual payroll                                                                 |
| Payroll reconciliation | Start with a reviewed pay-period summary from the payroll provider or bookkeeper. Keep gross wages, net pay, employee withholdings, employer contributions, benefits, and reimbursements distinct. Capture the provider reference and payment or remittance dates. Show outstanding amounts until settled |
| Corrections and access | Lock reviewed periods and record later changes as adjustments with a reason and audit trail. Restrict rates and pay records to approved company roles. Crew can eventually submit hours without seeing anyone else's pay. Keep bank details and government identifiers in the payroll system              |

**Labor cost and cash flow answer different questions.** For example, CAD 1,000 gross with CAD 200 withheld and CAD 100 employer contributions gives CAD 1,100 labor cost before other benefits. Cash out is CAD 800 on payday and CAD 300 when remitted. The CAD 200 employee withholding is already included in gross wages. Keep employee reimbursements separate from wages and use them to settle the original expense. Payroll calculations, filings, pay slips, and money movement stay with the external payroll system in the proposed first version. [CRA payroll guide](https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4001/employers-guide-payroll-deductions-remittances.html) · [Revenu Québec deductions and contributions](https://www.revenuquebec.ca/en/businesses/source-deductions-and-employer-contributions/calculating-source-deductions-and-contributions/)

### Payroll demo

Open **Finance → Open Payroll demo** in development. Choose a sample company and employee to add rates with effective dates, review daily hours, and flag missing rates. Approved hours retain their original rate. Hourly estimates show job and overhead costs separately. Salary is recorded per pay frequency and stays out of the hourly estimate.

Enter a fictional provider statement after approving the recorded hours for that period. The review locks the dates. Record the dates of net pay and remittance separately to see what remains outstanding. For CAD 1,000 gross, CAD 200 withheld and CAD 100 in employer contributions, the labor cost is CAD 1,100. Recording CAD 800 of net pay leaves CAD 300 outstanding.

The demo resets on reload. Live employee records, authorization, overnight shift review, payroll corrections, and provider integration remain future work.

## Equipment and maintenance

- **Register the asset.** Keep company, asset tag, name, type, make/model, optional serial or VIN, acquisition date and cost, vendor, location, and warranty expiry. Use a unique asset tag within each company. Attach an acquisition receipt or link the existing expense. Track rentals separately from owned equipment.
- **Record the work.** Keep a dated maintenance timeline for inspections, preventive service, breakdowns, and repairs. Capture issue, work done, shop or technician, machine hours or odometer reading when available, parts, labor, receipt or bill, warranty coverage, and downtime. Support in-house or warranty work with zero cash cost. Keep estimates separate from actual costs.
- **Plan the next service.** Start with due dates and an in-app Due soon or Overdue list. Later add thresholds for hours or kilometres using manual readings. An open repair keeps its own status until completed. Record meter replacements or corrections in history. [Fleetio service reminders](https://help.fleetio.com/service-reminders-schedules/service-reminders-overview)
- **See the cost once.** From a maintenance entry, link an existing expense or create it there. Use that same expense in Finance and the equipment timeline. Show acquisition, repairs, fuel, other operating costs and proceeds separately, then show net recorded cash cost. Keep internal labor estimates separate from paid expense totals.

| Equipment status | What happens                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Active           | Available and included in service reminders                                                                                                                        |
| Out of service   | Unavailable for new assignments once equipment assignment exists. Repair follow-ups stay visible and the equipment can return to Active                            |
| Retired          | Permanently removed from use. Record date and reason such as broken beyond repair, scrapped, or replaced. Keep the record and service history                      |
| Sold             | Removed from use. Record sale date, amount agreed, actual proceeds and date received, and a sale reference. Show proceeds separately from customer contract income |

Sold and Retired items leave the active list and stop generating service reminders. Find them under **All equipment** or through status filters. Preserve prior job links, costs, and historical reports. Allow the owner to correct a mistaken status with a reason and keep a record of the correction. Keep trade-ins, warranty replacements, and disposal costs linked to the old asset. A replacement receives its own record. [Fleetio vehicle statuses](https://help.fleetio.com/en_US/asset-management/vehicle-statuses) · [Fleetio archive behavior](https://help.fleetio.com/en_US/archive-restore-or-delete-vehicles)

### Equipment demo

In development, open **Finance → Open Equipment demo**. Register assets by company and track maintenance, status history, and sale payments. A maintenance entry can link an existing expense from the same company once. Equipment shows the current net expense after credits and corrections. The expense is recorded in one place. Service without a linked expense still appears in history.

Sold and retired assets remain searchable under **All equipment**. The agreed sale price and actual payments appear separately from contract income. Posted sale payments prevent changing the asset back from Sold. The demo supports fictional records and resets on reload. Live storage, access, and equipment reporting remain future work.

## Other gaps worth covering

| Gap                                | Proposed scope                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Collections and recurring work     | Add payment schedules and due dates, aging buckets for overdue balances, and internal follow-up tasks. Support deposits and progress payments. Decide whether seasonal agreements need multiple jobs under one contract before locking in the data model                                                                          |
| Shared purchases and employee time | Record a cost with the company that incurred it. Track approved allocations or documented intercompany charges later. A job in one company cannot reference the other company's receipt, equipment, or employee pay record                                                                                                        |
| Bank and card reconciliation       | Start with a monthly review against statements and an accountant export. Flag missing receipts, duplicate expenses, unmatched settlements, and transfers. A credit card payment settles the balance and does not repeat the original purchases. Use bank feeds later if manual reconciliation takes too long                      |
| Financing and owner money          | Separate loan proceeds, principal repayments, interest, owner contributions and draws, and transfers from operating income and spending. Record these separately when they are needed for a complete cash view                                                                                                                    |
| Taxes and reporting                | Keep payable or recoverable tax fields and actual amounts where confirmed. Rename or archive categories without breaking historical figures. Show which costs are missing before presenting a margin, and compare the same period across seasons. Review tax rules and accounting treatment with the bookkeeper before automating |
| Month-end close                    | Let the owner review exceptions, reconcile cash, and export by company and month. Preserve the export's source records and use dated adjustments after closing a reporting period                                                                                                                                                 |

## Owner pilot acceptance example

The [Finance backlog](work-tracker.md#finance-implementation-backlog) defines the release order. Use one company per workspace. The pilot owner can open Finance or Inventory from Home. Both use the same company records. Each summary links to the underlying entries.

1. Start with CAD 100 counted cash and CAD 500 in the bank. Confirm a CAD 1,000 job, collect CAD 300 in cash and CAD 200 by e-transfer. The customer owes CAD 500. Keep payment method separate from the account holding the money.
2. Register a tool without an assignee. Record a CAD 60 cash repair from its history. The same expense appears once in Finance. Deposit CAD 200 of physical cash at the bank. Expected balances are CAD 140 cash and CAD 900 bank. The deposit contributes zero income. Count CAD 135 and show a CAD 5 shortage pending an explained correction.
3. Add a CAD 40 Communications bill against a usage estimate. Pay CAD 15 from the bank. Show CAD 25 due and CAD 885 in the bank. The estimate, bill and payment refer to one charge. Track shared subscriptions once and flag unallocated amounts for review.
4. Receive ten filters, use two on the job and return one unused. Show nine on hand. Retire the tool, then record a later sale and collect payment separately. Preserve the repair, sale and stock histories.
5. Retry the writes, switch companies, attempt direct access with a denied account, restart and restore. Verify each company's totals and history. Complete existing production readiness, provider, privacy, recovery and UX checks before pilot sign-off.

### FIN-14 walkthrough status

EcoGrand is the sign-in and company picker. Finance, cash, supplier bills and inventory belong to the selected company. Its name or logo links back to its dashboard. Use Company hub to change workspaces. EcoCut uses its existing logo and green controls. EcoAir uses a blue theme and its company name. The combined owner dashboard remains a separate proposal under FIN-20.

The local synthetic PostgreSQL suite covers finance, inventory, company isolation, retries and logical restore. Chromium covers the desktop finance workflow and mobile navigation through cash, supplier bills and inventory using simulated identity. The owner still needs to review the example above on desktop and mobile and record acceptance or issues. Hosted recovery, privacy and provider checks remain separate release gates.

### Daily use

- Show amount, outstanding balance and any urgent exception on the main screen. Derive payment progress from transactions. Put full status filters, payment history and uncommon actions under **More**. Keep overdue warnings, excess payments and destructive confirmations visible when relevant.
- Allow the owner to create categories for each company. Start with name, category and individual or quantity tracking. Generate an editable unique tag for individual equipment. Allow unknown age for existing tools. Distinguish age since manufacture from time owned. Assignment, serial number, location, model, readings, warranty and notes are optional under **Advanced**. Require transaction fields only when recording the related activity.
- Show actual cash movements by date and outstanding balances as of the selected date. Separate transfers, credit card settlement, owner funding and equipment sale proceeds from job receipts. Record confirmed taxes separately. Show commitments and API estimates independently from paid amounts.
- For beta, extract text from PDFs first, then try local OCR on scans. Offer vendor, date, reference, currency, taxes, total and category as editable suggestions. Check arithmetic and duplicates, confirm the company and require approval. Any optional ChatGPT integration can create a draft only. Treat document text as data. Match bank imports against existing records before creating anything.

For job contribution, subtract direct costs from earned job revenue before overhead. Use approved crew hours at historical rates and the cost of stock actually consumed. Label estimates and missing inputs. A purchase and its use must never add the same cost twice. [Jobber job costing](https://help.getjobber.com/en/articles/job-costing/)

## Examples to verify when built

- A crew member works five approved hours at CAD 25 and three at CAD 30 after a raise. Base labor cost is CAD 215. A future raise keeps that period intact. Hours missing a rate are marked for review.
- A salaried employee has no job allocation that month. Finance includes actual salary in company labor cost and leaves individual job margin unchanged until there is an approved allocation.

- A CAD 220 repair with one receipt appears in both the trimmer timeline and Expenses. Company spending increases by CAD 220 once. A warranty repair adds a history entry with CAD 0 paid.
- A trailer is sold for CAD 1,000 and the buyer pays a week later. The trailer becomes Sold on the sale date. Cash flow shows CAD 1,000 on the payment date under equipment proceeds. Its repair history remains available. A broken trimmer can be Retired without any proceeds.
- A CAD 300 receipt covers CAD 100 in job materials and CAD 200 in repair parts. Company spending increases by CAD 300. Both breakdowns trace to the same receipt.
- Switching from EcoCut to EcoAir hides every EcoCut item, expense, receipt, and total, including direct links and exports.

Confirm the payroll source, tax treatment and any automated owner distributions before their respective implementation phases.

## PostgreSQL equipment register

INV-1 adds the same owner-scoped Inventory page to the company hub, workspace and Finance. Owners create and rename company categories, archive unused categories, and register individual or quantity-tracked items. An empty tag is generated automatically. Optional details include manufacture and acquisition dates, employee assignment, serial, location, model, warranty and notes.

The register shows age since manufacture and time owned when dates are known. Sold and retired items remain available through status filters. Status changes require a reason and preserve a dated revision history. Archived categories cannot be assigned to new items. An existing item can retain its archived category or inactive employee.

Apply [036_inventory_register.sql](../server/postgres/migrations/036_inventory_register.sql) after 035 using the migration administrator. Runtime access is restricted to active company owners. Edits use revision checks and request IDs to protect against stale changes and repeated submissions.

The disposable PostgreSQL rehearsal covers company isolation, duplicate tags and categories, concurrent edits, history and logical restore. Browser rehearsals exercise category creation and equipment retirement or sale. Maintenance, acquisition costs and sale receipts remain INV-2, and stock movements remain INV-3. No live providers are contacted.

## PostgreSQL supplier bills

Open **Company hub → Expenses**, or use the link in Finance. Owners create company expense categories, then enter a supplier bill with its due date, amount and optional reference. Advanced fields link a company job or equipment item. Choose an account and payment date to record a fully paid expense immediately. Otherwise, record payments against the bill as they occur.

The register shows remaining amounts and filters for overdue, due soon, upcoming and paid bills. Due soon covers the next seven days. Correct a payment by reversing it with a date and reason. The original payment remains visible. Finance cash activity includes each payment and reversal once on its effective date.

For Quo messaging/API, email, Places, Entra and hosting, enter the provider invoice identifier and the usage estimate when available. The register shows the booked invoice amount, estimate and difference separately. Invoice identifiers are unique per company and provider. Estimates are entered by the owner from usage evidence. This workflow does not fetch invoices or contact providers.

For example, enter a CAD 40 Quo invoice against a CAD 35 estimate. Pay CAD 15 from a bank account. The bill has CAD 25 remaining, the cash activity shows CAD 15 out, and the estimate difference is CAD 5. Retrying the same payment leaves both totals unchanged. Reverse the payment with a reason to restore the balance and cash.

After an interrupted bill or payment save, choose **Check expense register** to look for the original entry and update the balance. **Retry original save** repeats the same request and details. If a save was confirmed before the register failed to refresh, choose **Reload expense register**. After leaving the page, reopen the register and check the saved bill or payment history before entering it again.

Migration 037 adds owner-scoped, append-only bills, settlements and retry records. Supplier references are unique within a company and supplier when supplied. Writes check company membership and linked records, and serialize competing payments. The default application still uses SQLite. PostgreSQL verification uses disposable databases and simulated identity.

## PostgreSQL daily cash

Open **Daily cash** from the company hub or **Daily cash and accounts** in Finance. Create cash, bank and card accounts in Finance with dated opening balances. Review balances and activity for a date. Customer balances and unpaid bills shown alongside the date are current balances.

Record a transfer between two accounts, owner funding or withdrawal with a reason. Each transfer produces equal opposite account movements and contributes no income or spending. Card charges reduce the card account balance and a bank payment to the card is a transfer. Use split customer payments to record each tender's account, method and amount together. The entire split rolls back if any tender exceeds the contract balance.

Count physical cash and explain any difference. Saving records the variance as a dated cash adjustment and closes that account through the count date. Later corrections use a later date. Correct a transfer or owner movement with a linked reversal and reason. For example, start with CAD 100 cash and CAD 500 bank, receive CAD 300 cash and CAD 200 by transfer, then deposit CAD 200. The balances are CAD 200 cash and CAD 900 bank. Counting CAD 195 records a CAD 5 shortage.

Migration 038 adds owner-scoped movement, count, tender and retry records and a security-invoker cash ledger view. The ledger derives receipts and supplier spending from existing postings. Disposable PostgreSQL tests cover atomic splits, retries, isolation, count closure and logical restore. Browser checks exercise the count workflow with simulated identity. The default application remains SQLite.

## PostgreSQL equipment lifecycle

Open **Inventory → Service and costs** on an item. Record a purchase, repair or service with a linked expense or create the expense in the same action. Free service needs no expense. Record downtime and the next service date. Complete an open repair with a dated completion. Correct work with a reason, then link the existing expense to the replacement record. The expense remains in Finance.

**Service reminders** lists active and out-of-service equipment due within seven days or overdue. Sold and retired items are excluded. Record an individual item's sale agreement to mark it sold. Record later receipts separately against a money account. Reverse mistaken receipts before canceling the sale. Cancellation restores the previous equipment status.

The item view shows booked costs, paid costs, received sale proceeds and net cash cost. A linked expense is counted once. Sale receipts appear in cash activity separately from customer job income.

Migration 039 adds owner-scoped work, cost links, completions, sales, receipts and correction history. The disposable PostgreSQL and browser rehearsals use simulated identity and data. SQLite remains the default application store.

## PostgreSQL stock movements

Open **Inventory → Stock movements** for quantity-tracked items. Set the unit and low stock level, then record opening stock. Record receipts, use, returns or explained adjustments in the same unit. Quantities support three decimal places. Use can link to a job or repair. A receipt can reference an existing expense without creating another purchase.

Stock cannot go below zero. Returns reference the original use and cannot exceed the remaining issued quantity. Reverse a mistaken movement with a reason, then record the correction. Reverse linked returns before reversing their original use. Dates must be on or after the latest movement for that item. The register shows low stock and preserves the movement history.

If a stock save is interrupted, use **Check movement history** to look for the original movement and refresh the balance. **Retry original save** repeats the same request, including stock setup. The stock form is paused until the result is confirmed or the server rejects the request. After leaving the page, reopen the item and check its history before entering a movement again.

Migration 040 and the disposable PostgreSQL rehearsal cover scoped writes, concurrent issues, retries, corrections and restored balances. The default application remains SQLite.
