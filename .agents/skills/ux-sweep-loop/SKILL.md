---
name: ux-sweep-loop
description: Coordinated multi-agent UX sweep of a running web app. Parallel auditors click every page, button, form and modal for every role and viewport, check that logical user stories finish, then the coordinator triages, fixes in isolated batches, merges, security-reviews permission changes, and re-audits until clean. Use for "full UX loop", "make sure every button works", or pre-launch journey QA. Not for a single-file UX lint pass (use ux-loop).
argument-hint: "--target URL [--areas a,b] [--roles r1,r2] [--viewports 390,1280] [--rounds N] [--dry-stop N] [--audit-only] [--integration-branch name] [--base branch] [--tracker none|unnamed|github] [--max-agents N]"
version: 1.1.0
author: arcwright
tags: [ux, qa, journeys, multi-agent, audit, loop, accessibility, permissions]
---

# UX Sweep Loop

**Goal:** prove that a running app works for real people. Every route renders
substantive content, every control does what its label says, every modal can
open, submit, cancel and recover, and every logical user story for every role
finishes end to end. Where it does not, fix it in tested, isolated batches and
re-audit until a round comes back clean.

The coordinator (you) plans, triages, merges and reports. Auditors and fixers
are delegated agents. Follow the host's delegation protocol and the
[shared team procedure](../subagent-protocol/references/team-execution.md) for
dispatch mechanics, capability briefs and concurrency. Delegation must already
be authorized: invoking this skill authorizes the agents it describes, nothing
more.

References, read when the phase needs them:

- [Finding schema and coverage matrix](references/finding-schema.md)
- [Brief templates](references/brief-templates.md) for audit, fix, security and re-audit agents
- [Triage playbook](references/triage-playbook.md) for classification, owner decisions and batching

Companion skills, loaded when relevant without asking: `playwright-cli` or the
host browser tools, `ux-audit`, `test-quality`, `systematic-debugging`,
`security-review`, the project's framework skills, and its tracker skill.

---

## Arguments

| Flag | Meaning | Default |
| --- | --- | --- |
| `--target` | Base URL of the running app under audit | the project's documented local dev URL |
| `--areas` | Product areas to partition by | derived from the route map |
| `--roles` | Roles to audit as | every role with a real test account |
| `--viewports` | Widths in px | `390,1280` |
| `--rounds` | Maximum audit rounds, including the first | `3` |
| `--dry-stop` | Stop after N consecutive rounds with no new fix-class finding | `1` |
| `--audit-only` | Report and file findings; no fixes | off |
| `--integration-branch` | Local branch that collects merged fixes and backs the preview | `ux-sweep/<date>` |
| `--base` | Branch the final PR targets | the project's development branch |
| `--tracker` | Where findings are filed | the project's documented tracker, else `none` |
| `--max-agents` | Concurrent delegated agents | host limit, at most `6` |

With no bounds, run the defaults and say so in the kickoff line. Do not stop to ask.

---

## Hard rules

- **Real authentication only.** Sign in through the app's ordinary flow with
  project test accounts. Never inject tokens, forge claims or bypass guards. A
  missing role account is a blocker to report, not a reason to fake one.
- **Shared environment discipline.** Auditors share one running app. They are
  read-only toward source, never restart or reseed it, create test records with a
  run prefix (for example `uxs-<run>-`), never delete or edit records they did not
  create, and never trigger real payments, real email to real people, or
  production systems. Helper scripts click only what they target: a cookie
  banner helper that matches any "Decline" button will decline a seeded offer.
- **The serving tree is read-only for everyone.** No agent builds, tests or runs
  scripts in the checkout that serves the shared app. A test script that rebuilds
  server code hot-reloads the running app and can crash it. Fixers, security
  reviewers and CI repair work in their own worktree or checkout.
- **Redact evidence.** No passwords, tokens, invite links, signed or private
  asset URLs, customer data or minors' names in findings, screenshots, traces,
  issues or reports. Use synthetic data only.
