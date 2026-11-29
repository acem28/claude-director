import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type {
  AgentCard,
  Approval,
  Assignment,
  Decision,
  Deliverable,
  DirectorSettings,
  Effort,
  Evidence,
  Grants,
  LogEntry,
  LogTone,
  Meter,
  Mode,
  PeerMessage,
  Phase,
  Plan,
  PlanLead,
  Question,
  Report,
  Role,
  View,
} from '../types'
import { capabilitiesText, statusText, usd } from './lib/format'
import { emptyMemory, memoryContext, nextId, parseMemory, reportText } from './lib/ledger'
import type { ProjectMemory } from './lib/ledger'
import {
  DIRECTOR_EFFORT,
  DIRECTOR_MODEL,
  MODEL_LABEL,
  NO_GRANTS,
  PAUSE_AT_PERCENT,
  PRICES_AS_OF,
  PROACTIVE_AGENTS,
  ROLE_AGENT_TYPES,
  ROLE_MAX_TURNS,
  budgetRatio,
  callKey,
  classifyBash,
  connectorOf,
  costOf,
  effectiveOf,
  isExternalWrite,
  isFleetSkill,
  isInside,
  isModelAlias,
  isSensitive,
  judgeTool,
  leanToolsFor,
  FULL_AGENT_TYPES,
  MODEL_IDS,
  DEFAULT_SETTINGS,
  settingsOf,
  missingFrom,
  normalizePath,
  sameName,
  slugOf,
  spentSince,
} from './lib/policy'
import {
  CHECKER_PROTOCOL,
  DIRECTOR_PROTOCOL,
  DIRECTOR_REMINDER,
  ADHD_STYLE,
  LEAD_PROTOCOL,
  RESEARCHER_PROTOCOL,
  SECURITY_PROTOCOL,
  WORKER_PROTOCOL,
  leadBrief,
  researcherBrief,
  workerBrief,
} from './lib/protocols'
import { LOG_LIMIT, MESSAGE_LIMIT, isLooping, newCard, withCall, withTrail } from './lib/state'
import type { Snapshot } from './lib/state'
import {
  TOOL_SPECS,
  approvalKindOfInput,
  assumptionsOf,
  bool,
  challengeOf,
  checksOf,
  deliverableKindOf,
  dependenciesOf,
  estimateOf,
  findingsOf,
  grantsOf,
  knowledgeOf,
  model,
  oneOf,
  optionsOf,
  peerKindOf,
  str,
  strings,
} from './lib/tools'
import { drawHud, drawPane } from './lib/ui'
import type { Actions } from './lib/ui'

// --- state (atoms live in this file so the engine's scan can read them)

export const mode = atom({ plugin: 'director', key: 'mode' } as const, {
  isOn: false,
  phase: 'idle',
  pausedReason: null,
  isProtocolSent: false,
  taskStartedAt: null,
} as Mode)
export const plan = atom({ plugin: 'director', key: 'plan' } as const, null as Plan | null)
export const agents = atom({ plugin: 'director', key: 'agents' } as const, {} as Record<string, AgentCard>)
export const questions = atom({ plugin: 'director', key: 'questions' } as const, [] as Question[])
export const log = atom({ plugin: 'director', key: 'log' } as const, [] as LogEntry[])
export const meter = atom({ plugin: 'director', key: 'meter' } as const, {
  tokens: 0,
  costUsd: 0,
  rateLimitPct: null,
  directorTokens: 0,
  directorContext: 0,
  effectiveTokens: 0,
  baseline: null,
} as Meter)
export const view = atom({ plugin: 'director', key: 'view' } as const, { tab: 'overview', expanded: [] } as View)
export const assignments = atom({ plugin: 'director', key: 'assignments' } as const, [] as Assignment[])
export const inbox = atom({ plugin: 'director', key: 'inbox' } as const, [] as string[])
export const evidence = atom({ plugin: 'director', key: 'evidence' } as const, [] as Evidence[])
export const decisions = atom({ plugin: 'director', key: 'decisions' } as const, [] as Decision[])
export const approvals = atom({ plugin: 'director', key: 'approvals' } as const, [] as Approval[])
export const messages = atom({ plugin: 'director', key: 'messages' } as const, [] as PeerMessage[])
export const deliverables = atom({ plugin: 'director', key: 'deliverables' } as const, [] as Deliverable[])
export const agentTypes = atom({ plugin: 'director', key: 'agentTypes' } as const, [] as string[])
// The last mcp__director__deliver input, kept until the owner decides.
export const pendingDelivery = atom({ plugin: 'director', key: 'pendingDelivery' } as const, null as Record<string, unknown> | null)
export const settings = atom({ plugin: 'director', key: 'settings' } as const, DEFAULT_SETTINGS as DirectorSettings)

// The owner's dashboard picks: kept in the plugin's store, so they survive sessions.
async function loadSettings($: EngineInterface): Promise<void> {
  try {
    const stored = settingsOf(await $.store.get('settings'))
    await update($, settings, () => stored)
  } catch {
    // Nothing stored yet, or unreadable: the defaults stand.
  }
}

async function styleContext($: EngineInterface): Promise<string[]> {
  return (await read($, settings)).style === 'adhd' ? [ADHD_STYLE] : []
}

async function changeSettings($: EngineInterface, patch: Partial<DirectorSettings>): Promise<void> {
  const next = settingsOf({ ...(await read($, settings)), ...patch })
  await update($, settings, () => next)
  try {
    await $.store.set('settings', next)
  } catch (error) {
    $.ui.log(`director: could not save settings (${String(error)})`, { to: 'debug' })
  }
  await addLog($, '⚙', `Director set to ${MODEL_LABEL[next.model]}, ${next.effort} effort, ${next.style === 'adhd' ? 'ADHD' : 'normal'} style`)
  $.ui.invalidate('ui.render')
}

const PANE = 'director'
const PANE_TITLE = '✻ Director'
const STALL_MS = 6 * 60 * 1000
const LONG_CALL_MS = 20 * 60 * 1000
const MAX_RESEARCHERS = 3
const MAX_SOLO_ORDERS = 4
const MAX_CORRECTIONS = 2
const BUDGET_WARN = 0.8
const PRICE_LINE = `haiku 5.5 $0.10/$0.50 · sonnet 5.5 $2/$10 · opus 5.5 $4/$20 · fable 5.1 $10/$50 per million input/output tokens (API list prices, ${PRICES_AS_OF})`

type Input = Record<string, unknown>

// --- state helpers (the engine handle stays in this file)

async function addLog($: EngineInterface, icon: string, text: string, tone: LogTone = 'info'): Promise<void> {
  const at = await $.clock.now()
  await update($, log, list => [...list, { at, icon, text, tone }].slice(-LOG_LIMIT))
}

async function patchCard(
  $: EngineInterface,
  id: string,
  change: (card: AgentCard) => AgentCard,
): Promise<AgentCard | undefined> {
  let changed: AgentCard | undefined
  await update($, agents, all => {
    const card = all[id]
    if (card === undefined) return all
    changed = change(card)

    return { ...all, [id]: changed }
  })

  return changed
}

async function roleOf($: EngineInterface, agentId: string | undefined): Promise<Role> {
  if (agentId === undefined) return 'director'
  const all = await read($, agents)

  return all[agentId]?.role ?? 'other'
}

// Research on a new idea starts a new task: its own clock and cost meter.
async function beginResearch($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  await update($, mode, (value): Mode => ({ ...value, phase: 'research', taskStartedAt: now }))
  await update($, meter, value => ({ ...value, tokens: 0, costUsd: 0 }))
}

async function setPhase($: EngineInterface, phase: Phase): Promise<void> {
  const now = await $.clock.now()
  await update($, mode, (value): Mode => ({ ...value, phase, taskStartedAt: value.taskStartedAt ?? now }))
}

async function snapshot($: EngineInterface): Promise<Snapshot> {
  return {
    mode: await read($, mode),
    plan: await read($, plan),
    agents: await read($, agents),
    questions: await read($, questions),
    log: await read($, log),
    meter: await read($, meter),
    assignments: await read($, assignments),
    evidence: await read($, evidence),
    decisions: await read($, decisions),
    approvals: await read($, approvals),
    messages: await read($, messages),
    deliverables: await read($, deliverables),
    pendingDelivery: await read($, pendingDelivery),
  }
}

function inputOf(e: unknown): Input {
  return e as Input
}

function reply(text: string) {
  return { result: text }
}

async function notify($: EngineInterface, text: string): Promise<void> {
  $.ui.toast(text)
  try {
    await $.tool.call({ tool: 'PushNotification', message: text.slice(0, 190), status: 'proactive' })
  } catch {
    // No push channel here: the toast is the alert.
  }
}

async function projectRoot($: EngineInterface): Promise<string> {
  return $.session.root()
}

async function git($: EngineInterface, args: readonly string[], cwd: string) {
  return $.process.run(['git', ...args], { cwd, timeoutMs: 60_000 })
}

async function isGitRepo($: EngineInterface, root: string): Promise<boolean> {
  try {
    return (await git($, ['rev-parse', '--is-inside-work-tree'], root)).exitCode === 0
  } catch {
    return false
  }
}

const IGNORED = ['state.json', 'mode.json', 'worktrees/']

async function ensureDirectorDir($: EngineInterface, root: string): Promise<void> {
  const ignore = `${root}/.director/.gitignore`
  const current = (await $.fs.exists(ignore)) ? await $.fs.read(ignore) : ''
  const lines = current.split('\n').map(line => line.trim())
  const missing = IGNORED.filter(entry => !lines.includes(entry))
  if (missing.length > 0) await $.fs.write(ignore, `${current.trimEnd()}${current.trim() === '' ? '' : '\n'}${missing.join('\n')}\n`)
}

// Director mode belongs to a session. It is recorded with the session's id so
// a resumed session (--continue, --resume, a restart) comes back with its
// rules enforced: its transcript still carries the Director's instructions.
async function saveModeFlag($: EngineInterface, isOn: boolean): Promise<void> {
  try {
    const root = await projectRoot($)
    await ensureDirectorDir($, root)
    await $.fs.write(`${root}/.director/mode.json`, JSON.stringify({ isOn, sessionId: await $.session.id(), at: await $.clock.now() }))
  } catch (error) {
    $.ui.log(`director: could not record Director mode (${String(error)})`, { to: 'debug' })
  }
}

// At session start: re-arm Director mode for a resumed session that had it
// on; for a new session, only remind the owner. Returns whether it re-armed.
async function restoreMode($: EngineInterface): Promise<boolean> {
  try {
    const path = `${await projectRoot($)}/.director/mode.json`
    if (!(await $.fs.exists(path))) return false
    const saved = JSON.parse(await $.fs.read(path)) as { isOn?: boolean; sessionId?: string }
    if (saved.isOn !== true) return false
    if (saved.sessionId !== (await $.session.id())) {
      $.ui.toast('✻ Director mode was on in your last session here. Type /director to turn it on.', { timeoutMs: 8_000 })

      return false
    }
    await update($, mode, (value): Mode => ({ ...value, isOn: true, isProtocolSent: false }))
    $.ui.toast('✻ Director mode is still on for this session. /director off to stop.', { timeoutMs: 8_000 })

    return true
  } catch {
    return false
  }
}

async function saveState($: EngineInterface): Promise<void> {
  try {
    const root = await projectRoot($)
    await ensureDirectorDir($, root)
    const snap = await snapshot($)
    const savedAt = await $.clock.now()
    const { log: _log, ...rest } = snap
    await $.fs.write(`${root}/.director/state.json`, JSON.stringify({ savedAt, ...rest }, null, 2))
  } catch (error) {
    $.ui.log(`director: could not save progress (${String(error)})`, { to: 'debug' })
  }
}

// --- project memory: what the project remembers across sessions

async function readMemory($: EngineInterface): Promise<ProjectMemory> {
  try {
    const path = `${await projectRoot($)}/.director/project.json`
    if (!(await $.fs.exists(path))) return emptyMemory()

    return parseMemory(await $.fs.read(path))
  } catch {
    return emptyMemory()
  }
}

async function saveMemory($: EngineInterface, deliveredSummary: string | null = null): Promise<void> {
  try {
    const root = await projectRoot($)
    await ensureDirectorDir($, root)
    const memory = await readMemory($)
    const current = await read($, plan)
    const now = await $.clock.now()
    const tasks = [...memory.tasks]
    if (current !== null && current.approvedAt !== null) {
      const index = tasks.findIndex(task => task.planId === current.id)
      const old = tasks[index]
      const record = {
        planId: current.id,
        title: current.title,
        goal: current.goal,
        scale: current.scale,
        approvedAt: current.approvedAt,
        deliveredAt: current.finalApprovedAt,
        summary: deliveredSummary ?? old?.summary ?? current.summary,
      }
      if (index === -1) tasks.push(record)
      else tasks[index] = record
    }
    const next: ProjectMemory = {
      version: 1,
      updatedAt: now,
      tasks: tasks.slice(-50),
      evidence: (await read($, evidence)).slice(-500),
      decisions: (await read($, decisions)).slice(-200),
      deliverables: (await read($, deliverables)).slice(-200),
      approvals: (await read($, approvals)).filter(one => one.status !== 'pending').slice(-200),
    }
    await $.fs.write(`${root}/.director/project.json`, JSON.stringify(next, null, 2))
  } catch (error) {
    $.ui.log(`director: could not save project memory (${String(error)})`, { to: 'debug' })
  }
}

