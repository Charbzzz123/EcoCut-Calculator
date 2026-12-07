---
name: plan-sprint
description: Turn an EcoCut spec into ranked epics, stories and tasks for a GitHub Project iteration.
---

# plan sprint

Reuse existing tracker IDs. Search for existing work before creating items. An epic is an outcome, a story delivers a usable slice, and tasks are checkboxes unless they need separate tracking. Give each story its parent, acceptance examples, blockers and relative size. Rank prerequisites first, then pilot risk, operator value and effort. Put only ready stories within available capacity into the iteration. Use the authorized project, issue links and actual field IDs. Verify parent, status and iteration after writes. If Projects access is missing, return import-ready drafts and mark them unpublished.

When a real dependency stops work, mark the item **Blocked** in the source-of-truth tracker. Record what is missing, why it prevents the next action, who must act (if known), and the exact condition that clears the block. Keep dependent work out of Ready/capacity; distinguish blocked work from work that is merely queued. When the dependency changes, update the status and re-rank affected work.

[Upstream workflow](https://github.com/mattpocock/skills/blob/d65391149dbb5fe76478e76fa8d5122b2aa5a70e/skills/engineering/to-tickets/SKILL.md) · [EcoCut team workflow](../../../docs/team-workflow.md)
