# Changelog

All notable changes to the Director mod. Versions follow
[Semantic Versioning](https://semver.org/); before 1.0, a minor version may
change how the mod behaves.

## [0.3.2] — 2026-10-15

### Added
- **Director settings by click.** The dashboard has buttons for the
  Director's own model (Haiku, Sonnet, Opus, Fable) and effort (low to max),
  remembered across sessions. Default stays Opus at max effort.
- **ADHD reading style** (default, switchable to Normal on the dashboard): the
  Director leads with the next action, numbers steps, keeps lists to five
  items, restates where things stand and gives concrete estimates, without
  dropping any caveat or risk.

## [0.3.1] — 2026-10-15

Cheaper agents, a fairer budget, and recovery without typing anything.

### Added
- **Lean agents.** Every work order runs as its own agent type, registered when
  the order is assigned. It sees only its role's base tools plus the tools of
  the connectors it was granted (web tools only with web access), no CLAUDE.md,
  and a turn cap. These types are hidden from the Director's agent menu. If
  registering fails it falls back to an all-tools twin of the role
  (`director:worker-full` and so on, 0.3.0's behaviour), so granted connectors
  keep working. Every lean agent can always call `SubagentHandback`, and
  researchers keep a read-only shell. The Director's Agent prompt is
  now short notes only: the mod adds the plan context, the work order and the
  grants. `assign` takes an optional `effort`.
- **Budget in dollars.** Plans take `budgetUsd`: warning at 80%, pause at 100%,
  counted from the moment the plan is approved (a re-plan keeps the start).
  `/director budget <usd>` raises it and resumes. `/director resume` while
  still over budget keeps the pause and explains how to raise it. Old
  `budgetTokens` plans keep working, counted on effective tokens.
- **Honest meter.** Effective tokens (new input, cache writes, output; no
  cached re-reads) are shown first, with the total counted as secondary.
- **Automatic recovery.** When Director mode comes back on at session start
  and an approved, undelivered plan is saved, the plan and its history are
  restored and the Director is told what was lost. A delivery waiting for your
  decision is saved and offered again. State is saved after every change to the
  plan, agents, approvals and deliverables.

### Fixed
- Prices checked against the claude-api reference: Haiku cache reads are
  $0.01 per million (was $0.10), and cache writes are priced at 1.25x the
  input rate instead of the plain input rate.

## [0.3.0] — 2026-10-11

Rebuilt around the founder vision ([docs/VISION.md](docs/VISION.md)). The
mod no longer runs every task through a fixed hierarchy: it sizes each request
and uses the smallest team that can do it well.

### Added
- **Adaptive scale.** Direct answers for questions and small writing; *solo*
  plans for one focused job (the Director registers up to 4 work orders
  itself); *team* plans with one lead per area in its own git worktree.
- **Researchers.** Read-only `director:researcher` agents (up to 3 at once)
  can start before any plan exists.
- **Evidence ledger.** Claims are labelled verified, inference, assumption,
  hypothesis or unknown. "Verified" requires a source. Corrections supersede
  old entries instead of erasing them.
- **Decision records** with the options considered, the reasons, the evidence
  and, when needed, the owner's choice.
- **Honest plans.** Every plan states its strongest objection, at least one
  alternative, an estimate (token and time ranges; outside costs marked
  confirmed / estimate / unknown) and its critical dependencies. An unverified
  dependency forces a prototype-first plan.
- **Approvals as one-time permits.** Deletes, installs, network access,
  deploy and publish commands, edits outside the working directory and
  connector actions that send, publish, pay or delete wait in the owner's
  Approvals queue. An approval lets that exact call run once.
- **Agent-to-agent messaging,** shown on the dashboard.
- **Delivery gates.** A reviewer must report whenever files changed; a planned
  security review must report; every definition-of-done item is graded with
  evidence; deliverables are labelled draft, verified or deployed.
- **Cost metering** at API list prices, estimate shown against actual, warning
  at 80% of a token budget.
- **Project memory** in `.director/project.json`, loaded when the Director
  turns on. New command: `/director memory`.
- **Founder dashboard.** A status strip above the prompt, plus Overview,
  Strategy, Agents, Execution, Approvals, Costs and Deliverables tabs that
  appear as they gain content. Approvals can be decided with one tap.
- New commands: `/director approve <id>` and `/director reject <id>`.
- Bundled skills: `/director:critical-review` and `/director:delivery-quality`.
- Continuous integration on GitHub runs validation and the full test suite.

### Changed
- The security worker must run on Opus when a plan touches logins, payments,
  personal data or secrets.
- Report assumptions are allowed only as labelled, low-impact design choices;
  anything that could change the outcome becomes an open question.
- A lead may send a finished worker at most two corrections, then must use a
  stronger model or escalate.

### Fixed
- **Safety:** resuming a session (`--continue`, `--resume`, a restart) used to
  turn Director mode off silently while the conversation still carried the
  Director's instructions, so its rules were no longer enforced. Director mode
  is now recorded per session and re-armed when that session resumes. A
  brand-new session starts with it off and shows a reminder. Found in a live
  test before release.
- Rejecting a revised plan no longer replaces the plan already approved.
- The Director's inbox is submitted from a timer, not from inside a tool hook
  (which Claude Code refuses).
- Question ids no longer repeat after answered questions are cleared.

## [0.2.0] — 2026-10-08

### Added
- The Director must challenge its own plan (strongest objection and an
  alternative) before the owner approves it.
- Delivery grades every definition-of-done item verified, partial, failed or
  untested. A failed item blocks delivery.
- Bundled `critical-review` and `delivery-quality` skills.

## [0.1.1] — 2026-10-08

### Fixed
- Windows paths and PowerShell commands follow the same rules as Bash.
- Agents must file a report before handing back.

## [0.1.0] — 2026-10-08

- First release: Director → Team Leads → Workers hierarchy, plan approval,
  worktrees per lead, strict reports, security gate, usage pause and the
  dashboard.

[0.3.0]: https://github.com/acem28/claude-director/compare/736f0d7...director--v0.3.0
[0.2.0]: https://github.com/acem28/claude-director/commit/ac2a6c3
[0.1.1]: https://github.com/acem28/claude-director/commit/736f0d7
[0.1.0]: https://github.com/acem28/claude-director/commit/c62fdda