- **Coverage is mandatory.** Each auditor returns a coverage matrix that marks
  every route, control and modal it owns as `pass`, `fail`, `blocked` or `n/a`
  with a reason. Silence is not a pass.
- **Verify before labeling.** A blocker or permission finding is confirmed
  against the spec and the code before it is filed as such. Intended behavior is
  not a bug; record it as `intended` with the source.
- **Owners decide product questions.** Scope, copy with legal weight, removing a
  feature, or changing who may do what goes to the owner with a recommendation.
  First check existing sources (the spec, the live or legacy site, prior
  decisions) so the question is informed.
- **One owner per file.** Fix batches are cut so no two concurrent agents edit
  the same file. Each batch runs in its own worktree on its own ports.
- **Fixes carry tests and evidence.** Every fix batch adds focused tests, passes
  the project's gates, and records before and after evidence.
- **Permission changes get an independent review.** Any fix that touches
  authorization, sessions, payments or personal data is reviewed by a separate
  agent, preferably on another provider, before the PR.
- **Nothing leaves the machine without approval.** No push, PR, deploy or
  tracker-closing claim unless the user authorized it. The default end state is
  a local integration branch, a running preview, and a drafted PR description.

---

## Phase 0: Preflight

1. Read project instructions, the product spec and role/permission docs. Note
   sensitive-data rules and environment limits (for example, payments disabled
   locally).
2. Confirm the target is up and healthy. Record the source SHA it runs. If you
   start it yourself, run it as a background task whose time limit covers the
   whole round (host defaults can stop it after 30 minutes), and note whether a
   restart reseeds data, because auditors lose their records when it does.
3. List roles and confirm each test account can sign in. Record seed data the
   journeys need (a store, a product, an order) and what is missing.
4. Pull open issues from the tracker for the affected areas so auditors can tag
   known problems instead of refiling them.
5. Create the integration branch from the current preview state, run the
   project's gates once, and record the baseline. The gates are every job and
   step in the project's CI config (browser suites, emulator suites, audits),
   not only unit tests, typecheck and lint. A red baseline is reported, not
   silently absorbed.
6. Create the run directory under
   `_arcwright/_memory/skill-runs/ux-sweep-loop-<run-id>/` with `ledger.md`.

## Phase 1: Inventory and partition

Build the map auditors work from, from source and from the running app:

- **Routes:** router config plus navigation links, including deep links, 404,
  sign-in redirects and role-gated pages.
- **Controls and modals:** buttons, menus, forms, dialogs, drawers and toasts per
  route (search the component tree for dialog and form primitives).
- **User stories:** from the spec and the roles table, write the journeys each
  role should be able to finish, including denial journeys (a role that must
  *not* reach something).

Partition into areas of similar size. Assign each area one auditor with every
role and viewport it needs, so findings are not duplicated across agents. Mix
providers across auditors when available; different models find different
problems, and one provider's usage limit then cannot stop a whole round. Write
the partition to the ledger.

## Phase 2: Parallel audit