// Fills the ledgers from the project's memory when this session has none.
async function loadMemory($: EngineInterface): Promise<string> {
  const memory = await readMemory($)
  if ((await read($, evidence)).length === 0) await update($, evidence, () => memory.evidence)
  if ((await read($, decisions)).length === 0) await update($, decisions, () => memory.decisions)
  if ((await read($, deliverables)).length === 0) await update($, deliverables, () => memory.deliverables)
  if ((await read($, approvals)).length === 0) await update($, approvals, () => memory.approvals)

  return memoryContext(memory)
}

// --- the Director's inbox: reports and questions, batched while it works

let isDirectorBusy = false

// Approval pickers the mod opens itself: they already sent their own alert.
let ownAsks = 0

// Plans whose 80% budget warning was already shown.
const budgetWarned = new Set<string>()

async function flushInbox($: EngineInterface): Promise<void> {
  if (isDirectorBusy) return
  let items: string[] = []
  await update($, inbox, list => {
    items = list

    return []
  })
  if (items.length === 0) return
  isDirectorBusy = true
  try {
    await $.prompt.submit({ text: `[Director inbox]\n\n${items.join('\n\n---\n\n')}` })
  } catch {
    // Not deliverable now: keep the items for the next idle moment.
    isDirectorBusy = false
    await update($, inbox, list => [...items, ...list])
  }
}

// Queues an item for the Director. The prompt is submitted from a timer, never
// from the hook that queued it: a hook may not wait on the turn it is holding.
async function toInbox($: EngineInterface, text: string): Promise<void> {
  await update($, inbox, list => [...list, text])
  $.clock.after(0, () => void flushInbox($))
}

async function tell($: EngineInterface, agentId: string, text: string): Promise<boolean> {
  try {
    const sent = await $.session.send({ to: { agentId }, text })

    return 'isDelivered' in sent && sent.isDelivered === true
  } catch {
    return false
  }
}

// --- pausing

async function pauseAll($: EngineInterface, reason: string): Promise<void> {
  const current = await read($, mode)
  if (current.pausedReason !== null) return
  await update($, mode, (value): Mode => ({ ...value, pausedReason: reason }))
  const all = await read($, agents)
  for (const card of Object.values(all)) {
    if (card.status !== 'running' && card.status !== 'stalled') continue
    await patchCard($, card.id, one => ({ ...one, status: 'paused' }))
    void tell($, card.id, `[Director] PAUSE: ${reason}. Stop now: file mcp__director__report with your current progress, then end your turn.`)
  }
  await addLog($, '⏸', `Paused: ${reason}`, 'warn')
  await notify($, `Director paused: ${reason}`)
  await toInbox($, `PAUSED: ${reason}. All agents were told to stop and report. Tell the owner; resume with /director resume.`)
  await saveState($)
}

// --- approvals: the owner's queue, and the one-time permits it grants

async function resolveApproval($: EngineInterface, id: string, isApproved: boolean, note: string): Promise<string> {
  const list = await read($, approvals)
  const found = list.find(one => one.id === id.toUpperCase())
  if (found === undefined) return `No approval ${id}.`
  if (found.status !== 'pending') return `${found.id} was already ${found.status}.`
  const now = await $.clock.now()
  const status = isApproved ? 'approved' : 'rejected'
  await update($, approvals, all => all.map(one => (one.id === found.id ? { ...one, status, decidedAt: now, note: note.slice(0, 300) } : one)))
  await addLog($, isApproved ? '✓' : '✗', `Owner ${status} ${found.id}: ${found.what.slice(0, 90)}`, isApproved ? 'good' : 'warn')
  void saveState($)
  const permit = found.exact === '' ? (found.tool === '' ? 'the action' : found.tool) : `${found.tool} \`${found.exact}\``
  const text = isApproved
    ? `[Owner] ${found.id} APPROVED${note === '' ? '' : ` (${note})`}: you may now run ${permit} once.`
    : `[Owner] ${found.id} REJECTED${note === '' ? '' : `: ${note}`}. Do not do it; find another way or report it.`
  const isDelivered = found.fromId === null ? false : await tell($, found.fromId, text)
  if (!isDelivered) await toInbox($, `${text} (Requested by ${found.fromName}${found.fromId === null ? '' : ', who could not be reached: pass it on or re-assign'}.)`)
  void saveMemory($)

  return `${found.id} ${status}.`
}

// A permit the owner approved for exactly this call by this agent, unused.
async function usePermit($: EngineInterface, agentId: string | null, tool: string, input: Input): Promise<Approval | null> {
  const key = callKey(tool, input)
  const list = await read($, approvals)
  const found = list.find(
    one =>
      one.status === 'approved' &&
      !one.isUsed &&
      one.fromId === agentId &&
      one.tool === tool &&
      (one.exact === '' ? key === tool : key === `${tool}:${one.exact.trim()}`),
  )
  if (found === undefined) return null
  await update($, approvals, all => all.map(one => (one.id === found.id ? { ...one, isUsed: true } : one)))
  await addLog($, '🔑', `${found.fromName} used permit ${found.id}`, 'good')
  void saveState($)

  return found
}

// Whether the owner's approval can unlock a call the rules refused: deletes,
// installs and network access in the shell, edits outside the working
// directory, and external writes. Role rules (a Director edit, a commit) never.
function isPermitable(role: Role, tool: string, input: Input, cwd: string, grants: Grants): boolean {
  if (tool === 'Bash' || tool === 'PowerShell') {
    if (role === 'director' || role === 'lead' || role === 'researcher') return false
    const kind = classifyBash(str(input['command']))

    return !kind.isGitWrite && (kind.isDestructive || kind.isInstall || kind.isNetwork)
  }
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit' || tool === 'NotebookEdit') {
    if (role !== 'worker' && role !== 'checker') return false
    const path = str(input['file_path']) || str(input['notebook_path'])

    return path !== '' && !isInside(normalizePath(path, cwd), cwd)
  }
  const connector = connectorOf(tool)
  if (connector === null || !isExternalWrite(tool)) return false

  return role === 'director' || grants.connectors.some(granted => sameName(granted, connector))
}

// --- worktrees

async function ensureWorktree(
  $: EngineInterface,
  current: Plan,
  lead: PlanLead,
): Promise<{ cwd: string; branch: string } | null> {
  const root = await projectRoot($)
  if (!(await isGitRepo($, root))) return null
  const slug = slugOf(lead.name)
  const cwd = `${root}/.director/worktrees/${current.id}-${slug}`
  const branch = `director/${current.id}/${slug}`
  if (await $.fs.exists(cwd)) return { cwd, branch }
  await ensureDirectorDir($, root)
  const added = await git($, ['worktree', 'add', '-b', branch, cwd, 'HEAD'], root)
  if (added.exitCode !== 0) {
    await addLog($, '⚠', `Could not create a worktree for ${lead.name}: ${added.stderr.trim().slice(0, 200)}`, 'warn')

    return null
  }

  return { cwd, branch }
}

function actionOf(tool: string, input: Input): string {
  const pick = (key: string) => str(input[key])
  const base = (path: string) => path.split('/').at(-1) ?? path
  if (tool === 'Bash') return `Bash: ${pick('command').slice(0, 70)}`
  if (tool === 'Edit' || tool === 'Write' || tool === 'Read' || tool === 'MultiEdit') return `${tool} ${base(pick('file_path'))}`
  if (tool === 'Grep' || tool === 'Glob') return `${tool} ${pick('pattern').slice(0, 50)}`
  if (tool === 'WebSearch') return `Search: ${pick('query').slice(0, 60)}`
  if (tool === 'WebFetch') return `Fetch ${pick('url').slice(0, 60)}`
  if (tool === 'Skill') return `Skill ${pick('skill')}`
  if (tool === 'Agent') return `Agent ${pick('description')}`
  if (tool.startsWith('mcp__director__')) return tool.replace('mcp__director__', 'director:')

  return tool
}

function signatureOf(tool: string, input: Input): string {
  const { tool: _tool, tool_use_id: _id, consent: _consent, agentId: _agent, ...rest } = input

  return `${tool}:${JSON.stringify(rest).slice(0, 300)}`
}

async function checkIn($: EngineInterface, card: AgentCard, why: string): Promise<void> {
  await patchCard($, card.id, one => ({ ...one, hasCheckIn: true, status: one.status === 'running' ? 'stalled' : one.status }))
  const from = card.leadName === null ? 'the Director' : `your lead (${card.leadName})`
  void tell(
    $,
    card.id,
    `[Check-in from ${from}] ${why} Stop repeating. Find the root cause before trying again; if the task cannot be finished, mark it blocked with mcp__director__task, move on to the next task, and put the problem in your report.`,
  )
  await addLog($, '⚠', `${card.name}: ${why}`, 'warn')
  $.ui.toast(`⚠ ${card.name}: ${why}`)
}

// The tool names the engine has, refreshed on every assign; lean agents get a
// slice of them.
let availableTools: string[] = []

async function refreshTools($: EngineInterface): Promise<void> {
  try {
    availableTools = (await $.tool.list()).map(tool => tool.name)
  } catch {
    // Keep the last list; leanToolsFor then offers only what it knows.
  }
}

const PROTOCOLS = { worker: WORKER_PROTOCOL, checker: CHECKER_PROTOCOL, security: SECURITY_PROTOCOL, researcher: RESEARCHER_PROTOCOL, lead: LEAD_PROTOCOL }

async function registerAgentTypes($: EngineInterface): Promise<void> {
  await refreshTools($)
  const types = [
    { name: 'lead', description: 'Director mode only: a Team Lead the Director starts for one approved plan area.', prompt: LEAD_PROTOCOL },
    { name: 'worker', description: 'Director mode only: a worker started with a registered work order.', prompt: WORKER_PROTOCOL },
    { name: 'checker', description: 'Director mode only: the reviewer that independently checks the work.', prompt: CHECKER_PROTOCOL },
    { name: 'security', description: 'Director mode only: the security worker, when the plan needs it.', prompt: SECURITY_PROTOCOL },
    { name: 'researcher', description: 'Director mode only: a read-only researcher that records labelled evidence.', prompt: RESEARCHER_PROTOCOL },
  ]
  for (const spec of types) {
    try {
      const role = spec.name as keyof typeof ROLE_MAX_TURNS
      await $.agent.register({ ...spec, tools: leanToolsFor(role, NO_GRANTS, availableTools), omitClaudeMd: true, maxTurns: ROLE_MAX_TURNS[role] })
    } catch (error) {
      $.ui.log(`director: could not register agent type ${spec.name} (${String(error)})`)
    }
    // The all-tools twin a work order falls back to when its lean type fails.
    try {
      await $.agent.register({ ...spec, name: `${spec.name}-full`, description: `${spec.description} (fallback, internal)` })
    } catch (error) {
      $.ui.log(`director: could not register agent type ${spec.name}-full (${String(error)})`)
    }
  }
}

async function checkUnfinished($: EngineInterface): Promise<void> {
  try {
    const root = await projectRoot($)
    const path = `${root}/.director/state.json`
    if (!(await $.fs.exists(path))) return
    const saved = JSON.parse(await $.fs.read(path)) as { plan?: Plan | null }
    if (saved.plan && saved.plan.approvedAt !== null && saved.plan.finalApprovedAt === null) {
      $.ui.toast(`✻ Unfinished Director task: "${saved.plan.title}". Type /director resume to continue it.`, { timeoutMs: 10_000 })
    }
  } catch {
    // Nothing saved, or unreadable: nothing to offer.
  }
}

// Plans saved by an older version lack the newer fields.
function upgradePlan(saved: Plan): Plan {
  const raw = saved as Partial<Plan> & Plan

  return {
    ...raw,
    version: raw.version ?? 1,
    scale: raw.scale ?? 'team',
    challenge: raw.challenge ?? { objection: '', alternatives: [], approach: 'full' },
    dependencies: raw.dependencies ?? [],
    estimate: raw.estimate ?? null,
    grants: raw.grants ?? NO_GRANTS,
    budgetUsd: raw.budgetUsd ?? null,
  }
}

async function resume($: EngineInterface) {
  const current = await read($, mode)
  if (current.pausedReason !== null) {
    const currentPlan = await read($, plan)
    const ratio = budgetRatio(currentPlan, await read($, meter))
    if (current.pausedReason.includes('budget') && ratio !== null && ratio >= 1 && currentPlan !== null) {
      const since = spentSince(await read($, meter))
      const spentText = currentPlan.budgetUsd ? `${usd(since.costUsd)} spent of a ${usd(currentPlan.budgetUsd)} budget` : `${since.effectiveTokens} effective tokens spent of a ${currentPlan.budgetTokens ?? 0} budget`
      const suggest = Math.ceil((currentPlan.budgetUsd ?? Math.max(1, since.costUsd)) * 1.5)

      return { text: `Still over budget: ${spentText} since approval. Raise it with /director budget <usd> (for example /director budget ${suggest}); that also resumes the work.` }
    }
    await update($, mode, (value): Mode => ({ ...value, pausedReason: null }))
    const all = await read($, agents)
    for (const card of Object.values(all)) {
      if (card.status === 'paused') await patchCard($, card.id, one => ({ ...one, status: 'done' }))
    }
    await addLog($, '▶', 'Resumed after pause', 'good')

    return {
      text: '▶ Director resumed.',
      context: ['The pause is lifted. Check mcp__director__status, then continue each paused area: SendMessage to its lead (or start it again with the same name) with what remains.'],
    }
  }

  return recover($)
}

