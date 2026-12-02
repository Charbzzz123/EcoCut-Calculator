---
name: pr-draft
description: Prepare a pull request for a completed EcoCut branch targeting DEV or an explicitly chosen release base; publish or merge only when asked.
---

# pr draft

Check the actual base, branch diff and commit list. Give a short title, operator outcome, changes, actual verification, and remaining risk or follow-up. Use the repo PR template when present. Label future work clearly. Keep pushing, PR creation, approval and merge as separate actions; do them only when the owner asks.

When asked to publish, use the GitHub connector first. If a create or merge action returns 403, the repository's configured Git credential helper may still authorize GitHub REST API calls. Retrieve credentials with `git credential fill` inside a script, keep the token in memory, send it only as the API Authorization header, and never print, log, save, or paste it. Use the REST pull request create or merge endpoint, then verify the PR state, exact head SHA, base, mergeability and required checks before merging. If the credential helper has no token or REST also denies access, stop and report the blocker; do not switch to a browser sign-in or ask the owner to expose credentials unless necessary.

[Upstream workflow](https://github.com/mattpocock/skills/blob/d65391149dbb5fe76478e76fa8d5122b2aa5a70e/skills/engineering/pr/SKILL.md) · [EcoCut team workflow](../../../docs/team-workflow.md)
