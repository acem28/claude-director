# Director: an orchestration layer for coding agents

**Turns a plain-language goal into a researched, challenged and verified plan, then runs the smallest team of agents that can deliver it, with the owner approving every consequential action.**

![Tests](https://img.shields.io/badge/tests-73%20passing-brightgreen) ![TypeScript](https://img.shields.io/badge/TypeScript-React%20hooks-3178c6) ![Version](https://img.shields.io/badge/version-0.3.2-blue) ![License](https://img.shields.io/badge/license-All%20rights%20reserved-lightgrey)

Director is a mod (plugin with hooks) for the Claude Code agent platform. It adds a policy engine, an evidence ledger,
a planning protocol and a live dashboard on top of the platform's agents.

| | |
|---|---|
| **Version** | 0.3.2 ([changelog](CHANGELOG.md)) |
| **Runs in** | Claude Code: terminal, desktop app and mobile app |
| **Tested on** | Claude Code 2.1.295 |
| **Docs** | [Vision](docs/VISION.md) · [Specification](SPEC.md) · [Roadmap](docs/ROADMAP.md) |

## The problem

Autonomous coding agents fail in predictable ways: they start building before checking what exists, present guesses as
facts, agree with weak ideas, under-estimate cost, and report "done" without proof. Prompt instructions alone do not
stop this, because the model can talk its way around them.

Director moves those rules **out of the prompt and into code**. A hook-based policy engine checks every tool call, a
plan is rejected unless it carries its strongest objection and an honest estimate, every claim is stored with a label
(verified, inference, assumption, hypothesis, unknown), and delivery is blocked until a reviewer grades each item with
evidence.

## What it does

- **Sizes every request.** Questions and small writing get a direct answer.
  One focused job gets a *solo* plan: one worker plus a reviewer. A product
  gets a *team*: one lead per area, each working in its own copy of the
  project.
- **Researches before it commits.** It checks what is really installed,
  sends read-only researchers out, and records every finding with a label:
  verified (with a source), inference, assumption, hypothesis or unknown.
- **Tells you when an idea is weak.** A plan cannot reach you without the
  strongest argument against it and a real alternative. It must also carry an
  honest estimate of tokens, time and outside costs.
- **Keeps you in charge.** Deleting, installing, network access, deploying,
  spending, and anything sent or published outside the project wait for your
  approval. Each approval lets that one exact action run once.
- **Proves the result.** A reviewer checks every change. A planned security
  review must report, and critical or high findings block delivery. Each
  "done" item is graded with evidence before you approve the delivery.
- **Remembers the project.** Decisions, evidence and deliverables are saved in
  the project folder, so the next session picks up where this one stopped.

## Requirements

- Claude Code with mods (plugins with hooks) enabled. This release was built
  and tested on 2.1.295.
- GitHub access to `acem28/claude-director` from your computer (the
  repository is private).
- A git repository for team plans. Each lead gets its own git worktree;
  without git, leads share the project folder.

## Install

In Claude Code:

```
/plugin install director --marketplace acem28/claude-director
```

Answer `y` to add the marketplace and choose the **user** scope. Then restart
Claude Code.

From a shell, the same takes two steps:

```
claude plugin marketplace add acem28/claude-director
claude plugin install director@claude-director
```

## Update

When a new version is released:

```
claude plugin marketplace update claude-director
claude plugin update director@claude-director
```

Restart Claude Code afterwards. `claude plugin list` shows the installed
version.

### Roll back

To go back to 0.3.0 (commit `1ba0e45`), check that commit out in a local copy
of the repository and install from it. Remove the GitHub marketplace first,
because the local copy registers under the same name:

```
claude plugin uninstall director@claude-director
claude plugin marketplace remove claude-director
claude plugin install director --marketplace <path to the checkout at 1ba0e45>
```

To return to the latest release later, run the same three steps with
`acem28/claude-director` in place of the path.

Restart Claude Code afterwards. (The syntax is taken from `claude plugin
install --help`: `--marketplace` accepts a path.)

## Quick start

1. Open your project in Claude Code and type `/director`.
2. Describe what you want, for example *"I want a website that shows the
   latest weather on Mars."*
3. Answer the Director's few questions, read its challenge and estimate, then
   approve or change the plan.
4. Follow along in the status strip above the prompt, or open the dashboard.
   Approve the actions it asks you about.
5. Review the graded result and approve delivery. The report is saved in
   `.director/reports/`.

## Commands

| Command | What it does |
|---|---|
| `/director` | Turn Director mode on, load the project's memory, open the dashboard |
| `/director off` | Turn Director mode off and work normally (it stays on through a resumed session until you do) |
| `/director open` | Reopen the dashboard |
| `/director status` | Live status: team, progress, cost, approvals, unverified claims |
| `/director memory` | Show what the project remembers from earlier sessions |
| `/director approve A1` | Approve request A1 (add a note after the id if you like) |
| `/director reject A1` | Reject request A1 (add a note after the id if you like) |
| `/director resume` | Resume after a pause, or recover a task after a crash. Over budget it keeps the pause and tells you how to raise it |
| `/director budget 25` | Set the plan's budget to $25 (counted from plan approval) and resume if it was paused for budget |
| `/director:critical-review <decision>` | Honest second opinion on any decision (works with Director off too) |
| `/director:delivery-quality <deliverable>` | Grade a deliverable item by item with evidence |

## How it sizes your request

| You say | The Director |
|---|---|
| "Write an email explaining the delay" | Answers directly. No plan, no team |
| "Fix the footer link" | **Solo**: one worker and a reviewer, after one-click approval |
| "Build an iOS app that helps people fix their sleep" | Researches, challenges and plans a **team**: one lead per area |

## Architecture

![Director architecture](docs/images/architecture.svg)

```mermaid
flowchart LR
    U([Owner]) -->|/director| R[register.tsx<br/>hooks, agents, tools]
    R --> P[Policy engine<br/>policy.ts]
    P --> T[Director tools<br/>plan_submit, assign, evidence, deliver]
    T --> D[Director agent]
    D -->|research| RS[Researchers<br/>read-only]
    D -->|work orders| L[Leads / workers<br/>one git worktree each]
    P -->|allow / ask / block| L
    L --> C[Checker + security review]
    C -->|graded evidence| E[(Evidence ledger)]
    E --> F[(.director/ project memory)]
    F --> UI[Dashboard + status strip]
    UI --> U
```

| Module | Responsibility |
|---|---|
| `hooks/register.tsx` | Entry point: registers the hooks, the six agent roles (director, researcher, lead, worker, checker, security) and 17 tools |
| `hooks/lib/policy.ts` | Pure rules: which role may use which tool, external writes vs reads, sensitive areas, one-shot permits |
| `hooks/lib/tools.ts` | Tool definitions: `plan_submit`, `assign`, `evidence`, `decide`, `request_approval`, `deliver`, `merge`, ... |
| `hooks/lib/ledger.ts` | Evidence / decision / approval ledgers with ids that are never reused |
| `hooks/lib/protocols.ts` | Planning and truth protocols sent to the Director |
| `hooks/lib/state.ts` | Crash-safe state and project memory in `.director/` |
| `hooks/lib/ui.tsx` | Dashboard, status strip and approval cards |
| `skills/` | `critical-review` and `delivery-quality` skills |
| `tests/` | 73 tests across 5 files (policy, Director flow, lean agents, founder flow, vision) |

## Tech stack

TypeScript · React (TSX) for the in-host dashboard · Claude Code mod API (hooks, agents, tools) · git worktrees for
parallel leads · `claude plugin test` runner · GitHub Actions CI.

## Screenshots

The mod renders inside the host application, which cannot be driven headlessly, so this section shows the
architecture diagram above and the real test run below instead of UI captures.

```
$ claude plugin validate .
✔ Validation passed with warnings
$ claude plugin test .
 73 pass
 0 fail
Ran 73 tests across 5 files. [3.41s]
```

## What the mod enforces

These rules live in the mod's code, so the AI cannot talk its way around them.

- **No plan without a challenge.** A plan is refused unless it names the
  strongest objection to itself and a real alternative.
- **No "verified" without a source.** Claims go into an evidence ledger with
  their label. A report that rests on an outcome-changing assumption is sent
  back as a question.
- **No building on unknowns.** An unverified critical dependency (say, "a
  live Mars weather API") forces a prototype-first plan.
- **Honest estimates.** Every plan carries token and time ranges, plus
  outside costs each marked confirmed, estimate or unknown.
- **Your approval for anything consequential.** Deletes, installs, network
  access, deploys and publishing, edits outside the project, and connector
  actions that send, publish, pay or delete all need it. Each approval lets
  that exact action run once.
- **Proof before delivery.** A reviewer must report on any changed files. A
  planned security review must report, and critical or high findings block
  delivery. Every "done" item is graded verified, partial, failed or
  untested. Only the Director commits, and only after you approve.

## Dashboard

- **Status strip above the prompt:** project, phase, progress, active agents,
  items that need you, cost, time, and an *Open dashboard* button.
- **Director settings, by click:** under the dashboard's title, pick the
  Director's model (Haiku, Sonnet, Opus, Fable), its effort (low to max) and
  how it talks to you (ADHD or Normal). Your picks are remembered across
  sessions. The ADHD style, the default, puts the next action first, numbers
  the steps, keeps lists to five items and restates where things stand.
- **Dashboard tabs.** Each tab appears once it has something to show:
  - **Overview:** stages, goal, key figures, the Director's recommendation,
    risks and alternatives, what needs you, recent decisions.
  - **Strategy:** definition of done, dependencies, the evidence ledger, the
    decision log.
  - **Agents:** team cards with actions, and the agents' conversation.
  - **Execution:** work orders, blockers, activity log.
  - **Approvals:** Approve or Reject with one tap.
  - **Costs:** estimate against actual, cost by agent, budget.
  - **Deliverables:** each marked draft, verified or deployed.
- The Claude mobile app has no text fields yet, so type in the main chat
  there.

## Using it safely

- **Try it on a test project first.** Start with a throwaway repository or a
  branch so you can see how it works before it touches real work.
- **Commit before you start.** Leads work from your last commit, and the
  approval screen warns you about uncommitted changes.
- **Read every approval.** The Approvals tab shows what the action is, why
  it's needed, the cost and the risk. When in doubt, reject it and ask the
  Director in chat.
- **Set a budget for big tasks.** Plans can carry a budget in dollars
  (API-equivalent), counted from the moment you approve the plan. The Director
  warns you at 80% and pauses at 100%; `/director budget <usd>` raises it and
  resumes. The meter shows effective tokens (new input, cache writes and
  output; cached re-reads left out) first and the total counted second.
  Without a budget everything pauses at 90% of your usage allowance.
- **Agents stay lean.** Each work order runs as its own agent that sees only
  its role's tools plus the connectors you granted, without your CLAUDE.md and
  with a turn cap. That keeps each step small and cheap.
- **Know what it costs.** While Director mode is on, the Director itself runs
  on Opus 5.5 at max effort unless you pick a cheaper model or a lower effort
  on the dashboard. Use `/director off` for everyday work that doesn't need it.
- **Director mode follows the session.** If you resume a session where it was
  on, it comes back on with its rules enforced. A new session starts with it
  off and reminds you how to turn it on.
- **The rules are guardrails, not a sandbox.** They catch normal commands and
  tool calls, but an agent could hide a delete inside another program. For
  untrusted code, also isolate it at the operating-system level.

## Files it writes in your project

| File | What it is | Commit it? |
|---|---|---|
| `.director/project.json` | Project memory: tasks, evidence, decisions, deliverables, approvals | Yes, so the memory travels with the project. Add it to `.gitignore` to keep it local |
| `.director/reports/<date>-<task>.md` | A report for every delivered task | Yes |
| `.director/state.json` | Saved progress for crash recovery | No (ignored automatically) |
| `.director/mode.json` | Whether Director mode is on, for resumed sessions | No (ignored automatically) |
| `.director/worktrees/` | The leads' working copies | No (ignored automatically) |

## Troubleshooting

| Problem | Fix |
|---|---|
| `/director` is not recognised | Restart Claude Code after installing. `claude plugin list` should show `director` as loaded |
| The install can't reach the repository | Your computer needs GitHub access to the private repo `acem28/claude-director` |
| You updated but still see the old version | `claude plugin marketplace update claude-director`, then `claude plugin update director@claude-director`, then restart |
| "No approved plan" when work should start | The Director must submit a plan and you must approve it first. Ask it to plan |
| An agent is stuck waiting | Check the **Approvals** tab or `/director status`: it may be waiting on you |
| Everything paused | You hit the budget or 90% of your usage allowance. For a budget, `/director budget <usd>`; otherwise `/director resume` |
| Everything paused for budget | `/director budget <usd>` raises it and resumes |
| A session crashed mid-task | Resume the session: if Director mode comes back on, the saved plan is restored automatically and the Director tells you what was lost. Otherwise `/director resume` does it by hand |

## Uninstall

```
claude plugin uninstall director@claude-director
```

Files already written to `.director/` in your projects stay until you delete
them.

## Known limits

- The rules that read shell commands and tool names match patterns; they are
  not a sandbox (see *Using it safely*).
- Cost figures are approximate API list-price equivalents (prices dated
  2026-10-06). On a Claude plan they measure usage, not a bill.
- Agents that were running when a session crashed can't be revived.
  `/director resume` restarts only the unfinished work.
- Director doesn't monitor or operate live products yet; see the
  [roadmap](docs/ROADMAP.md). It will never claim it does.
- The dashboard draws inside Claude Code: cards, text, buttons and simple
  graphics. A full-screen editorial dashboard is planned for a later stage.

## Development

```
claude plugin validate .
claude plugin test .
```

GitHub Actions runs both on every pull request. Releases are tagged with
`claude plugin tag --push`.

## Roadmap

See [docs/ROADMAP.md](docs/ROADMAP.md). Next up: live-product monitoring, a full-screen dashboard, and sandboxed
execution for untrusted code.

## License

Copyright (c) 2026 Fabion Minaj. All rights reserved. See [LICENSE](LICENSE).