Dispatch one auditor per area with the
[audit brief](references/brief-templates.md#audit-brief). Each auditor checks:

1. **Renders:** every route loads without console errors, at every viewport,
   with real content, sensible loading, empty and error states, and no
   placeholder or lorem text.
2. **Every control:** each button and link does what its label says, with
   visible feedback; disabled states explain themselves.
3. **Every modal:** opens, validates, submits, cancels, closes on Escape,
   returns focus, and survives a failed request.
4. **Journeys:** each assigned user story finishes end to end, survives reload,
   back and forward, and persists what it claims to save (confirmed by the
   server, not a draft value).
5. **Permissions:** each role sees only what it may, and denied actions fail
   clearly in the UI and at the API.
6. **Basics:** keyboard reachability, visible focus, labels, contrast, and touch
   targets on narrow viewports.

Outputs land in `<run-dir>/audit/r<round>/<area>/findings.{json,md}` following the
[finding schema](references/finding-schema.md). Track progress in the ledger.
While auditors run, route new owner input to the agent that owns that area
instead of starting another one.

If an agent fails (for example on a usage limit), check whether the host will
resume it before dispatching a replacement, stop any browser driver it left
running, and cancel whichever copy you do not need so two agents never audit the
same area.

## Phase 3: Triage

Follow the [triage playbook](references/triage-playbook.md):

1. Merge and dedupe findings across areas, keeping stable IDs.
2. Verify every blocker and permission claim against spec and code.
3. Classify each finding as `fix`, `known` (link the existing issue), `owner`
   (needs a decision), `intended`, or `out-of-scope`.
4. For `owner` items, check existing sources, then ask one batched question
   with a recommended option per item. Wait for answers before fixing those
   items; fix everything else meanwhile.
5. File one umbrella issue for the run, separate issues for blockers, and one
   sub-issue per fix batch. Read back what was written.

With `--audit-only`, stop here and go to Phase 8.

## Phase 4: Fix fan-out

Cut fix batches by file ownership, not by finding severity alone. Each batch
gets the [fix brief](references/brief-templates.md#fix-brief): its findings, an
isolated worktree branched from the integration branch, unique ports, required
tests, gates, and an evidence directory. If the host cannot create a checkout in
the target project, create the worktree yourself and pass its path.

- **Ports:** when the project's launcher takes a port offset, space offsets at
  least 1000 apart. Base ports are often 100 apart, so offsets 100 apart collide.
- **Temp files:** give each local emulator stack its own `TMPDIR`; shared temp
  directories let parallel stacks overwrite each other's stored files.
- **Conventions:** carry the target project's copy and style rules into briefs,
  not the coordinator repository's. Respect
`--max-agents`; queue the rest. When an owner decision arrives mid-run, send it
to the batch that owns the files.

## Phase 5: Integrate

Merge each batch into the integration branch as soon as it reports done:

1. Review the diff for scope creep and leaked secrets or personal data.
2. Merge. On conflict, keep both sides' intent, then remove what became unused.
3. Rebuild shared packages, run the full gates (every CI step), and restart the
   preview when server or build-time code changed. A batch's green unit tests do
   not show that another suite it never ran still passes.
4. Update the ledger and tell the user what is now live in the preview.

## Phase 6: Security review

Collect every merged change touching authorization, sessions, payments, uploads
or personal data. Send them to an independent reviewer with the
[security brief](references/brief-templates.md#security-brief), in its own
checkout. Word the brief as a defensive review of access controls, and name a
second provider in case the first declines security work. Confirmed gaps
become a hardening batch through Phases 4 and 5. Server-side enforcement is
required; hiding a button is not a permission fix.

## Phase 7: Re-audit loop

Start the next round with fewer, larger areas (pair the original areas) and the
[re-audit brief](references/brief-templates.md#re-audit-brief). Each re-auditor:

- verifies every prior finding ID as `fixed`, `still-open` or `regressed`;
- hunts for new problems introduced by this run's changes first, then anything
  missed;
- returns a fresh coverage matrix.

New fix-class findings go back through Phases 3 to 6. Stop at the first of
`--rounds` reached, `--dry-stop` consecutive rounds with no new fix-class
finding, or a blocker that needs the owner. Fixes made after the last round are
covered by tests only; list them in the report as not re-audited.

## Phase 8: Wrap-up

1. Run the full gates on the integration branch one last time.
2. Sync the tracker: per finding, fixed with evidence, known, owner-pending or
   deferred with a reason. Keep implemented, merged locally, pushed and deployed
   distinct.
3. Draft one PR description covering the whole run with a Tests section
   (commands, results, unrun checks). Open it only with approval.
4. Report to the user: rounds run, findings by severity and status, coverage
   gaps (`blocked` items and why), owner decisions still open, and the exact
   next step. Never deploy.

## Ledger

`<run-dir>/ledger.md` holds the partition, agent IDs and ports, every finding
ID with its status, owner questions and answers, merged branches with SHAs, gate
results per merge, and the stop reason. Update it at each phase boundary so a
fresh coordinator can resume from it.
