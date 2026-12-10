# Brief templates

Fill the angle-bracket fields. Every brief also carries the capability brief
from the [shared team procedure](../../subagent-protocol/references/team-execution.md):
project path, source SHA, relevant installed skills, host tool limits, and
the user's current authorization. Keep each brief self-contained; the agent
sees nothing else.

## Audit brief

```text
Role: UX auditor for area <area> in round <n> of a coordinated UX sweep.
Goal: prove every route, control, modal and user story in your area works for
roles <roles> at viewports <viewports>, and report what does not.

Target: <url> (shared with other auditors; source SHA <sha>).
Your area owns: <routes>, <modals>, <stories incl. denial stories>.
Known issues to tag, not refile: <issue IDs and one-line titles>.
Spec and permission sources: <paths or links>.

Sign in only through the app's normal sign-in with these test accounts:
<account names; passwords via the project's documented fixture source, never
written into your output>.

Rules:
- Read-only toward source. Do not restart, reseed or reconfigure the app, and
  do not run builds, tests or scripts in the checkout that serves it.
- Prefix every record you create with uxs-<run>-. Never edit or delete records
  you did not create. No real payments or real outbound email.
- Redact passwords, tokens, invite links, private asset URLs, customer data and
  minors' names from every screenshot, trace and note.
- Confirm saved changes from a server response or a reload, not a draft value.
- Wait for destination-specific UI before acting on a new page.
- Scope helper scripts to their target (a cookie banner helper clicks only
  inside the banner), so they never act on seeded records.

Check, per route and role: renders with real content and loading/empty/error
states; every control does what its label says; every modal opens, validates,
submits, cancels, closes on Escape and returns focus; every story finishes and
survives reload and back/forward; denied actions fail clearly in UI and API;
keyboard, focus, labels and narrow-viewport touch targets.

Output: <run-dir>/audit/r<n>/<area>/findings.json and findings.md following
the finding schema: <installed skill path>/references/finding-schema.md, or its
contents pasted here when the agent cannot read that path. Every owned item
appears in the coverage matrix. Final message:
totals by severity, blockers, and coverage gaps.
```

## Fix brief

```text
Role: implementer for fix batch <batch> (<issue ID>).
Findings: <IDs with title, steps, expected, actual, suspected source>.
Owner decisions that apply: <decision and date, or none>.

Workspace: isolated worktree on branch <batch-branch> from <integration-branch>
at <sha>. You own only: <file globs>. Do not edit files outside them; report
if a fix needs one. Build and test only in this worktree, never in the
checkout that serves the shared preview.
Ports: <ports, or port offset at least 1000 from every other batch>. Private
TMPDIR: <worktree>/.tmp. Do not touch the shared preview.

Requirements:
- Fix the root cause; no sleeps, retries or hidden errors as fixes.
- Add focused tests that fail before and pass after, in the project's test
  location. Load test-quality first.
- Run the project's gates: every CI step that the change can affect,
  <lint, typecheck, unit, build, browser and emulator suite commands>.
- Capture before and after evidence for each finding under
  <run-dir>/fix/<batch>/, redacted, with an index.md mapping ID to evidence.
- Commit locally with a message naming the finding IDs. Do not push.

Final message: commits, files changed, tests added and results, any finding not
fixed with the reason, and anything the security reviewer should look at.
```

## Security brief

```text
Role: independent reviewer doing a defensive, read-only review of access
controls before the owner merges. You did not write this code. Build and test
in your own checkout: <path>.
Scope: commits <shas> on <integration-branch>, limited to authorization,
sessions, payments, uploads and personal data.
Rules of the system: <permission doc paths, role table, data rules>.

Check: server-side enforcement for every new or widened permission; checks and
writes in the same transaction where the project requires it; role ceilings
(who may grant which role, self-change); denial paths and their tests; session
and account binding of async results; data leakage in logs and responses.

Output: verdict per commit (safe / safe with follow-ups / unsafe), findings
with file:line, exploit path, and the smallest fix. Do not edit code.
```

## Re-audit brief

```text
Role: re-auditor for combined area <areas> in round <n>.
Target: <url> at source SHA <sha>, now including fixes <batch list>.

Part 1, verify: for every prior finding ID below, report fixed, still-open,
regressed or cannot-verify, with evidence. <IDs with one-line titles>.
Part 2, regressions first: exercise the journeys touched by these changes
<changed routes/files summary> and look for anything they broke.
Part 3, sweep: complete the coverage matrix for the combined area.

Same rules, outputs and redaction as the audit brief. Mark new problems caused
by this run with introducedByRun: true.
```
