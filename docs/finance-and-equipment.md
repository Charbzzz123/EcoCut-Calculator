# Finance, spending, and equipment proposal

For EcoCut and EcoAir. This expands the [contract income draft](finance-contract-income.md). Each company gets its own records, categories, and reports. Start with owner access.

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

Employees already has an hourly rate on the profile, clock records, and crew hours linked to jobs. Use those hours as the starting point. Add a confidential compensation history and a pay-period review so labor cost and actual cash paid can be reconciled.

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

## Suggested build order

See the [ordered Finance tasks](work-tracker.md#finance-implementation-backlog) for dependencies and verification.

| Order | Deliverable                                                                                                                                | Why                                                                                     |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| 1     | Contract income and basic expenses                                                                                                         | Enter real operating figures once and see where money came in and went out              |
| 2     | Equipment register, service history, repair expense links, and Sold or Retired actions                                                     | Track machine costs and condition using the same expense records                        |
| 3     | Hourly and salaried pay history, hours review, and payroll reconciliation                                                                  | Verify what each company owes and paid before relying on labor cost or job contribution |
| 4     | Bills, receipt splits, reimbursements, service reminders, warranty follow-ups and monthly exports                                          | Handle repeat work and exceptions with a clear audit trail                              |
| 5     | Job contribution, seasonal budgets, cost per equipment hour or kilometre, and repair-versus-replace reports                                | Build on reliable revenue, linked costs, maintenance history and approved crew hours    |
| Later | Recurring contracts and bills, purchase orders, spare parts inventory, receipt scanning, equipment assignment, and accounting integrations | Prioritize based on which manual work is taking time                                    |

For job contribution, use agreed revenue and direct costs, with a clear indication when cost data is incomplete. Reuse tracked crew hours with a rate stored for the period worked. Count each material, labor, or repair cost only once. Keep overhead and cash flow separate. [Jobber job costing and duplicate cost example](https://help.getjobber.com/en/articles/job-costing/)

## Examples to verify when built

- A crew member works five approved hours at CAD 25 and three at CAD 30 after a raise. Base labor cost is CAD 215. A future raise keeps that period intact. Hours missing a rate are marked for review.
- A salaried employee has no job allocation that month. Finance includes actual salary in company labor cost and leaves individual job margin unchanged until there is an approved allocation.

- A CAD 220 repair with one receipt appears in both the trimmer timeline and Expenses. Company spending increases by CAD 220 once. A warranty repair adds a history entry with CAD 0 paid.
- A trailer is sold for CAD 1,000 and the buyer pays a week later. The trailer becomes Sold on the sale date. Cash flow shows CAD 1,000 on the payment date under equipment proceeds. Its repair history remains available. A broken trimmer can be Retired without any proceeds.
- A CAD 300 receipt covers CAD 100 in job materials and CAD 200 in repair parts. Company spending increases by CAD 300. Both breakdowns trace to the same receipt.
- Switching from EcoCut to EcoAir hides every EcoCut item, expense, receipt, and total, including direct links and exports.

**For review.** Confirm whether basic Expenses and Equipment should follow Contracts immediately, which categories fit each company, whether the first equipment release needs reminders or only history, and what payroll summary your bookkeeper or provider can supply. Tax calculations and depreciation are separate decisions.
