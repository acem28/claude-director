# Director — specification

How the mod implements [the vision](docs/VISION.md). Version 0.3.0. Where this
file and the vision differ, the vision wins and this file is out of date.

"Enforced" below means the mod's hooks refuse the action. Everything else is
instruction to the models, which the hooks cannot guarantee.

## 1. Activation

| Rule | Value |
|---|---|
| Turn on | `/director` (loads the project memory into the Director's context) |
| Turn off | `/director off`. Otherwise it stays on for the session, including when that session is resumed; a new session starts with it off |
| Other commands | `open` · `status` · `memory` · `approve A1 [note]` · `reject A1 [note]` · `resume` |

## 2. Adaptive scale (vision §2, §7)

The Director sizes every request first.

| Scale | When | Team | Approval |
|---|---|---|---|
| Direct | Questions, advice, analysis, short writing | None: the Director answers. It may read, search the web and read connectors | None |
| Solo | One focused piece of work | Up to 4 work orders the Director registers itself (executor, reviewer, security). **Enforced** | One-click plan approval |
| Team | A product or several areas | One Team Lead per area, each in its own git worktree, with its own workers | Plan approval |

Researchers (`director:researcher`: read-only, web access, up to 3 at once,
**enforced**) may start before any plan exists.

## 3. Roles

| Role | Model | Does | Never (enforced) |
|---|---|---|---|
| Director | Opus 5.5, effort max (**enforced** while on) | Sizes, researches, challenges, recommends, plans, coordinates, verifies, answers the owner | Edits files; changes things in the shell; sends or publishes outside the project without approval |
| Researcher | Chosen per start (default Sonnet) | Finds out what is true; records labelled evidence | Edits; changing commands; starting agents |
| Team Lead | Per lead, with a reason | Work orders, model choice per worker, review, rework, escalation | Edits; changing commands; commits; planning skills |
| Worker | Cheapest reliable, with a reason | Executes its work order in order; root-causes failures | Commits; deletes, installs, network, deploys, edits outside its directory (without a permit) |
| Reviewer (`checker`) | Per plan | Independent, domain-appropriate checking | Fixing the work (may add tests only) |
| Security | Sonnet; **Opus enforced** when the plan touches logins, payments, personal data or secrets | Live scanners first, then reviews changed code | Fixing; installing scanners |

## 4. The cycle (vision §17)

1. **Understand**: focused picker questions only for what changes the outcome.
2. **Research**: `mcp__director__capabilities` lists what is really installed. Researchers record evidence.
3. **Challenge**: strongest objection, riskiest assumption, real alternatives. **Enforced**: a plan without an objection and at least one alternative is refused.
4. **Recommend**: `mcp__director__decide` records the options and the reasons. With `needsOwner`, the owner picks.
5. **Plan**: `mcp__director__plan_submit`. **Enforced**, the plan must have:
   - a scale and a checkable definition of done;
   - an estimate: token and minute ranges, external costs each marked confirmed / estimate / unknown, a confidence and a basis;
   - its critical dependencies. An unverified dependency forces the approach to prototype-first.

   The picker also warns about uncommitted changes and about sensitive work with no security review. A re-plan the owner rejects leaves the approved plan in force.
6. **Assemble**: the smallest effective team. Grants are the permission list (**enforced**).
7. **Execute**: worktrees per lead. Agents message each other with `mcp__director__message`; every message shows on the dashboard. A lead may correct a finished worker at most twice (**enforced**), then must use a stronger model or escalate.
8. **Verify**: **enforced** before delivery:
   - a reviewer report whenever files changed;
   - a security report whenever the plan includes one;
   - no open critical or high findings;
   - one check per definition-of-done item: verified (with evidence) / partial / failed / untested. Failed blocks delivery.
9. **Improve**: bounded; stalls (6 min) and loops (4 identical calls) trigger a check-in.
10. **Deliver**: the owner approves. The report goes to `.director/reports/`. Deliverables are labelled draft / verified (needs evidence) / deployed (needs an approved deploy) (**enforced**).
11. **Operate**: not implemented yet ([ROADMAP](docs/ROADMAP.md)). The mod never claims monitoring.

## 5. Truth protocol (vision §4)

- **Evidence ledger**: every claim is labelled verified / inference / assumption / hypothesis / unknown. **Enforced**: "verified" needs a source. Corrections supersede old entries; nothing is erased.
- **Reports**: assumptions may only be low-impact design choices `{text, impact: "low"}`, which are recorded in the ledger. **Enforced**: a high-impact or unlabelled assumption sends the report back as an open question.
- **Decision records**: question, options with trade-offs, the choice, reasons, evidence ids, risks, and the owner's decision.

## 6. Authority and approvals (vision §16)

These are refused until the owner approves:
- deletes, installs and network access in the shell;
- deploy or publish commands (`vercel`, `npm publish`, `terraform apply`…);
- edits outside the working directory;
- MCP connector tools that send, publish, create, delete, pay and so on.

The agent calls `mcp__director__request_approval` and keeps working. The request lands in the owner's Approvals queue, with a phone or desktop alert. The owner decides from the dashboard buttons, `/director approve A1`, or a picker when the Director itself asks. An approval is a **one-time permit** for that exact call (command, path or tool) by that agent (**enforced**). Role rules (a Director edit, a worker commit) can never be permitted.

Commits and pushes: the Director only, after the owner approves delivery (**enforced**).

## 7. Cost and time (vision §11)

- Tokens are metered per agent and in total. Cost is shown as an API-equivalent at list prices dated 2026-10-06. Cache writes are priced at the input rate, so the figure is approximate. On a Claude plan it measures usage, not a bill.
- Estimate vs actual (tokens, time, external costs) is on the Costs tab.
- With a token budget: warning at 80%, pause at 100%. Without one: pause at 90% of the usage allowance.

## 8. Project memory and recovery (vision §13)

- `.director/project.json` (committed with the project) keeps tasks, the evidence ledger, decisions, deliverables and decided approvals. It loads when the Director turns on, dated and flagged as possibly outdated.
- `.director/state.json` (git-ignored) is saved at every milestone. `/director resume` restores it, reports what was lost, and restarts only unfinished work, never repeating payments, deploys or messages.

## 9. Dashboard (vision §14)

- **HUD above the prompt**: project · phase · progress · active agents · ⚑ items needing the owner · ≈cost · time · Open dashboard.
- **Pane tabs** appear as they gain content:
  - Overview: stages, goal, stats, recommendation, risks and alternatives, needs-you, decisions.
  - Strategy: definition of done, dependencies, evidence ledger, decision log.
  - Agents: team cards with actions, plus a collaboration feed.
  - Execution: work orders, blockers, activity.
  - Approvals: Approve / Reject.
  - Costs.
  - Deliverables.
- Terminal, desktop and mobile. On desktop and mobile the progress ring is SVG.
