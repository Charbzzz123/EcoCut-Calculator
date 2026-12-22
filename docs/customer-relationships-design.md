# Customer relationships and household shortcuts

PROD-9 proposes a small company-scoped extension to Client Book. Each client keeps their own contact, opportunities, history and relationship status. This document defines acceptance examples for a later implementation review.

## Proposed scope

- A referral links a client to an existing referring client in the same company. Show “Referred by” on the recipient and “Referred clients” on the source. Store an optional short note and the actor and timestamp of changes. Allow correction or removal with history. Reject self-referrals and duplicate links.
- A household groups independent client records in one company. Start with at most one active household per client. Show the other members from each member’s record. Joining or leaving a household preserves individual contact details and job history.
- Offer an explicit copy of a selected member’s address when adding a household member. Preview the address and require confirmation. Later address edits remain independent. Sharing an address alone never creates a household or merges records.
- Restrict reads and writes to active company owners using the existing company transaction and row security. Validate both endpoints against the selected company. Preserve relationship changes in an audit history. Do not send messages or call address providers.

## Acceptance examples

| Scenario                                                 | Expected result                                                                                                       |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Add a referral from Alex to Morgan                       | Morgan shows Alex under Referred by. Alex shows Morgan under Referred clients. Both retain their own status and jobs. |
| Repeat the same referral or refer a client to themselves | No duplicate is created. Self-referral is rejected with a clear message.                                              |
| Correct a referral                                       | Both views reflect the correction. History retains the previous link and actor.                                       |
| Add two clients to a household                           | Each record shows the other member. Names, phone numbers, email and jobs remain separate.                             |
| Copy an address, then edit one member’s address          | The preview requires confirmation. The later edit affects only that member.                                           |
| Remove a household member                                | Reciprocal membership disappears. Client records and history remain. An empty household can be retired.               |
| Use an ID from another company or a revoked membership   | Access is denied without revealing the other company’s records.                                                       |
| Two owners edit the same membership                      | The stale change is rejected and the owner can reload. Retry of the same request adds no duplicate history.           |

## Owner decisions and implementation

The owner approved one household and one referrer per client. Circular referrals are rejected. Company owners may correct or remove links, with the actor, time, previous value and new value recorded. Relationship history follows the existing CRM retention review described in [Retention and deletion choices](data-retention.md). Retention periods remain subject to the company privacy lead’s review.

Migration 042 adds company-scoped links and an append-only change history. The owner workspace offers explicit address copying with confirmation. Client matching and independent contact details remain unchanged. No provider calls are made.
