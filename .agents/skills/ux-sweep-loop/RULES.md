# UX Sweep Loop quick rules

> Load full `SKILL.md` when running this skill as a formal procedure.

## When to trigger
- "Full UX loop", "make sure every button works", "every page and modal", "all user stories work", pre-launch journey QA across roles.
- Not for a single-pass lint of changed UI files: use `ux-loop` or `ux-audit`.

## Loop
0. Preflight: target healthy, SHA, role accounts sign in for real, known issues, baseline gates, integration branch, run ledger.
1. Inventory routes, controls, modals and per-role user stories (including denials); partition into areas, one auditor each.
2. Parallel read-only audit on the shared app with a mandatory coverage matrix and findings JSON.
3. Triage: dedupe, verify blockers against spec and code, classify fix/known/owner/intended/out-of-scope, check existing sources before asking the owner, file umbrella plus batch issues.
4. Fix batches cut by file ownership, each in its own worktree and ports, with tests and before/after evidence.
5. Merge each batch as it lands, keep both sides on conflict, full gates, restart for server changes.
6. Independent security review of permission, session, payment and personal-data changes.
7. Re-audit with paired areas: verify every finding ID, hunt regressions first; stop on rounds, dry-stop or an owner blocker.
8. Wrap-up: tracker sync, one drafted PR, report. No push or deploy without approval.

## Run hygiene
- Shared app runs long enough for the round; nobody builds or tests in its checkout.
- Gates are every CI step, not just unit tests.
- Port offsets at least 1000 apart; private TMPDIR per emulator stack.
- Mix providers; on a failed agent, check for auto-resume, stop its leftover browser driver, cancel duplicates.
- Use the target project's copy rules, not the coordinator repo's.

## Never
- Bypass auth or fake roles · restart or reseed the shared app during audit · edit others' records
- Put secrets, invite links, private URLs, customer data or minors' names in evidence
- Treat silence as a pass · file intended behavior as a bug · hide a button as a permission fix
- Two agents editing one file · push, PR or deploy without approval