// Restores the saved plan and its history after a restart.
async function recover($: EngineInterface) {
  const root = await projectRoot($)
  const path = `${root}/.director/state.json`
  if (!(await $.fs.exists(path))) return { text: 'Nothing to resume: no saved Director task in this project.' }
  const saved = JSON.parse(await $.fs.read(path)) as Partial<Snapshot> & { plan?: Plan | null }
  if (saved.plan === null || saved.plan === undefined) return { text: 'Nothing to resume: the saved state has no plan.' }
  const restoredPlan = upgradePlan(saved.plan)
  const restored: Record<string, AgentCard> = {}
  for (const card of Object.values(saved.agents ?? {})) {
    const wasActive = card.status === 'running' || card.status === 'stalled' || card.status === 'paused'
    const upgraded = { ...card, costUsd: card.costUsd ?? 0, edits: card.edits ?? 0, corrections: card.corrections ?? 0 }
    restored[card.id] = wasActive ? { ...upgraded, status: 'failed', lastAction: 'interrupted by a restart' } : upgraded
  }
  const now = await $.clock.now()
  await update($, plan, () => restoredPlan)
  await update($, agents, () => restored)
  await update($, questions, () => saved.questions ?? [])
  await update($, assignments, () => [])
  await update($, evidence, () => saved.evidence ?? [])
  await update($, decisions, () => saved.decisions ?? [])
  await update($, approvals, () => saved.approvals ?? [])
  await update($, messages, () => saved.messages ?? [])
  await update($, deliverables, () => saved.deliverables ?? [])
  if (saved.meter) await update($, meter, value => ({ ...value, ...saved.meter, rateLimitPct: value.rateLimitPct }))
  const pending = saved.pendingDelivery ?? null
  await update($, pendingDelivery, () => pending)
  await update($, mode, (value): Mode => ({ ...value, isOn: true, phase: 'executing', pausedReason: null, isProtocolSent: true, taskStartedAt: value.taskStartedAt ?? now }))
  await $.ui.open({ id: PANE, title: PANE_TITLE })
  await addLog($, '↻', `Recovered "${restoredPlan.title}" after a restart`, 'warn')
  const areas = restoredPlan.scale === 'solo' ? [{ name: 'Director', area: 'solo work orders' }] : restoredPlan.leads
  const lines = areas.map(lead => {
    const cards = Object.values(restored).filter(
      card => card.leadName === lead.name || (card.role === 'lead' && card.name === lead.name) || (lead.name === 'Director' && card.parentId === null),
    )
    const done = cards.flatMap(card => card.tasks.filter(task => task.status === 'done').map(task => `${card.name}: ${task.text}`))
    const open = cards.flatMap(card => card.tasks.filter(task => task.status !== 'done').map(task => `${card.name}: ${task.text}`))
    const lost = cards.filter(card => card.lastAction === 'interrupted by a restart').map(card => card.name)

    return `${lead.name} (${lead.area}): done [${done.join('; ') || 'nothing recorded'}] · unfinished [${open.join('; ') || 'none recorded'}] · interrupted agents [${lost.join(', ') || 'none'}]`
  })

  return {
    text: `↻ Recovered "${restoredPlan.title}". Interrupted agents cannot be revived; unfinished work restarts from the saved progress.`,
    context: [
      DIRECTOR_PROTOCOL,
      [
        `RECOVERY after a restart. The approved plan "${restoredPlan.title}" is restored (see mcp__director__status).`,
        ...lines,
        ...(pending === null ? [] : [`A delivery was pending: the owner had not decided on it. Call mcp__director__deliver again (its input was: ${JSON.stringify(pending)}).`]),
        'First tell the owner exactly what was lost. Then restart only unfinished work: start each unfinished area again with the same name (its brief lists what is already done). Do not redo finished tasks, and never repeat a payment, deploy or message that was already sent.',
      ].join('\n'),
    ],
  }
}

// --- the hooks

let tick = 0

// Recovery context for the Director's next prompt, set when a session start
// restores an unfinished plan on its own.
let recoveryContext: string[] | null = null

async function autoRecover($: EngineInterface): Promise<void> {
  try {
    if ((await read($, plan)) !== null) return
    const path = `${await projectRoot($)}/.director/state.json`
    if (!(await $.fs.exists(path))) return
    const saved = JSON.parse(await $.fs.read(path)) as { plan?: Plan | null }
    if (!saved.plan || saved.plan.approvedAt === null || saved.plan.finalApprovedAt !== null) return
    const restored = await recover($)
    recoveryContext = restored.context ?? null
    $.ui.toast(`↻ Director restored "${saved.plan.title}" after the restart.`, { timeoutMs: 10_000 })
  } catch (error) {
    $.ui.log(`director: automatic recovery failed (${String(error)})`, { to: 'debug' })
  }
}

async function heartbeat($: EngineInterface): Promise<void> {
  tick += 1
  const current = await read($, mode)
  if (!current.isOn) return
  if (!isDirectorBusy && (await read($, inbox)).length > 0) await flushInbox($)
  if (current.phase !== 'idle' && current.phase !== 'delivered') $.ui.invalidate('ui.render')
  if (tick % 6 !== 0 || current.pausedReason !== null) return
  const now = await $.clock.now()
  for (const card of Object.values(await read($, agents))) {
    if (card.role === 'lead' || card.status !== 'running' || card.hasCheckIn) continue
    if (card.callStartedAt !== null && now - card.callStartedAt < LONG_CALL_MS) continue
    if (now - card.lastActivityAt > STALL_MS) await checkIn($, card, `No progress for ${Math.round((now - card.lastActivityAt) / 60000)} minutes.`)
  }
}

