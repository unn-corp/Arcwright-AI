# Finding schema and coverage matrix

Every auditor writes two files per round to `<run-dir>/audit/r<round>/<area>/`:
`findings.json` (machine-readable, used for triage and re-audit) and
`findings.md` (a short human summary: totals, top issues, coverage gaps).

## findings.json

```json
{
  "area": "cart-checkout",
  "round": 1,
  "sourceSha": "7fd073cc",
  "target": "http://127.0.0.1:5173",
  "auditor": { "provider": "codex", "model": "gpt-6.2-sol" },
  "roles": ["guest", "customer"],
  "viewports": [390, 1280],
  "findings": [
    {
      "id": "CART-03",
      "title": "Remove button on a cart line has no effect at 390px",
      "severity": "major",
      "kind": "broken-control",
      "route": "/cart",
      "role": "customer",
      "viewport": 390,
      "story": "Customer edits cart before checkout",
      "steps": ["Sign in as customer", "Add any product", "Open /cart", "Tap Remove"],
      "expected": "Line is removed and totals update",
      "actual": "Nothing happens; no request is sent",
      "evidence": ["evidence/cart-03-before.png"],
      "suspectedSource": "src/cart/cart-line.tsx",
      "knownIssue": null,
      "confidence": "confirmed"
    }
  ],
  "coverage": [
    { "route": "/cart", "item": "Remove line button", "type": "control", "role": "customer", "viewport": 390, "status": "fail", "findingId": "CART-03" },
    { "route": "/checkout", "item": "Pay", "type": "control", "role": "customer", "viewport": 1280, "status": "blocked", "reason": "Payments disabled in local runtime" }
  ]
}
```

### Fields

| Field | Values |
| --- | --- |
| `id` | `<AREA>-<NN>`, stable for the whole run. Re-audits add `R<round>-<AREA>-<NN>` for new items. |
| `severity` | `blocker` (a core journey cannot finish, data loss, or a permission leak), `major` (a journey works only with a workaround, or a control is broken), `minor` (confusing, inconsistent or missing feedback), `polish` |
| `kind` | `broken-control`, `dead-end`, `missing-state` (loading, empty or error), `placeholder-content`, `journey-gap`, `permission`, `persistence`, `navigation`, `a11y`, `responsive`, `copy`, `performance`, `console-error` |
| `confidence` | `confirmed` (reproduced twice), `likely` (seen once), `suspected` (inferred from code or one odd observation) |
| `knownIssue` | Existing tracker ID when the auditor matched one, else `null` |
| `suspectedSource` | Best-guess file path, helps cut fix batches; never required |
| `evidence` | Paths inside the run directory, already redacted |

### Coverage matrix

One row per route, control, modal or story the area owns, for each role and
viewport that applies. `status` is `pass`, `fail` (with `findingId`), `blocked`
(with `reason`, such as missing seed data or a disabled integration) or `n/a`
(with `reason`, such as a role that cannot reach the page by design). The
coordinator treats any owned item missing from the matrix as untested.

## Re-audit additions

A re-audit file adds a `verification` array covering every prior finding ID
in its areas:

```json
{ "id": "CART-03", "status": "fixed", "note": "Removes line and updates totals at 390 and 1280", "evidence": ["evidence/cart-03-after.png"] }
```

`status` is `fixed`, `still-open`, `regressed` or `cannot-verify` (with a reason).
New problems caused by this run's changes set `"introducedByRun": true`.
