# Roadmap: from the vision to the product

Each stage counts as done only when it works in a live session. Before that
point the mod never claims a capability exists (vision §22).

## Stage 1: Foundation (0.3.0, this release)

| Vision | Status |
|---|---|
| §2 Goal-first, adaptive complexity | Built: direct / solo / team, enforced team limits |
| §3 Independent judgement | Built: a plan must carry its own objection and alternatives |
| §4 Truth protocol | Built: evidence ledger with five kinds, sourced "verified", superseding corrections, high-impact assumptions refused |
| §5 Research and planning | Built: researchers before planning, decisions with options, prototype-first on unverified dependencies |
| §6 Capability discovery | Partly built: the live inventory of installed tools, connectors, skills and agent types. Not built: ranking, and searching marketplaces for new skills |
| §7 Collaboration | Built: direct, logged agent-to-agent messages and worktree isolation. Not built: shared contract files with conflict detection |
| §10 Quality | Built: evidence-graded delivery, a reviewer required for changed files, a capped rework loop |
| §11 Cost and time | Built: estimates required, cost metered at list prices, budget warning and pause. Not built: real billing data |
| §12 Accountability | Built: decision records, approvals history, delivery reports |
| §13 Memory | Built: `.director/project.json` loaded on start, crash recovery |
| §14 Dashboard | Built inside Claude Code: HUD and seven progressive tabs |
| §16 Authority | Built: one-time permits for deletes, installs, network, deploys, external writes |

**Gate:** the work so far has been checked by the 54 automated tests (fake engine) and a strict type-check. Still to do: run Director 0.3.0 in a real Claude Code session on two of your own ideas, for example the sleep app and the Mars site. Then fix whatever that live run finds.

## Stage 2: Execution depth

- **Design to code with visual checks.** The reviewer inspects rendered screens on desktop and mobile through the browser skill, when you grant it.
- **Shared contracts.** One `contracts/` file per interface. A change to a contract notifies every agent that depends on it.
- **Smarter capability discovery.** Rank the installed skills for the task. Propose new skills from the marketplace; install one only with your approval and after testing it.
- **Calibrated estimates.** Compare each plan's estimate with what it actually cost and took, and use that history to tighten later ranges.

## Stage 3: Director Desk (the full-screen dashboard from your mockups)

Claude Code's panes draw text, cards, buttons and SVG, but not photo banners, custom fonts, or a sidebar with several projects. The full editorial dashboard in your mockups needs its own page. Two rules for building it:

1. **It is a view, never a second engine.** It reads `.director/project.json` and `state.json`. Approvals made there go back through the same permit system. V5's mistake was a second engine that didn't know what Claude Code was doing.
2. **It is private by default.** Possible hosts are a claude.ai Artifact or a local page, both with authentication. It must not repeat V5's open localhost API, which any website could call to spend your API credit.

## Stage 4: Operate (vision §15)

- **Scheduled health checks** using Claude Code Routines (real scheduled triggers, not a chat session pretending to watch).
- **Incident flow:** detect → diagnose → propose → you approve → fix → verify → roll back if needed.
- **The Operations tab** appears only once something is actually monitored.