function actionsFor($: EngineInterface): Actions {
  return {
    openPane: () => void $.ui.open({ id: PANE, title: PANE_TITLE }),
    setTab: tab => void update($, view, (value): View => ({ ...value, tab })),
    toggle: id =>
      void update($, view, (value): View => ({
        ...value,
        expanded: value.expanded.includes(id) ? value.expanded.filter(one => one !== id) : [...value.expanded, id],
      })),
    ask: text => {
      if (text.trim() !== '') void $.prompt.submit({ text: text.trim() })
    },
    approve: id => void resolveApproval($, id, true, ''),
    reject: id => void resolveApproval($, id, false, 'rejected from the dashboard'),
    setModel: model => void changeSettings($, { model }),
    setEffort: (effort: Effort) => void changeSettings($, { effort }),
    setStyle: style => void changeSettings($, { style }),
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'director',
      description: 'Director mode: on · off · open · status · memory · approve <id> · reject <id> · resume · budget <usd>',
      argumentHint: '[on|off|open|status|memory|approve A1|reject A1|resume|budget 25]',
    })
    for (const spec of TOOL_SPECS) await $.tool.register(spec)
    await registerAgentTypes($)
    await loadSettings($)
    $.clock.every(5000, () => void heartbeat($))
    const isOn = (await read($, mode)).isOn || (await restoreMode($))
    if (isOn) {
      void $.ui.open({ id: PANE, title: PANE_TITLE })
      await autoRecover($)
    } else void checkUnfinished($)

    return started
  })

  on('command.run', { command: 'director' }, async ($, e) => {
    const [first = '', second = '', ...more] = e.args.trim().split(/\s+/)
    const arg = first.toLowerCase()
    if (arg === 'off') {
      await update($, mode, (value): Mode => ({ ...value, isOn: false }))
      await saveModeFlag($, false)
      await $.ui.close({ id: PANE })
      await addLog($, '✻', 'Director mode off')

      return { text: '✻ Director mode off.', context: ['Director mode is now OFF. The Director protocol no longer applies; work normally.'] }
    }
    if (arg === 'open') {
      await $.ui.open({ id: PANE, title: PANE_TITLE })

      return { text: 'Dashboard opened.' }
    }
    if (arg === 'status') return { text: statusText(await snapshot($), await $.clock.now()) }
    if (arg === 'memory') {
      const text = memoryContext(await readMemory($))

      return { text: text === '' ? 'No project memory yet: it fills as the Director records evidence, decisions and deliverables.' : text }
    }
    if (arg === 'approve' || arg === 'reject') {
      if (second === '') return { text: `Usage: /director ${arg} <approval id, e.g. A1> [note]` }

      return { text: await resolveApproval($, second, arg === 'approve', more.join(' ')) }
    }
    if (arg === 'resume') return resume($)
    if (arg === 'budget') {
      const amount = Number(second.replace(/^\$/, ''))
      const currentPlan = await read($, plan)
      if (!Number.isFinite(amount) || amount <= 0) return { text: 'Usage: /director budget <usd>, for example /director budget 25' }
      if (currentPlan === null) return { text: 'There is no plan to set a budget on yet.' }
      const budgetUsd = Math.round(amount * 100) / 100
      await update($, plan, value => (value === null ? value : { ...value, budgetUsd }))
      budgetWarned.delete(currentPlan.id)
      await addLog($, '$', `Budget set to ${usd(budgetUsd)} since approval`, 'good')
      void saveState($)
      const paused = (await read($, mode)).pausedReason
      if (paused !== null && paused.includes('budget')) {
        const resumed = await resume($)

        return { text: `Budget set to ${usd(budgetUsd)}. ${resumed.text}`, ...('context' in resumed ? { context: resumed.context } : {}) }
      }

      return { text: `Budget set to ${usd(budgetUsd)} since approval.` }
    }
    if (arg !== '' && arg !== 'on') return { text: 'Usage: /director [on|off|open|status|memory|approve <id>|reject <id>|resume|budget <usd>]' }
    await update($, mode, (value): Mode => ({ ...value, isOn: true, isProtocolSent: true }))
    await saveModeFlag($, true)
    const remembered = await loadMemory($)
    await $.ui.open({ id: PANE, title: PANE_TITLE })
    await addLog($, '✻', 'Director mode on', 'good')

    return {
      text: '✻ Director mode on. Tell me your idea, problem or goal, or ask anything.',
      context: [DIRECTOR_PROTOCOL, ...(remembered === "" ? [] : [remembered]), ...(await styleContext($))],
    }
  })

  on('prompt.submit', async ($, e, next) => {
    const current = await read($, mode)
    if (!current.isOn) return next(e)
    if (recoveryContext !== null) {
      const context = recoveryContext
      recoveryContext = null

      return next({ ...e, context: [...(e.context ?? []), ...context] })
    }
    const currentPlan = await read($, plan)
    const waiting = (await read($, approvals)).filter(one => one.status === 'pending').map(one => one.id)
    if (current.isProtocolSent) {
      const isAdhd = (await read($, settings)).style === 'adhd'
      const note = `${DIRECTOR_REMINDER} Phase: ${current.phase}${currentPlan ? `; plan "${currentPlan.title}" (${currentPlan.scale})` : ''}${waiting.length > 0 ? `; approvals awaiting the owner: ${waiting.join(', ')}` : ''}.${isAdhd ? ' Reply in the owner\'s ADHD style: next action first, numbered steps, at most 5 items, state restated.' : ''}`

      return next({ ...e, context: [...(e.context ?? []), note] })
    }
    await update($, mode, (value): Mode => ({ ...value, isProtocolSent: true }))
    const remembered = await loadMemory($)

    return next({ ...e, context: [...(e.context ?? []), DIRECTOR_PROTOCOL, ...(remembered === "" ? [] : [remembered]), ...(await styleContext($))] })
  })

  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) await update($, mode, (value): Mode => ({ ...value, isProtocolSent: false }))

    return result
  })

  on('turn.start', ($, e, next) => {
    isDirectorBusy = true

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) {
      isDirectorBusy = false
      $.clock.after(0, () => void flushInbox($))

      return result
    }
    const now = await $.clock.now()
    const card = await patchCard($, e.agentId, one =>
      withTrail(
        {
          ...one,
          status: one.status === 'paused' ? 'paused' : e.reason === 'answer' ? 'done' : 'failed',
          endedAt: now,
          lastAction: e.reason === 'answer' ? 'finished' : `ended (${e.reason})`,
        },
        `final: ${e.answer.slice(0, 200)}`,
      ),
    )
    if (card !== undefined) {
      const isWorkerish = card.role !== 'lead' && card.role !== 'other'
      if (isWorkerish && card.reports.length === 0) await addLog($, '⚠', `${card.name} finished without a strict report`, 'warn')
      else await addLog($, card.status === 'done' ? '✓' : '✗', `${card.name} ${card.status === 'done' ? 'finished' : `ended (${e.reason})`}`, card.status === 'done' ? 'good' : 'bad')
      if (card.role === 'lead' && card.status === 'done') $.ui.toast(`🏁 Lead ${card.name} finished`)
      void saveState($)
    }

    return result
  })

  on('turn.step', async function* ($, e, next) {
    const current = await read($, mode)
    const isDirector = e.agentId === undefined
    const chosen = await read($, settings)
    const directorModel = MODEL_IDS[chosen.model]
    const step = current.isOn && isDirector ? { ...e, model: directorModel, effort: chosen.effort } : e
    const result = yield* next(step)
    const usage = result.usage
    if (usage !== null && current.isOn) {
      const prompt = usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens
      const total = prompt + usage.output_tokens
      const all = await read($, agents)
      const stepModel = isDirector ? directorModel : (all[e.agentId ?? '']?.model ?? '')
      const cost =
        costOf(stepModel, {
          input: usage.input_tokens,
          output: usage.output_tokens,
          cacheRead: usage.cache_read_input_tokens,
          cacheWrite: usage.cache_creation_input_tokens,
        }) ?? 0
      const effective = effectiveOf({
        input: usage.input_tokens,
        output: usage.output_tokens,
        cacheRead: usage.cache_read_input_tokens,
        cacheWrite: usage.cache_creation_input_tokens,
      })
      await update($, meter, value => ({
        ...value,
        tokens: value.tokens + total,
        effectiveTokens: (value.effectiveTokens ?? 0) + effective,
        costUsd: value.costUsd + cost,
        directorTokens: isDirector ? value.directorTokens + total : value.directorTokens,
        directorContext: isDirector ? prompt : value.directorContext,
      }))
      if (e.agentId !== undefined) {
        const uses = result.toolUses.map(use => use.name.replace('mcp__director__', 'director:')).join(', ')
        await patchCard($, e.agentId, one => {
          const counted = {
            ...one,
            tokensIn: one.tokensIn + prompt,
            tokensOut: one.tokensOut + usage.output_tokens,
            costUsd: one.costUsd + cost,
            contextTokens: prompt,
          }
          const said = result.answer.trim() === '' ? counted : withTrail(counted, result.answer)

          return uses === '' ? said : withTrail(said, `→ ${uses}`)
        })
      }
      const currentPlan = await read($, plan)
      const nowMeter = await read($, meter)
      const ratio = budgetRatio(currentPlan, nowMeter)
      const isRunning = current.phase === 'executing' || current.phase === 'verifying'
      if (currentPlan !== null && ratio !== null && isRunning) {
        const since = spentSince(nowMeter)
        const used = currentPlan.budgetUsd ? `${usd(since.costUsd)} of ${usd(currentPlan.budgetUsd)}` : `${since.effectiveTokens} of ${currentPlan.budgetTokens ?? 0} effective tokens`
        if (ratio >= 1) await pauseAll($, `budget reached (${used} since approval)`)
        else if (ratio >= BUDGET_WARN && !budgetWarned.has(currentPlan.id)) {
          budgetWarned.add(currentPlan.id)
          await addLog($, '⚠', `80% of the budget used (${used})`, 'warn')
          void notify($, `Director: 80% of the budget used on "${currentPlan.title}"`)
        }
      }
    }

    return result
  })

  on('session.measure', async ($, e, next) => {
    const used = e.rateLimits.map(limit => limit.percentUsed)
    if (used.length > 0) {
      const highest = Math.max(...used)
      await update($, meter, value => ({ ...value, rateLimitPct: highest }))
      const current = await read($, mode)
      const currentPlan = await read($, plan)
      const isRunning = current.phase === 'executing' || current.phase === 'verifying' || current.phase === 'awaiting-final'
      if (current.isOn && isRunning && !currentPlan?.budgetTokens && !currentPlan?.budgetUsd && highest >= PAUSE_AT_PERCENT) {
        await pauseAll($, `usage allowance at ${highest}%`)
      }
    }

    return next(e)
  })

  on('agent.offer', async ($, e, next) => {
    const current = await read($, mode)
    if (e.agent.startsWith('director:wo-') || (e.agent.startsWith('director:') && e.agent.endsWith('-full'))) return { isOffered: false }
    if (current.isOn) {
      const seen = await read($, agentTypes)
      if (!seen.includes(e.agent)) await update($, agentTypes, list => (list.includes(e.agent) ? list : [...list, e.agent].slice(-300)))
    }
    if (e.agent.startsWith('director:')) return current.isOn ? next(e) : { isOffered: false }
    if (!current.isOn || !PROACTIVE_AGENTS.includes(e.agent)) return next(e)
    const currentPlan = await read($, plan)
    const isGranted =
      (currentPlan?.leads.some(lead => lead.grants.agents.some(agent => sameName(agent, e.agent))) ?? false) ||
      (currentPlan?.grants.agents.some(agent => sameName(agent, e.agent)) ?? false)

    return isGranted ? next(e) : { isOffered: false }
  }).catch(($, e, next) =>
    next.called ? next(e) : e.agent.startsWith('director:') || PROACTIVE_AGENTS.includes(e.agent) ? { isOffered: false } : next(e),
  )

  // --- agent spawns: the gate that keeps the team to the approved plan

  on('agent.spawn', async ($, e, next) => {
    const current = await read($, mode)
    if (!current.isOn) return next(e)
    if (e.workflow !== undefined) return { deny: 'Director mode: workflows start agents outside the team hierarchy.' }
    const parentRole = await roleOf($, e.parentAgentId)
    const currentPlan = await read($, plan)
    const isApproved = currentPlan !== null && currentPlan.approvedAt !== null && currentPlan.finalApprovedAt === null
    const now = await $.clock.now()
    const all = await read($, agents)
    const root = await projectRoot($)

    // A work order's agent, for a lead or for the Director on a solo plan.
    const startOrder = async (assignment: Assignment, owner: { id: string | null; name: string; cwd: string | null }, isBackground: boolean) => {
      if (currentPlan === null) return { deny: 'No plan.' }
      const started = await next({
        ...e,
        subagentType: assignment.agentType,
        prompt: workerBrief(currentPlan, assignment, owner.name, owner.cwd, e.prompt),
        model: assignment.model,
        background: isBackground,
        cwd: owner.cwd ?? e.cwd,
      })
      if ('agentId' in started && started.agentId !== undefined) {
        const card = newCard({
          id: started.agentId,
          name: assignment.label,
          role: assignment.role,
          parentId: owner.id,
          leadName: owner.id === null ? null : owner.name,
          model: assignment.model,
          modelReason: assignment.modelReason,
          tasks: assignment.tasks,
          grants: assignment.grants,
          cwd: owner.cwd,
          now,
        })
        await update($, agents, value => ({ ...value, [card.id]: card }))
        await update($, assignments, list => list.filter(one => !(one.leadId === assignment.leadId && one.label === assignment.label)))
        await addLog($, '●', `${owner.name} started ${assignment.label} (${assignment.role === 'checker' ? 'reviewer' : assignment.role}, ${MODEL_LABEL[assignment.model]}, ${assignment.tasks.length} tasks)`)
        void saveState($)
        const phase = (await read($, mode)).phase
        if (assignment.role === 'checker' || assignment.role === 'security') {
          if (phase === 'executing') await setPhase($, 'verifying')
        } else if (phase === 'verifying') await setPhase($, 'executing')
      }

      return started
    }

    if (parentRole === 'director') {
      if (e.subagentType === ROLE_AGENT_TYPES.researcher) {
        const running = Object.values(all).filter(card => card.role === 'researcher' && (card.status === 'running' || card.status === 'stalled'))
        if (running.length >= MAX_RESEARCHERS) {
          return { deny: `${MAX_RESEARCHERS} researchers are already running. Wait for one to report, or fold the question into a running one with mcp__director__message.` }
        }
        const label = e.description.trim() === '' ? `Researcher ${running.length + 1}` : e.description.trim()
        const chosen = typeof e.model === 'string' && isModelAlias(e.model) ? e.model : 'sonnet'
        const started = await next({
          ...e,
          prompt: researcherBrief(isApproved ? currentPlan : null, label, e.prompt),
          model: chosen,
          cwd: root,
        })
        if ('agentId' in started && started.agentId !== undefined) {
          const card = newCard({
            id: started.agentId,
            name: label,
            role: 'researcher',
            parentId: null,
            leadName: null,
            model: chosen,
            modelReason: 'research: reading and comparing sources',
            tasks: [],
            grants: { ...NO_GRANTS, isWebAllowed: true },
            cwd: root,
            now,
          })
          await update($, agents, value => ({ ...value, [card.id]: card }))
          await addLog($, '🔎', `Researcher ${label} started on ${MODEL_LABEL[chosen]}`)
          void saveState($)
          if (current.phase === 'idle' || current.phase === 'delivered') await beginResearch($)
        }

        return started
      }
      if (!isApproved || currentPlan === null) {
        return {
          deny: 'No approved plan. Answer directly, or research with "director:researcher" agents, then call mcp__director__plan_submit and get approval before any work starts.',
        }
      }
      if (currentPlan.scale === 'solo') {
        const pending = await read($, assignments)
        const assignment = pending.find(one => one.leadId === 'director' && (sameName(one.label, e.description) || sameName(one.label, e.name ?? '')))
        if (assignment === undefined) {
          return { deny: `Solo plan: register the work order with mcp__director__assign first, then start it with description set to its label ("${e.description}" is not registered).` }
        }

        return startOrder(assignment, { id: null, name: 'Director', cwd: null }, true)
      }
      if (e.subagentType !== ROLE_AGENT_TYPES.lead) {
        return {
          deny: 'On a team plan the Director starts only Team Leads ("director:lead", description = a lead name from the plan) and researchers ("director:researcher").',
        }
      }
      const lead = currentPlan.leads.find(one => sameName(one.name, e.description) || sameName(one.name, e.name ?? ''))
      if (lead === undefined) {
        return { deny: `No lead named "${e.description}" in the approved plan. Leads: ${currentPlan.leads.map(one => one.name).join(', ')}.` }
      }
      const running = Object.values(all).find(card => card.role === 'lead' && sameName(card.name, lead.name) && card.status === 'running')
      if (running !== undefined) return { deny: `Lead ${lead.name} is already running. Use SendMessage to reach it.` }
      const tree = await ensureWorktree($, currentPlan, lead)
      const placed: PlanLead = { ...lead, cwd: tree?.cwd ?? null, branch: tree?.branch ?? null }
      await update($, plan, value =>
        value === null ? value : { ...value, leads: value.leads.map(one => (one.name === lead.name ? placed : one)) },
      )
      void saveState($)
      const earlier = Object.values(all).filter(card => card.leadName === lead.name)
      const finished = earlier.flatMap(card => card.tasks.filter(task => task.status === 'done').map(task => `${card.name}: ${task.text}`))
      const notes = finished.length === 0 ? e.prompt : `${e.prompt}\n\nAlready completed earlier (do not redo):\n- ${finished.join('\n- ')}`
      const started = await next({
        ...e,
        prompt: leadBrief(currentPlan, placed, notes),
        model: lead.model,
        background: true,
        cwd: tree?.cwd ?? e.cwd,
      })
      if ('agentId' in started && started.agentId !== undefined) {
        const card = newCard({
          id: started.agentId,
          name: lead.name,
          role: 'lead',
          parentId: null,
          leadName: lead.name,
          model: lead.model,
          modelReason: lead.modelReason,
          tasks: [],
          grants: lead.grants,
          cwd: placed.cwd,
          now,
        })
        await update($, agents, value => ({ ...value, [card.id]: card }))
        await addLog($, '◆', `Lead ${lead.name} started on ${MODEL_LABEL[lead.model]}${placed.cwd ? ' in its own worktree' : ''}`, 'good')
        void saveState($)
      }

      return started
    }

    if (parentRole === 'lead' && e.parentAgentId !== undefined) {
      const leadCard = all[e.parentAgentId]
      if (leadCard === undefined || currentPlan === null) return { deny: 'Unknown lead or no plan.' }
      const pending = await read($, assignments)
      const assignment = pending.find(
        one => one.leadId === leadCard.id && (sameName(one.label, e.description) || sameName(one.label, e.name ?? '')),
      )
      if (assignment === undefined) {
        const mayFleet = !e.subagentType.startsWith('director:') && leadCard.grants.skills.some(isFleetSkill)
        if (!mayFleet) {
          return { deny: `No work order registered for "${e.description}". Call mcp__director__assign first, then start it with description set to that label.` }
        }
        const started = await next(e)
        if ('agentId' in started && started.agentId !== undefined) {
          const card = newCard({
            id: started.agentId,
            name: e.description,
            role: 'other',
            parentId: leadCard.id,
            leadName: leadCard.name,
            model: started.model,
            modelReason: 'started by a granted skill',
            tasks: [],
            grants: leadCard.grants,
            cwd: leadCard.cwd,
            now,
          })
          await update($, agents, value => ({ ...value, [card.id]: card }))
          void saveState($)
        }

        return started
      }

      return startOrder(assignment, { id: leadCard.id, name: leadCard.name, cwd: leadCard.cwd }, false)
    }

    if (parentRole === 'other') return next(e)

    return { deny: 'Workers, reviewers and researchers never start agents. Put the need in your report.' }
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'director: the spawn guard failed, so the spawn was refused for safety.' }))

  // --- every tool call: the permission gate and the live tracker

  on('tool.call', async ($, e, next) => {
    const current = await read($, mode)
    if (!current.isOn) return next(e)
    const input = inputOf(e)
    const role: Role = await roleOf($, e.agentId)
    const all = await read($, agents)
    const card = e.agentId === undefined ? undefined : all[e.agentId]
    const currentPlan = await read($, plan)
    const root = await projectRoot($)
    const cwd = card?.cwd ?? root
    const grants = card?.grants ?? NO_GRANTS
    const denied = judgeTool({
      role,
      tool: e.tool,
      input,
      grants,
      cwd,
      isPaused: current.pausedReason !== null || card?.status === 'paused',
      isFinalApproved: currentPlan?.finalApprovedAt != null,
      hasReported: (card?.reports.length ?? 0) > 0,
    })
    if (denied !== null) {
      const permit = isPermitable(role, e.tool, input, cwd, grants) ? await usePermit($, e.agentId ?? null, e.tool, input) : null
      if (permit === null) {
        await addLog($, '⛔', `${card?.name ?? 'Director'} refused ${actionOf(e.tool, input)}: ${denied.split('.')[0]}`, 'warn')

        return { deny: denied }
      }
    }

    // Rework: a lead may correct a finished worker at most twice.
    if (role === 'lead' && e.tool === 'SendMessage' && card !== undefined) {
      const to = str(input['to'])
      const target = Object.values(all).find(one => one.parentId === card.id && (sameName(one.name, to) || one.id === to))
      if (target !== undefined && (target.status === 'done' || target.status === 'failed')) {
        if (target.corrections >= MAX_CORRECTIONS) {
          return {
            deny: `${target.name} has had ${MAX_CORRECTIONS} corrections already. Assign the task to a worker on a stronger model (mcp__director__assign), or escalate with mcp__director__ask_up.`,
          }
        }
        await patchCard($, target.id, one => ({ ...one, corrections: one.corrections + 1 }))
        await addLog($, '↺', `${card.name} sent ${target.name} correction ${target.corrections + 1} of ${MAX_CORRECTIONS}`)
      }
    }

    if (card !== undefined) {
      const now = await $.clock.now()
      const signature = signatureOf(e.tool, input)
      const isRepeat = card.recentCalls.at(-1) === signature
      const updated = await patchCard($, card.id, one => ({
        ...withCall(one, signature, actionOf(e.tool, input), now),
        status: one.status === 'paused' ? 'paused' : 'running',
        endedAt: null,
        hasCheckIn: isRepeat ? one.hasCheckIn : false,
        callStartedAt: now,
      }))
      if (updated !== undefined && isLooping(updated) && !updated.hasCheckIn) {
        await checkIn($, updated, `Repeated the same call 4 times (${actionOf(e.tool, input)}).`)
      }
    }

    if (e.tool === 'AskUserQuestion' && role === 'director') {
      const asked = Array.isArray(input['questions']) ? (input['questions'] as Input[]) : []
      const now = await $.clock.now()
      const ids: string[] = []
      for (const one of asked) {
        const id = nextId('Q', [...(await read($, questions)).map(question => question.id), ...ids])
        ids.push(id)
        const question: Question = {
          id,
          fromId: null,
          fromName: 'Director',
          to: 'owner',
          kind: 'question',
          text: str(one['question']),
          isBlocking: true,
          askedAt: now,
          answer: null,
          answeredAt: null,
        }
        await update($, questions, list => [...list, question])
      }
      if (ids.length > 0 && ownAsks === 0) void notify($, `Director has ${ids.length} question${ids.length > 1 ? 's' : ''} for you`)
      const answered = await next(e)
      const text = 'text' in answered && typeof answered.text === 'string' ? answered.text : 'answered'
      const at = await $.clock.now()
      await update($, questions, list => list.map(one => (ids.includes(one.id) ? { ...one, answer: text.slice(0, 400), answeredAt: at } : one)))

      return answered
    }

    if (card === undefined) return next(e)
    const ran = await next(e)
    const finishedAt = await $.clock.now()
    const isEdit = (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'NotebookEdit') && !('deny' in ran && ran.deny !== undefined)
    await patchCard($, card.id, one => ({ ...one, callStartedAt: null, lastActivityAt: finishedAt, edits: one.edits + (isEdit ? 1 : 0) }))

    return ran
  }).catch(($, e, next) => (next.called ? next(e) : { deny: 'director: the permission guard failed, so this call was refused for safety. Type /director off to work without it.' }))

  // --- research, evidence and decisions

  on('tool.call', { tool: 'mcp__director__capabilities' }, async ($, e) => {
    const role = await roleOf($, e.agentId)
    if (role !== 'director' && role !== 'lead') return reply('Only the Director and leads read the capability inventory.')
    const input = inputOf(e)
    let tools: { name: string; mcp: boolean }[] = []
    let commands: { name: string; description: string; source: string; plugin?: string }[] = []
    try {
      tools = (await $.tool.list()).map(tool => ({ name: tool.name, mcp: tool.mcp }))
    } catch {
      // Reported as an empty list.
    }
    try {
      commands = (await $.command.list()).map(command => ({
        name: command.name,
        description: command.description,
        source: command.source,
        ...(command.plugin === undefined ? {} : { plugin: command.plugin }),
      }))
    } catch {
      // Reported as an empty list.
    }

    return reply(capabilitiesText(tools, commands, await read($, agentTypes), PRICE_LINE, str(input['filter'])))
  })

  on('tool.call', { tool: 'mcp__director__evidence' }, async ($, e) => {
    const input = inputOf(e)
    const all = await read($, agents)
    const card = e.agentId === undefined ? undefined : all[e.agentId]
    if (e.agentId !== undefined && card === undefined) return reply('You are not part of the Director\'s team.')
    const kind = knowledgeOf(input['kind'])
    const claim = str(input['claim']).trim()
    const source = str(input['source']).trim()
    if (kind === null) return reply('kind must be one of: verified, inference, assumption, hypothesis, unknown.')
    if (claim === '') return reply('Give the claim.')
    if (kind === 'verified' && source === '') {
      return reply('REFUSED: "verified" needs the source you actually read or ran (URL and date, file:line, or command and output). Without one, record it as inference, assumption or unknown.')
    }
    const list = await read($, evidence)
    const id = nextId('E', list.map(one => one.id))
    const supersedes = str(input['supersedes']).trim().toUpperCase()
    const now = await $.clock.now()
    const currentPlan = await read($, plan)
    const entry: Evidence = {
      id,
      planId: currentPlan?.id ?? null,
      claim: claim.slice(0, 600),
      kind,
      source: source.slice(0, 400),
      impact: input['impact'] === 'high' ? 'high' : 'low',
      by: card?.name ?? 'Director',
      at: now,
      supersededBy: null,
    }
    await update($, evidence, items => [...items.map(one => (supersedes !== '' && one.id === supersedes ? { ...one, supersededBy: id } : one)), entry])
    await addLog($, kind === 'verified' ? '✓' : '◌', `${entry.by} recorded ${id} (${kind}): ${claim.slice(0, 80)}`, kind === 'unknown' ? 'warn' : 'info')
    const phase = (await read($, mode)).phase
    if ((phase === 'idle' || phase === 'delivered') && (currentPlan === null || currentPlan.finalApprovedAt !== null)) await beginResearch($)
    void saveMemory($)

    return reply(`Recorded ${id} as ${kind}${supersedes === '' ? '' : `, correcting ${supersedes}`}.`)
  })

  on('tool.call', { tool: 'mcp__director__decide' }, async ($, e) => {
    if (e.agentId !== undefined) return reply('Only the Director records decisions. Send your recommendation to your lead or the Director.')
    const input = inputOf(e)
    const options = optionsOf(input['options'])
    if (options.length < 2) return reply('A decision needs at least two real options, each with its trade-off.')
    const chosenRaw = str(input['chosen'])
    const chosen = options.find(one => sameName(one.name, chosenRaw))
    if (chosen === undefined) return reply(`"chosen" must be one of the options: ${options.map(one => one.name).join(', ')}.`)
    const list = await read($, decisions)
    const id = nextId('D', list.map(one => one.id))
    const supersedes = str(input['supersedes']).trim().toUpperCase()
    const now = await $.clock.now()
    const currentPlan = await read($, plan)
    const decision: Decision = {
      id,
      planId: currentPlan?.id ?? null,
      question: str(input['question']).slice(0, 300),
      options,
      chosen: chosen.name,
      reasons: str(input['reasons']).slice(0, 800),
      evidence: strings(input['evidence']).map(item => item.toUpperCase()),
      risks: strings(input['risks']),
      by: 'Director',
      at: now,
      status: bool(input['needsOwner']) ? 'awaiting-owner' : 'decided',
      supersedes: supersedes === '' ? null : supersedes,
      supersededBy: null,
    }
    await update($, decisions, items => [...items.map(one => (supersedes !== '' && one.id === supersedes ? { ...one, supersededBy: id } : one)), decision])
    await addLog($, '⚖', `Decision ${id}: ${decision.question.slice(0, 60)} → ${decision.chosen}`)
    if (decision.status === 'decided') {
      void saveMemory($)

      return reply(`Recorded ${id}${supersedes === '' ? '' : ` (replaces ${supersedes})`}.`)
    }
    const labels = [chosen, ...options.filter(one => one !== chosen)].slice(0, 4).map((one, index) => (index === 0 ? `${one.name} (Recommended)` : one.name))
    let picked: string
    ownAsks += 1
    try {
      void notify($, `Director needs your decision: ${decision.question.slice(0, 100)}`)
      picked = await $.ui.ask(
        `${decision.question} — Director recommends "${chosen.name}": ${decision.reasons.slice(0, 300)}${decision.risks.length > 0 ? ` — Risks: ${decision.risks.join('; ').slice(0, 200)}` : ''}`,
        { header: 'Decision', options: labels },
      )
    } catch {
      return reply(`${id} recorded, awaiting the owner: they closed the picker. Ask them in chat.`)
    } finally {
      ownAsks -= 1
    }
    const name = picked.replace(/ \(Recommended\)$/, '')
    const option = options.find(one => sameName(one.name, name))
    const at = await $.clock.now()
    await update($, decisions, items =>
      items.map((one): Decision => {
        if (one.id !== id) return one
        if (option === undefined) return { ...one, status: 'owner-rejected', reasons: `${one.reasons}\nOwner: ${picked}`.slice(0, 1200), at }

        return { ...one, status: 'owner-approved', chosen: option.name, at }
      }),
    )
    void saveMemory($)

    return reply(option === undefined ? `${id}: the owner answered "${picked}". Take it into account and decide again.` : `${id}: the owner chose "${option.name}".`)
  })

  // --- the plan

  on('tool.call', { tool: 'mcp__director__plan_submit' }, async ($, e) => {
    if (e.agentId !== undefined) return reply('Only the Director submits plans.')
    const input = inputOf(e)
    const scale = input['scale'] === 'solo' ? 'solo' : 'team'
    const rawLeads = Array.isArray(input['leads']) ? (input['leads'] as Input[]) : []
    const leads: PlanLead[] = rawLeads.map(raw => ({
      name: str(raw['name']).trim(),
      area: str(raw['area']),
      model: model(raw['model'], 'sonnet'),
      modelReason: str(raw['modelReason']),
      grants: grantsOf(raw),
      branch: null,
      cwd: null,
    }))
    const names = leads.map(lead => lead.name.toLowerCase())
    if (scale === 'team' && leads.length === 0) return reply('A team plan needs at least one Team Lead. For one focused piece of work use scale "solo".')
    if (scale === 'solo' && leads.length > 0) return reply('A solo plan has no leads: you register its work orders yourself. Use scale "team" for leads.')
    if (names.some(name => name === '') || new Set(names).size !== names.length) return reply('Each lead needs a unique, non-empty name.')
    const challenge = challengeOf(input['challenge'])
    if (challenge.objection === '' || challenge.alternatives.length === 0) {
      return reply('A plan needs your challenge first: the strongest objection to it and at least one materially different alternative (simpler, cheaper, or a prototype first). Do not just agree with the owner.')
    }
    const dependencies = dependenciesOf(input['dependencies'])
    const unverified = dependencies.filter(one => one.status === 'unverified')
    if (unverified.length > 0 && challenge.approach === 'full') {
      return reply(
        `Unverified critical dependencies: ${unverified.map(one => one.name).join('; ')}. Verify them first (research, evidence), or choose approach "prototype-first" so the first work order proves them. Never build the full plan on an unknown.`,
      )
    }
    const estimate = estimateOf(input['estimate'])
    if (estimate === null) return reply('A plan needs an honest estimate: token and minute ranges, external costs each marked confirmed / estimate / unknown, a confidence and its basis.')
    const definitionOfDone = strings(input['definitionOfDone']).filter(item => item.trim() !== '')
    if (definitionOfDone.length === 0) return reply('A plan needs a checkable definition of done.')
    const securityRaw = (input['security'] ?? {}) as Input
    const security = { isNeeded: bool(securityRaw['isNeeded']), model: model(securityRaw['model'], 'sonnet'), reason: str(securityRaw['reason']) }
    const title = str(input['title'], 'Task')
    const goal = str(input['goal'])
    const isSensitiveWork = isSensitive([title, goal, ...definitionOfDone, ...leads.map(lead => lead.area)].join(' '))
    if (isSensitiveWork && security.isNeeded && security.model !== 'opus') {
      return reply('This plan touches logins, payments, personal data or secrets: the security worker must run on opus.')
    }
    const now = await $.clock.now()
    const root = await projectRoot($)
    const isRepo = await isGitRepo($, root)
    const base = isRepo ? (await git($, ['rev-parse', '--abbrev-ref', 'HEAD'], root)).stdout.trim() : null
    const isDirty = isRepo && scale === 'team' ? (await git($, ['status', '--porcelain', '--untracked-files=no'], root)).stdout.trim() !== '' : false
    const before = await read($, mode)
    const previous = await read($, plan)
    const isReplan =
      previous !== null &&
      previous.approvedAt !== null &&
      previous.finalApprovedAt === null &&
      (before.phase === 'executing' || before.phase === 'verifying' || before.phase === 'awaiting-final')
    const draft: Plan = {
      id: isReplan && previous !== null ? previous.id : `${slugOf(title)}-${now.toString(36)}`,
      version: isReplan && previous !== null ? previous.version + 1 : 1,
      title,
      goal,
      scale,
      challenge,
      dependencies,
      estimate,
      definitionOfDone,
      leads: leads.map(lead => {
        const old = isReplan ? previous?.leads.find(one => sameName(one.name, lead.name)) : undefined

        return old === undefined ? lead : { ...lead, cwd: old.cwd, branch: old.branch }
      }),
      grants: scale === 'solo' ? grantsOf((input['grants'] ?? {}) as Input) : NO_GRANTS,
      checkerModel: model(input['checkerModel'], 'sonnet'),
      security,
      budgetUsd: typeof input['budgetUsd'] === 'number' && input['budgetUsd'] > 0 ? Math.round(input['budgetUsd'] * 100) / 100 : null,
      budgetTokens: typeof input['budgetTokens'] === 'number' && input['budgetTokens'] > 0 ? Math.round(input['budgetTokens']) : null,
      summary: str(input['summary']),
      approvedAt: null,
      finalApprovedAt: null,
      baseBranch: base === '' ? null : base,
    }
    // A re-plan the owner does not approve leaves the approved plan in force.
    const restore = async () => {
      if (isReplan) await update($, plan, () => previous)
      await update($, mode, (value): Mode => ({ ...value, phase: isReplan ? before.phase : before.phase === 'research' ? 'research' : 'idle' }))
    }
    await update($, plan, () => draft)
    await update($, mode, (value): Mode => ({ ...value, phase: 'awaiting-approval', taskStartedAt: value.taskStartedAt ?? now }))
    await update($, view, (value): View => ({ ...value, tab: 'overview' }))
    await addLog($, '📜', `Plan "${draft.title}"${isReplan ? ` v${draft.version}` : ''} (${scale}) submitted for approval`)
    void notify($, `Plan ready for your approval: ${draft.title}`)
    const team = scale === 'solo' ? 'solo: the Director runs the work orders' : draft.leads.map(lead => `${lead.name} (${MODEL_LABEL[lead.model]})`).join(', ')
    const costLine = `${estimate.tokens.low}–${estimate.tokens.high} tokens, ${estimate.minutes.low}–${estimate.minutes.high} min, ${estimate.confidence} confidence${estimate.external.length > 0 ? `; external: ${estimate.external.map(one => `${one.item} ${one.amount} (${one.status})`).join(', ')}` : ''}`
    const warnings = [
      isDirty ? '⚠ You have uncommitted changes: the leads\' copies start from your last commit and will not include them.' : '',
      isSensitiveWork && !security.isNeeded ? '⚠ It touches sensitive areas but plans no security review.' : '',
      unverified.length > 0 ? `⚠ Unverified: ${unverified.map(one => one.name).join('; ')} (prototype first).` : '',
    ].filter(line => line !== '')
    let choice: string
    ownAsks += 1
    try {
      choice = await $.ui.ask(
        `Approve this ${scale} plan? ${draft.summary.slice(0, 500)} — Team: ${team}. — Against it: ${challenge.objection.slice(0, 220)} — Alternative: ${(challenge.alternatives[0] ?? '').slice(0, 150)}${challenge.approach === 'prototype-first' ? ' — Prototype first.' : ''} — Estimate: ${costLine.slice(0, 220)}${warnings.length > 0 ? ` ${warnings.join(' ')}` : ''} Full plan in the Director dashboard.`,
        { header: 'Plan', options: ['Approve', 'Change something'] },
      )
    } catch {
      await restore()

      return reply(`The owner closed the approval picker without deciding.${isReplan ? ' The previously approved plan stays in force.' : ''} Ask what they want to change.`)
    } finally {
      ownAsks -= 1
    }
    if (choice !== 'Approve') {
      await restore()
      await addLog($, '✎', 'Owner asked for changes to the plan')

      return reply(
        `NOT APPROVED.${isReplan ? ' The previously approved plan stays in force.' : ''} The owner wants changes${choice === 'Change something' ? '' : `: "${choice}"`}. Clarify with AskUserQuestion if anything is unclear, revise the plan, and submit it again.`,
      )
    }
    const approvedAt = await $.clock.now()
    await update($, plan, value => (value === null ? value : { ...value, approvedAt }))
    if (!isReplan) {
      await update($, agents, list => Object.fromEntries(Object.entries(list).filter(([, card]) => card.role === 'researcher' && card.status === 'running')))
      await update($, assignments, () => [])
      await update($, questions, list => list.filter(one => one.answer === null))
      await update($, messages, () => [])
      // Research for this plan already started the task's meter and clock.
      if (before.phase !== 'research') await update($, meter, value => ({ ...value, tokens: 0, costUsd: 0, effectiveTokens: 0 }))
      // Spending counts from this approval; a re-plan of the same task keeps the baseline.
      await update($, meter, value => ({ ...value, baseline: { costUsd: value.costUsd, tokens: value.tokens, effectiveTokens: value.effectiveTokens ?? 0 } }))
    }
    await update($, mode, (value): Mode => ({
      ...value,
      phase: 'executing',
      pausedReason: null,
      taskStartedAt: isReplan || before.phase === 'research' ? value.taskStartedAt : approvedAt,
    }))
    await addLog($, '✓', `Plan "${draft.title}" approved`, 'good')
    void saveState($)
    void saveMemory($)
    const nextStep =
      scale === 'solo'
        ? 'Register each work order with mcp__director__assign, then start it with the Agent tool (subagent_type "director:<role>", description = its label).'
        : isReplan
          ? 'Re-plan: resume only the changed areas with mcp__director__resume_area or start new leads.'
          : `Start every lead now with the Agent tool: subagent_type "director:lead", description = the lead name, run_in_background true. Leads: ${draft.leads.map(lead => lead.name).join(', ')}.`

    return reply(`APPROVED by the owner. ${nextStep}${warnings.length > 0 ? ` Note: ${warnings.join(' ')}` : ''}`)
  })

  on('tool.call', { tool: 'mcp__director__assign' }, async ($, e) => {
    const input = inputOf(e)
    const all = await read($, agents)
    const currentPlan = await read($, plan)
    if (currentPlan === null || currentPlan.approvedAt === null) return reply('There is no approved plan.')
    const isDirector = e.agentId === undefined
    const leadCard = isDirector ? undefined : all[e.agentId ?? '']
    if (isDirector && currentPlan.scale !== 'solo') return reply('On a team plan the leads register work orders. The Director starts leads.')
    if (!isDirector && (leadCard === undefined || leadCard.role !== 'lead')) return reply('Only Team Leads, and the Director on a solo plan, assign work orders.')
    const lead = leadCard === undefined ? undefined : currentPlan.leads.find(one => sameName(one.name, leadCard.name))
    if (!isDirector && lead === undefined) return reply('Your area is not in the approved plan.')
    const owned = isDirector ? currentPlan.grants : (lead?.grants ?? NO_GRANTS)
    const ownerId = isDirector ? 'director' : (leadCard?.id ?? '')
    const label = str(input['worker']).trim()
    const roleRaw = str(input['role'])
    const role = roleRaw === 'checker' || roleRaw === 'security' ? roleRaw : 'worker'
    const tasks = strings(input['tasks']).filter(task => task.trim() !== '')
    if (label === '') return reply('Give the worker a label.')
    if (tasks.length === 0) return reply('A work order needs at least one task.')
    if (role === 'security' && !currentPlan.security.isNeeded) return reply('The approved plan has no security worker for this task.')
    const pending = await read($, assignments)
    if (isDirector) {
      const used =
        Object.values(all).filter(card => card.parentId === null && card.role !== 'researcher' && card.role !== 'lead').length +
        pending.filter(one => one.leadId === 'director').length
      if (used >= MAX_SOLO_ORDERS) return reply(`A solo plan runs at most ${MAX_SOLO_ORDERS} work orders. If it needs more, it is a team plan: re-plan with scale "team".`)
    }
    const chosen = role === 'security' ? currentPlan.security.model : model(input['model'], 'sonnet')
    const grants = grantsOf(input)
    const missing = [
      ...missingFrom(grants.skills, owned.skills).map(item => `skill ${item}`),
      ...missingFrom(grants.connectors, owned.connectors).map(item => `connector ${item}`),
      ...(grants.isWebAllowed && !owned.isWebAllowed ? ['web access'] : []),
    ]
    if (missing.length > 0) return reply(`Not in the plan's grants: ${missing.join(', ')}. Only what the approved plan gave this area can be passed on.`)
    const extra = str(input['agentType']).trim()
    if (extra !== '' && !owned.agents.some(agent => sameName(agent, extra))) {
      return reply(`The agent type "${extra}" was not granted in the plan.`)
    }
    const taken = Object.values(all).some(card => card.parentId === (isDirector ? null : ownerId) && sameName(card.name, label))
    if (taken || pending.some(one => one.leadId === ownerId && sameName(one.label, label))) {
      return reply(`The label "${label}" is already used. Pick another (e.g. "${label}-2").`)
    }
    // A lean agent type of its own for this order; any failure falls back to the
    // role's all-tools type, so the order's granted connectors keep working.
    let agentType = extra === '' ? FULL_AGENT_TYPES[role] : extra
    if (extra === '') {
      await refreshTools($)
      const name = `wo-${slugOf(label).slice(0, 40)}-${Math.random().toString(36).slice(2, 6)}`
      try {
        await $.agent.register({
          name,
          description: `Director work order "${label}" (internal)`,
          prompt: PROTOCOLS[role],
          tools: leanToolsFor(role, grants, availableTools),
          model: chosen,
          maxTurns: ROLE_MAX_TURNS[role],
          omitClaudeMd: true,
          ...(typeof input['effort'] === 'string' && input['effort'] !== '' ? { effort: input['effort'] } : {}),
        })
        agentType = `director:${name}`
      } catch (error) {
        $.ui.log(`director: lean agent type for "${label}" failed (${String(error)}); using ${agentType}`)
      }
    }
    const assignment: Assignment = {
      label,
      leadId: ownerId,
      role,
      model: chosen,
      modelReason: str(input['modelReason']),
      tasks,
      grants: { ...grants, agents: extra === '' ? [] : [extra] },
      agentType,
    }
    await update($, assignments, list => [...list, assignment])
    await addLog($, '📋', `${leadCard?.name ?? 'Director'} wrote a work order for ${label} (${tasks.length} tasks, ${MODEL_LABEL[chosen]})`)
    void saveState($)

    return reply(
      `Work order "${label}" registered (${tasks.length} tasks, ${chosen}${role === 'security' && chosen !== model(input['model'], chosen) ? ', model set by the plan' : ''}). Start it now: Agent with subagent_type "director:${role}" and description "${label}". Start independent work orders in the same message so they run in parallel.`,
    )
  })

  on('tool.call', { tool: 'mcp__director__task' }, async ($, e) => {
    const input = inputOf(e)
    if (e.agentId === undefined) return reply('Only workers mark tasks.')
    const all = await read($, agents)
    const card = all[e.agentId]
    if (card === undefined || card.tasks.length === 0) return reply('You have no registered work order.')
    const n = typeof input['n'] === 'number' ? Math.round(input['n']) : 0
    const status = oneOf(input['status'], ['doing', 'done', 'blocked'] as const, 'doing')
    const note = str(input['note'])
    const task = card.tasks[n - 1]
    if (task === undefined) return reply(`There is no task ${n}; your work order has ${card.tasks.length} tasks.`)
    await patchCard($, card.id, one => ({
      ...one,
      tasks: one.tasks.map((item, index) => (index === n - 1 ? { ...item, status, note: note.slice(0, 300) } : item)),
    }))
    if (status === 'done') {
      $.ui.toast(`✓ ${card.name}: ${task.text.slice(0, 60)}`)
      await addLog($, '✓', `${card.name} cleared task ${n}: ${task.text.slice(0, 80)}`, 'good')
      void saveState($)
    }
    if (status === 'blocked') await addLog($, '⚠', `${card.name} blocked on task ${n}: ${note.slice(0, 120)}`, 'warn')
    const nextOpen = card.tasks.findIndex((item, index) => index !== n - 1 && item.status !== 'done' && item.status !== 'blocked')

    return reply(`Task ${n} marked ${status}.${nextOpen === -1 ? ' That was your last open task: file mcp__director__report.' : ` Next: task ${nextOpen + 1}.`}`)
  })

  on('tool.call', { tool: 'mcp__director__report' }, async ($, e) => {
    const input = inputOf(e)
    if (e.agentId === undefined) return reply('The Director reports to the owner directly, not with this tool.')
    const all = await read($, agents)
    const card = all[e.agentId]
    if (card === undefined) return reply('You are not part of the Director\'s team.')
    const now = await $.clock.now()
    const assumed = assumptionsOf(input['assumptions'])
    if (assumed.high.length > 0) {
      await addLog($, '✗', `${card.name}'s report rested on unconfirmed assumptions; sent back`, 'bad')

      return reply(
        `REPORT REFUSED: these could change the outcome, so they are not assumptions you may make: ${assumed.high.join('; ')}. If your work order or the plan settles one, it is not an assumption; otherwise move it to openQuestions. Only low-impact design choices go in assumptions, as {text, impact: "low"}. File the report again.`,
      )
    }
    const filed: Report = {
      status: oneOf(input['status'], ['done', 'partial', 'blocked'] as const, 'partial'),
      summary: str(input['summary']),
      evidence: strings(input['evidence']),
      openQuestions: strings(input['openQuestions']),
      assumptions: assumed.low,
      findings: findingsOf(input['findings']),
      at: now,
    }
    await patchCard($, card.id, one => ({ ...one, reports: [...one.reports, filed] }))
    if (assumed.low.length > 0) {
      const currentPlan = await read($, plan)
      const ids = (await read($, evidence)).map(one => one.id)
      const entries: Evidence[] = assumed.low.map(text => {
        const id = nextId('E', ids)
        ids.push(id)

        return { id, planId: currentPlan?.id ?? null, claim: text, kind: 'assumption', source: `${card.name}'s report`, impact: 'low', by: card.name, at: now, supersededBy: null }
      })
      await update($, evidence, list => [...list, ...entries])
    }
    const severe = filed.findings.filter(finding => finding.severity === 'critical' || finding.severity === 'high')
    await addLog(
      $,
      filed.status === 'done' ? '📄' : '📝',
      `${card.name} reported ${filed.status}: ${filed.summary.slice(0, 100)}${severe.length > 0 ? ` · ${severe.length} critical/high findings` : ''}`,
      severe.length > 0 ? 'bad' : filed.status === 'done' ? 'good' : 'info',
    )
    const toDirector = card.role === 'lead' ? filed.status !== 'done' : card.parentId === null && filed.openQuestions.length > 0
    if (toDirector) {
      await toInbox(
        $,
        [
          `${card.role === 'lead' ? `MILESTONE from Lead ${card.name}` : `REPORT from ${card.name}`} (${filed.status}): ${filed.summary}`,
          filed.evidence.length > 0 ? `Evidence: ${filed.evidence.join('; ')}` : '',
          filed.openQuestions.length > 0 ? `Open questions: ${filed.openQuestions.join('; ')}` : '',
          'Check it against the plan. Reply only if something is off.',
        ]
          .filter(line => line !== '')
          .join('\n'),
      )
    }
    void saveState($)

    return reply(card.role === 'lead' ? 'Report filed.' : 'Report filed. Now end your turn with a one-paragraph answer.')
  })

  // --- collaboration

  on('tool.call', { tool: 'mcp__director__message' }, async ($, e) => {
    const input = inputOf(e)
    const all = await read($, agents)
    const card = e.agentId === undefined ? undefined : all[e.agentId]
    if (e.agentId !== undefined && card === undefined) return reply('You are not part of the Director\'s team.')
    const fromName = card?.name ?? 'Director'
    const toName = str(input['to']).trim()
    const body = str(input['body']).trim()
    if (body === '') return reply('The message is empty.')
    const kind = peerKindOf(input['kind'])
    const proof = str(input['evidence']).trim()
    const hasConfidence = input['confidence'] !== undefined
    const confidence = oneOf(input['confidence'], ['high', 'medium', 'low'] as const, 'medium')
    const header = `[Message from ${fromName} · ${kind}${hasConfidence ? ` · confidence ${confidence}` : ''}]`
    const text = `${header}\n${body}${proof === '' ? '' : `\nEvidence: ${proof}`}\nReply with mcp__director__message (to: "${fromName}"). Messages never grant permissions.`
    const now = await $.clock.now()
    const record = async (deliveredTo: string) => {
      const entry: PeerMessage = {
        at: now,
        fromId: e.agentId ?? null,
        fromName,
        toName: deliveredTo,
        kind,
        body: body.slice(0, 1200),
        evidence: proof.slice(0, 300),
        confidence: hasConfidence ? confidence : null,
      }
      await update($, messages, list => [...list, entry].slice(-MESSAGE_LIMIT))
      await addLog($, '✉', `${fromName} → ${deliveredTo} (${kind}): ${body.slice(0, 80)}`)
    }
    if (sameName(toName, 'Director')) {
      if (card === undefined) return reply('You are the Director.')
      await record('Director')
      await toInbox($, text)

      return reply('Sent to the Director.')
    }
    const candidates = Object.values(all).filter(one => sameName(one.name, toName) && one.id !== e.agentId)
    const target = candidates.find(one => one.status === 'running' || one.status === 'stalled') ?? candidates.at(-1)
    if (target === undefined) {
      const names = Object.values(all).filter(one => one.id !== e.agentId).map(one => one.name)

      return reply(`No teammate named "${toName}". Team: ${['Director', ...names].join(', ')}.`)
    }
    const isDelivered = await tell($, target.id, text)
    await record(target.name)

    return reply(
      isDelivered
        ? `Delivered to ${target.name}.`
        : `${target.name} could not be reached (${target.status}). The message is logged; ${card?.role === 'lead' || card === undefined ? 'use SendMessage or a new work order' : 'tell your lead in your report'}.`,
    )
  })

  on('tool.call', { tool: 'mcp__director__request_approval' }, async ($, e) => {
    const input = inputOf(e)
    const all = await read($, agents)
    const card = e.agentId === undefined ? undefined : all[e.agentId]
    if (e.agentId !== undefined && card === undefined) return reply('You are not part of the Director\'s team.')
    const what = str(input['what']).trim()
    if (what === '') return reply('Say what the action is.')
    const list = await read($, approvals)
    const id = nextId('A', list.map(one => one.id))
    const now = await $.clock.now()
    const currentPlan = await read($, plan)
    const approval: Approval = {
      id,
      planId: currentPlan?.id ?? null,
      kind: approvalKindOfInput(input['kind']),
      what: what.slice(0, 400),
      why: str(input['why']).slice(0, 600),
      cost: str(input['cost']).slice(0, 200),
      risk: str(input['risk']).slice(0, 300),
      tool: str(input['toolName']).trim(),
      exact: str(input['exact']).trim(),
      fromId: e.agentId ?? null,
      fromName: card?.name ?? 'Director',
      status: 'pending',
      isUsed: false,
      askedAt: now,
      decidedAt: null,
      note: '',
    }
    await update($, approvals, items => [...items, approval])
    await addLog($, '⚑', `${approval.fromName} asks the owner (${id}, ${approval.kind}): ${what.slice(0, 80)}`, 'warn')
    void saveState($)
    if (card !== undefined) {
      void notify($, `Approval needed (${id}): ${what.slice(0, 120)}`)
      await toInbox(
        $,
        `${id} from ${approval.fromName} awaits the OWNER's decision (${approval.kind}): ${what}. Why: ${approval.why}. You do not decide it: mention it to the owner (Approvals tab, or /director approve ${id}).`,
      )

      return reply(`Queued as ${id} for the owner. Carry on with work that does not depend on it; the decision arrives as a message.`)
    }
    let choice: string
    ownAsks += 1
    try {
      choice = await $.ui.ask(
        `Approve ${id} (${approval.kind})? ${what}${approval.why === '' ? '' : ` — Why: ${approval.why}`}${approval.cost === '' ? '' : ` — Cost: ${approval.cost}`}${approval.risk === '' ? '' : ` — Risk: ${approval.risk}`}`,
        { header: 'Approval', options: ['Approve', 'Reject'] },
      )
    } catch {
      return reply(`${id} is waiting in the owner's Approvals queue (they closed the picker).`)
    } finally {
      ownAsks -= 1
    }
    const isApproved = choice === 'Approve'
    const note = choice === 'Approve' || choice === 'Reject' ? '' : choice
    const at = await $.clock.now()
    await update($, approvals, items => items.map((one): Approval => (one.id === id ? { ...one, status: isApproved ? 'approved' : 'rejected', decidedAt: at, note } : one)))
    await addLog($, isApproved ? '✓' : '✗', `Owner ${isApproved ? 'approved' : 'rejected'} ${id}`, isApproved ? 'good' : 'warn')
    void saveState($)
    void saveMemory($)

    return reply(isApproved ? `${id} APPROVED: you may now make that exact call once.` : `${id} REJECTED${note === '' ? '' : `: "${note}"`}. Do not do it.`)
  })

  on('tool.call', { tool: 'mcp__director__deliverable' }, async ($, e) => {
    const input = inputOf(e)
    const all = await read($, agents)
    const card = e.agentId === undefined ? undefined : all[e.agentId]
    if (e.agentId !== undefined && card === undefined) return reply('You are not part of the Director\'s team.')
    const title = str(input['title']).trim()
    const location = str(input['location']).trim()
    const status = oneOf(input['status'], ['draft', 'verified', 'deployed'] as const, 'draft')
    const proof = str(input['evidence']).trim()
    if (title === '' || location === '') return reply('Give the deliverable a title and where it is.')
    if (status === 'verified' && proof === '') {
      return reply('REFUSED: "verified" needs the evidence that verified it (tests run, the reviewer\'s report, evidence ids). Otherwise register it as a draft.')
    }
    const currentPlan = await read($, plan)
    if (status === 'deployed') {
      const deploy = (await read($, approvals)).find(one => one.kind === 'deploy' && one.status === 'approved' && one.planId === (currentPlan?.id ?? null))
      if (deploy === undefined) return reply('REFUSED: "deployed" needs a deploy the owner approved (mcp__director__request_approval, kind "deploy"). Until then it is a draft or verified.')
    }
    const list = await read($, deliverables)
    const existing = list.find(one => one.planId === (currentPlan?.id ?? null) && sameName(one.title, title))
    const now = await $.clock.now()
    const entry: Deliverable = {
      id: existing?.id ?? nextId('O', list.map(one => one.id)),
      planId: currentPlan?.id ?? null,
      title: title.slice(0, 160),
      kind: deliverableKindOf(input['kind']),
      location: location.slice(0, 300),
      status,
      evidence: proof.slice(0, 400),
      by: card?.name ?? 'Director',
      at: now,
    }
    await update($, deliverables, items => (existing === undefined ? [...items, entry] : items.map(one => (one.id === entry.id ? entry : one))))
    await addLog($, status === 'draft' ? '📎' : '🏷', `${entry.by} registered ${entry.id} ${title.slice(0, 60)} as ${status}`, status === 'draft' ? 'info' : 'good')
    void saveState($)
    void saveMemory($)

    return reply(`${existing === undefined ? 'Registered' : 'Updated'} ${entry.id} (${status}).`)
  })

  // --- questions and status

  on('tool.call', { tool: 'mcp__director__ask_up' }, async ($, e) => {
    const input = inputOf(e)
    const all = await read($, agents)
    const card = e.agentId === undefined ? undefined : all[e.agentId]
    if (card === undefined || card.role !== 'lead') return reply('Only Team Leads ask the Director. Workers put questions in their report.')
    const id = nextId('Q', (await read($, questions)).map(one => one.id))
    const now = await $.clock.now()
    const kind = str(input['kind']) === 'escalation' ? 'escalation' : 'question'
    const question: Question = {
      id,
      fromId: card.id,
      fromName: `Lead ${card.name}`,
      to: 'director',
      kind,
      text: str(input['question']),
      isBlocking: bool(input['isBlocking']),
      askedAt: now,
      answer: null,
      answeredAt: null,
    }
    await update($, questions, list => [...list, question])
    await addLog($, kind === 'escalation' ? '⬆' : '❓', `${question.fromName} ${kind === 'escalation' ? 'escalated' : 'asked'} ${id}: ${question.text.slice(0, 100)}`, kind === 'escalation' ? 'warn' : 'info')
    if (kind === 'escalation') void notify($, `Escalation from ${question.fromName}: ${question.text.slice(0, 120)}`)
    const context = str(input['context'])
    await toInbox(
      $,
      [
        `${id} ${kind.toUpperCase()} from ${question.fromName}${question.isBlocking ? ' (BLOCKING)' : ''}: ${question.text}`,
        context === '' ? '' : `Context: ${context}`,
        'Answer with mcp__director__answer only if the plan, the code or the owner\'s earlier answers settle it; otherwise ask the owner (batch with other open questions).',
      ]
        .filter(line => line !== '')
        .join('\n'),
    )

    return reply(`Queued as ${id}. Keep going with work that does not depend on it; the answer will arrive as a message.`)
  })

  on('tool.call', { tool: 'mcp__director__answer' }, async ($, e) => {
    if (e.agentId !== undefined) return reply('Only the Director answers queued questions.')
    const input = inputOf(e)
    const id = str(input['id']).trim().toUpperCase()
    const text = str(input['answer'])
    const list = await read($, questions)
    const question = list.find(one => one.id === id)
    if (question === undefined) return reply(`No question ${id}.`)
    const now = await $.clock.now()
    await update($, questions, all => all.map(one => (one.id === id ? { ...one, answer: text, answeredAt: now } : one)))
    await addLog($, '↳', `Director answered ${id}`, 'good')
    if (question.fromId === null) return reply(`${id} marked answered.`)
    if (await tell($, question.fromId, `[Director] Answer to ${id} ("${question.text.slice(0, 80)}"): ${text}`)) {
      return reply(`${id} answered and delivered to ${question.fromName}.`)
    }

    return reply(`${id} recorded, but the message could not be delivered automatically. Send it with SendMessage to ${question.fromName.replace('Lead ', '')}.`)
  })

  on('tool.call', { tool: 'mcp__director__status' }, async ($, e) => {
    const role = await roleOf($, e.agentId)
    if (role !== 'director' && role !== 'lead') return reply('Only the Director and leads read the team status.')

    return reply(statusText(await snapshot($), await $.clock.now()))
  })

  on('tool.call', { tool: 'mcp__director__pause_area' }, async ($, e) => {
    if (e.agentId !== undefined) return reply('Only the Director pauses areas.')
    const input = inputOf(e)
    const name = str(input['lead'])
    const reason = str(input['reason'])
    const all = await read($, agents)
    const lead = Object.values(all).find(card => card.role === 'lead' && sameName(card.name, name))
    if (lead === undefined) return reply(`No lead named ${name}.`)
    const team = Object.values(all).filter(card => card.id === lead.id || card.parentId === lead.id)
    for (const card of team) {
      if (card.status === 'done' || card.status === 'failed') continue
      await patchCard($, card.id, one => ({ ...one, status: 'paused' }))
      void tell($, card.id, `[Director] PAUSE (${reason}). Stop after your current step, file mcp__director__report with your progress, and wait for new instructions.`)
    }
    await addLog($, '⏸', `Area ${lead.name} paused: ${reason}`, 'warn')

    return reply(`Area ${lead.name} paused (${team.length} agents). Other areas keep going. Re-plan, get approval with plan_submit, then resume_area.`)
  })

  on('tool.call', { tool: 'mcp__director__resume_area' }, async ($, e) => {
    if (e.agentId !== undefined) return reply('Only the Director resumes areas.')
    const currentPlan = await read($, plan)
    if (currentPlan === null || currentPlan.approvedAt === null) return reply('The re-plan is not approved yet. Submit it with mcp__director__plan_submit first.')
    const input = inputOf(e)
    const name = str(input['lead'])
    const instructions = str(input['instructions'])
    const all = await read($, agents)
    const lead = Object.values(all).find(card => card.role === 'lead' && sameName(card.name, name))
    if (lead === undefined) return reply(`No lead named ${name}.`)
    for (const card of Object.values(all)) {
      if ((card.id === lead.id || card.parentId === lead.id) && card.status === 'paused') {
        await patchCard($, card.id, one => ({ ...one, status: card.id === lead.id ? 'running' : 'done' }))
      }
    }
    await addLog($, '▶', `Area ${lead.name} resumed`, 'good')
    if (await tell($, lead.id, `[Director] RESUME with these approved changes: ${instructions}`)) return reply(`Area ${lead.name} resumed with the new instructions.`)

    return reply(
      `Marked resumed, but the lead could not be reached automatically. Start it again: Agent(subagent_type "director:lead", description "${lead.name}", run_in_background true) with the new instructions as the prompt.`,
    )
  })

  // --- delivery

  on('tool.call', { tool: 'mcp__director__deliver' }, async ($, e) => {
    if (e.agentId !== undefined) return reply('Only the Director delivers.')
    const input = inputOf(e)
    const currentPlan = await read($, plan)
    if (currentPlan === null || currentPlan.approvedAt === null) return reply('There is no approved plan to deliver.')
    const cards = Object.values(await read($, agents))
    const latest = (role: Role): Report[] => cards.filter(card => card.role === role).flatMap(card => card.reports.slice(-1))
    const securityReports = latest('security')
    const severe = securityReports.flatMap(report => report.findings).filter(finding => finding.severity === 'critical' || finding.severity === 'high')
    if (severe.length > 0) {
      return reply(`BLOCKED: open critical/high security findings: ${severe.map(finding => `${finding.severity} — ${finding.title} (${finding.where})`).join('; ')}. Send them back to fix, run the security worker again, then deliver.`)
    }
    if (currentPlan.security.isNeeded && securityReports.length === 0) {
      return reply('BLOCKED: the plan includes a security review, but no security worker has reported. Run it (role "security"), then deliver.')
    }
    const edits = cards.reduce((sum, card) => sum + card.edits, 0)
    if (edits > 0 && latest('checker').length === 0) {
      return reply(`BLOCKED: ${edits} file changes were made but no reviewer has reported. Run a reviewer (role "checker") on the changes, then deliver.`)
    }
    const filed = Array.isArray(input['checks']) ? input['checks'].length : 0
    const items = currentPlan.definitionOfDone
    if (filed !== items.length) {
      return reply(`Give exactly one check per definition-of-done item, in order (${items.length} items, ${filed} given): ${items.map((item, index) => `${index + 1}. ${item}`).join(' ')}`)
    }
    const checks = checksOf(input['checks'], items)
    const unproven = checks.findIndex(check => check.status === 'verified' && check.evidence === '')
    if (unproven !== -1) {
      return reply(`Item ${unproven + 1} is marked verified with no evidence. Give the command and result, file or report that shows it, or mark it partial or untested.`)
    }
    const failed = checks.filter(check => check.status === 'failed')
    if (failed.length > 0) {
      return reply(`BLOCKED: failed definition-of-done items: ${failed.map(check => check.item).join('; ')}. Send them back to the right worker, verify again, then deliver.`)
    }
    const shaky = checks.filter(check => check.status !== 'verified')
    const verifiedLine = `${checks.length - shaky.length}/${checks.length} verified${shaky.length === 0 ? '' : ` — NOT verified: ${shaky.map(check => `${check.item} (${check.status})`).join('; ')}`}`
    const summary = str(input['summary'])
    const security = str(input['security'])
    const risks = strings(input['risks'])
    const before = (await read($, mode)).phase
    await update($, pendingDelivery, () => ({ summary, checks: input['checks'], security, risks }))
    await saveState($)
    await update($, mode, (value): Mode => ({ ...value, phase: 'awaiting-final' }))
    void notify($, `Task ready for your approval: ${currentPlan.title}`)
    const spent = await read($, meter)
    let choice: string
    ownAsks += 1
    try {
      choice = await $.ui.ask(
        `Approve the final result of "${currentPlan.title}"? ${summary.slice(0, 450)} — Checks: ${verifiedLine.slice(0, 300)} — Security: ${security.slice(0, 180)}${risks.length > 0 ? ` — Risks: ${risks.join('; ').slice(0, 180)}` : ''} — Cost: ${spent.tokens} tokens, ≈${usd(spent.costUsd)} API-equivalent.`,
        { header: 'Deliver', options: ['Approve', 'Changes needed'] },
      )
    } catch {
      await update($, mode, (value): Mode => ({ ...value, phase: before }))

      return reply('The owner closed the picker without deciding. Ask them what they want.')
    } finally {
      ownAsks -= 1
    }
    await update($, pendingDelivery, () => null)
    if (choice !== 'Approve') {
      await update($, mode, (value): Mode => ({ ...value, phase: 'executing' }))
      await saveState($)
      await addLog($, '✎', 'Owner asked for changes before delivery')

      return reply(`NOT APPROVED. The owner wants changes${choice === 'Changes needed' ? '' : `: "${choice}"`}. Clarify, route the changes to the right worker, verify again and deliver again.`)
    }
    const at = await $.clock.now()
    await update($, plan, value => (value === null ? value : { ...value, finalApprovedAt: at }))
    await update($, mode, (value): Mode => ({ ...value, phase: 'delivered' }))
    const snap = await snapshot($)
    const ofPlan = <T extends { planId: string | null }>(entries: readonly T[]) => entries.filter(entry => entry.planId === currentPlan.id)
    let path: string | null = null
    try {
      const root = await projectRoot($)
      const day = new Date(at).toISOString().slice(0, 10)
      const target = `${root}/.director/reports/${day}-${slugOf(currentPlan.title)}.md`
      await $.fs.write(
        target,
        reportText({
          plan: snap.plan ?? currentPlan,
          day,
          summary,
          checks,
          security,
          findings: securityReports.flatMap(report => report.findings),
          risks,
          agents: Object.values(snap.agents),
          questions: snap.questions,
          evidence: ofPlan(snap.evidence),
          decisions: ofPlan(snap.decisions),
          deliverables: ofPlan(snap.deliverables),
          approvals: ofPlan(snap.approvals),
          tokens: snap.meter.tokens,
          costUsd: snap.meter.costUsd,
        }),
      )
      path = target
    } catch (error) {
      $.ui.log(`director: could not write the report (${String(error)})`, { to: 'debug' })
    }
    await addLog($, '🏆', `"${currentPlan.title}" delivered and approved`, 'good')
    void notify($, `Delivered: ${currentPlan.title}`)
    await saveState($)
    await saveMemory($, summary)
    const hasTrees = currentPlan.leads.some(lead => lead.branch !== null)

    return reply(
      `APPROVED by the owner.${path === null ? '' : ` Report saved to ${path}.`} ${hasTrees ? 'Now call mcp__director__merge, then commit the report and push.' : 'No worktrees to merge; commit and push now.'}`,
    )
  })

  on('tool.call', { tool: 'mcp__director__merge' }, async ($, e) => {
    if (e.agentId !== undefined) return reply('Only the Director merges.')
    const currentPlan = await read($, plan)
    if (currentPlan === null || currentPlan.finalApprovedAt === null) return reply('Merging is allowed only after the owner approves the final result (mcp__director__deliver).')
    const root = await projectRoot($)
    const lines: string[] = []
    for (const lead of currentPlan.leads) {
      if (lead.branch === null || lead.cwd === null) continue
      const status = await git($, ['status', '--porcelain'], lead.cwd)
      if (status.stdout.trim() !== '') {
        await git($, ['add', '-A'], lead.cwd)
        const committed = await git($, ['commit', '-m', `director(${currentPlan.id}): ${lead.name} — ${lead.area}`.slice(0, 200)], lead.cwd)
        if (committed.exitCode !== 0) {
          lines.push(`✗ ${lead.name}: commit failed: ${committed.stderr.trim().slice(0, 200)}`)
          continue
        }
      }
      const merged = await git($, ['merge', '--no-ff', lead.branch, '-m', `director: merge ${lead.name} (${currentPlan.title})`], root)
      if (merged.exitCode !== 0) {
        await git($, ['merge', '--abort'], root)
        const why = `${merged.stdout} ${merged.stderr}`.replace(/\s+/g, ' ').trim().slice(0, 240)
        lines.push(
          `✗ ${lead.name}: merge failed and was aborted (${why}). If it is a conflict, have the lead resolve it in its worktree; if your project has uncommitted changes, ask the owner to commit them. Then merge again.`,
        )
        continue
      }
      await git($, ['worktree', 'remove', lead.cwd], root)
      lines.push(`✓ ${lead.name}: merged ${lead.branch}`)
    }
    await addLog($, '⎇', `Merged: ${lines.join(' · ').slice(0, 200)}`, lines.some(line => line.startsWith('✗')) ? 'warn' : 'good')

    return reply(`${lines.length === 0 ? 'Nothing to merge.' : lines.join('\n')}\nNow commit anything left (the report and .director/project.json) and push.`)
  })

  // --- drawing

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const current = await read($, mode)
    if (!current.isOn || e.props.hasSurvey) return next(e)
    const snap = await snapshot($)
    const kit = $.ui.resolve(e)

    return drawHud(kit, snap, await $.clock.now(), actionsFor($))
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const snap = await snapshot($)
    const current = await read($, view)
    const els = $.ui.resolve(e)
    const kit = {
      Box: els.Box,
      Text: els.Text,
      Button: els.Button,
      Input: 'Input' in els ? els.Input : undefined,
      Svg: 'Svg' in els ? els.Svg : undefined,
    }

    return drawPane(kit, snap, current.tab, current.expanded, await $.clock.now(), actionsFor($), await read($, settings))
  })
}
