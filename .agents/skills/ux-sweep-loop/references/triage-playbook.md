# Triage playbook

Triage turns raw auditor output into a short list of decisions and fix batches.
The coordinator does it directly; it is cheap compared with fixing the wrong thing.

## 1. Aggregate

Load every `findings.json` for the round. Merge duplicates that describe the same
root cause from different areas, roles or viewports: keep the lowest ID, list the
others as aliases, and keep the highest severity. Count `blocked` coverage rows
separately; they are gaps to report, not findings.

## 2. Verify claims that matter

Before anything is filed as a `blocker` or `permission` finding:

- Reproduce it yourself or read the code path that produces it.
- Check the spec, role docs and recorded owner decisions. Auditors often flag
  deliberate behavior (a page hidden from a role, a disabled feature in local
  runtime) as broken.
- Downgrade or reclassify when the evidence does not hold, and note why.

## 3. Classify

| Class | Meaning | Action |
| --- | --- | --- |
| `fix` | Real defect within the requested scope | Goes into a fix batch |
| `known` | Already tracked | Link the issue; add new evidence as a comment |
| `owner` | Needs a product, legal, scope or permission decision | Ask the owner (step 4) |
| `intended` | Matches spec or a recorded decision | Record the source; no issue |
| `out-of-scope` | Real but outside the run, such as an upstream service | File or note it with a reason |

## 4. Owner decisions

Before asking, look for an answer: the spec, the live or legacy site, prior
issues and decisions. Ask once per round, batched, each item with:

- what the auditor saw, in one sentence;
- what you found in existing sources;
- two to four options, the recommended one first, with the consequence of each.

Common owner items: removing or hiding a feature that has no content behind it,
copy with legal weight (privacy, terms, returns), and who may grant or change a
role. Do not fix owner items until answered. Fix everything else in parallel.

## 5. File

- One umbrella issue for the run: scope, partition, totals by severity and class,
  link to the ledger summary (no raw evidence that could hold personal data).
- One issue per blocker.
- One sub-issue per fix batch listing its finding IDs and acceptance criteria.

Reuse existing issues when they match. Read back each write.

## 6. Cut fix batches

Group `fix` findings by the files they will touch (`suspectedSource`, then a
quick code read). Rules:

- No two batches share a file. When two areas need one file, one batch owns it.
- Keep backend permission changes in their own batch so the security review has
  a clean diff.
- Prefer four to eight findings per batch; split very large ones by file.
- Order: blockers and permission gaps first, then majors, then the rest.

## 7. Stop conditions per round

A round is **dry** when it produces no new `fix` finding. Owner-pending and
`known` items do not count against dryness, but they appear in the final report.
