import type { AgentCard, AgentStatus, Phase, TaskStatus } from '../../types'
import { CONTEXT_WINDOW, spentSince } from './policy'
import type { Snapshot } from './state'

export function tokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 1_000) return `${Math.round(count / 1_000)}k`

  return String(count)
}

export function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const rest = seconds % 60
  if (hours > 0) return `${hours}h${String(minutes).padStart(2, '0')}`

  return `${minutes}m${String(rest).padStart(2, '0')}`
}

export function bar(fraction: number, width = 10): string {
  const filled = Math.round(Math.min(1, Math.max(0, fraction)) * width)

  return '▰'.repeat(filled) + '▱'.repeat(width - filled)
}

export function percent(fraction: number): string {
  return `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`
}

export function contextFraction(card: AgentCard): number {
  return card.contextTokens / CONTEXT_WINDOW
}

export const PHASE_LABEL: Record<Phase, string> = {
  idle: 'ready',
  research: 'researching',
  'awaiting-approval': 'awaiting your approval',
  executing: 'executing',
  verifying: 'verifying',
  'awaiting-final': 'awaiting final approval',
  delivered: 'delivered',
}

// The founder-facing stages of the cycle, and where each phase sits on them.
export const STAGES = ['Understand', 'Research', 'Plan', 'Execute', 'Verify', 'Deliver'] as const

export function stageIndex(phase: Phase, hasPlan: boolean): number {
  if (phase === 'idle') return hasPlan ? 5 : 0
  if (phase === 'research') return 1
  if (phase === 'awaiting-approval') return 2
  if (phase === 'executing') return 3
  if (phase === 'verifying') return 4

  return 5
}

export function usd(amount: number): string {
  if (amount > 0 && amount < 0.01) return '<$0.01'

  return `$${amount.toFixed(2)}`
}

export function range(low: number, high: number, unit: (n: number) => string): string {
  return low === high ? unit(low) : `${unit(low)}–${unit(high)}`
}

export const STATUS_ICON: Record<AgentStatus, string> = {
  running: '⟳',
  stalled: '⚠',
  paused: '⏸',
  done: '✓',
  failed: '✗',
}

export const TASK_ICON: Record<TaskStatus, string> = {
  todo: '·',
  doing: '⟳',
  done: '✓',
  blocked: '⚠',
}

export function taskProgress(card: AgentCard): { done: number; total: number } {
  return { done: card.tasks.filter(task => task.status === 'done').length, total: card.tasks.length }
}

export function currentTask(card: AgentCard): string | null {
  const index = card.tasks.findIndex(task => task.status === 'doing')
  const open = index === -1 ? card.tasks.findIndex(task => task.status === 'todo') : index
  const task = card.tasks[open]

  return task === undefined ? null : `Task ${open + 1}: ${task.text}`
}

// Overall progress: finished tasks over all tasks of every work order.
export function overall(snap: Snapshot): number {
  let done = 0
  let total = 0
  for (const card of Object.values(snap.agents)) {
    done += card.tasks.filter(task => task.status === 'done').length
    total += card.tasks.length
  }
  if (snap.mode.phase === 'delivered') return 1

  return total === 0 ? 0 : done / total
}

export function teamCounts(snap: Snapshot): { leads: number; workers: number; active: number } {
  const cards = Object.values(snap.agents)

  return {
    leads: cards.filter(card => card.role === 'lead').length,
    workers: cards.filter(card => card.role !== 'lead' && card.role !== 'director').length,
    active: cards.filter(card => card.status === 'running' || card.status === 'stalled').length,
  }
}

export function openQuestions(snap: Snapshot): number {
  return snap.questions.filter(question => question.answer === null).length
}

export function pendingApprovals(snap: Snapshot): number {
  return snap.approvals.filter(approval => approval.status === 'pending').length
}

// Items the owner has to act on: pending approvals plus questions to them.
export function needsOwner(snap: Snapshot): number {
  return pendingApprovals(snap) + snap.questions.filter(question => question.answer === null && question.to === 'owner').length
}

export function activeAgents(snap: Snapshot): number {
  return Object.values(snap.agents).filter(card => card.status === 'running' || card.status === 'stalled').length
}

// The status tool's text: what the Director reads to answer the owner.
export function statusText(snap: Snapshot, now: number): string {
  const lines: string[] = []
  const { mode, plan, meter } = snap
  const spent = spentSince(meter)
  lines.push(`Director mode: ${mode.isOn ? 'ON' : 'off'} · phase: ${PHASE_LABEL[mode.phase]}${mode.pausedReason ? ` · PAUSED (${mode.pausedReason})` : ''}`)
  lines.push(
    `Progress: ${percent(overall(snap))} · ${plan?.budgetUsd ? `${usd(spent.costUsd)} of ${usd(plan.budgetUsd)} budget since approval` : `≈${usd(spent.costUsd)} API-equivalent since approval`} · effective tokens: ${tokens(spent.effectiveTokens)}${plan?.budgetTokens ? ` of ${tokens(plan.budgetTokens)} budget` : ''} (total counted: ${tokens(meter.tokens)}) · usage limit: ${meter.rateLimitPct === null ? 'unknown' : `${meter.rateLimitPct}%`}`,
  )
  if (plan !== null) lines.push(`Plan: ${plan.title} (${plan.scale}, v${plan.version}) — ${plan.approvedAt === null ? 'not approved' : 'approved'}`)
  const cards = Object.values(snap.agents)
  if (cards.length === 0) lines.push('Team: none started.')
  for (const card of cards) {
    const { done, total } = taskProgress(card)
    const indent = card.role === 'lead' ? '' : '  '
    lines.push(
      `${indent}${STATUS_ICON[card.status]} ${card.role.toUpperCase()} ${card.name} (${card.model}) ${card.status}` +
        `${total > 0 ? ` · ${done}/${total} tasks` : ''} · ${duration((card.endedAt ?? now) - card.startedAt)} · ${tokens(card.tokensIn + card.tokensOut)} tok` +
        ` · last: ${card.lastAction}`,
    )
    const current = currentTask(card)
    if (current !== null && card.status !== 'done') lines.push(`${indent}    now: ${current}`)
    const report = card.reports.at(-1)
    if (report !== undefined) lines.push(`${indent}    report: ${report.status} — ${report.summary.slice(0, 200)}`)
  }
  const pending = snap.questions.filter(question => question.answer === null)
  for (const question of pending) {
    lines.push(`? ${question.id} [${question.kind}${question.isBlocking ? ', blocking' : ''}] from ${question.fromName} to ${question.to}: ${question.text}`)
  }
  for (const approval of snap.approvals.filter(one => one.status === 'pending')) {
    lines.push(`⚑ ${approval.id} awaiting the owner [${approval.kind}] from ${approval.fromName}: ${approval.what}`)
  }
  const shaky = snap.evidence.filter(one => one.impact === 'high' && one.kind !== 'verified' && one.supersededBy === null)
  for (const one of shaky.slice(-8)) lines.push(`~ ${one.id} [${one.kind}] ${one.claim}`)

  return lines.join('\n')
}

type ToolLine = { name: string; mcp: boolean }
type CommandLine = { name: string; description: string; source: string; plugin?: string }

// The capability inventory the Director reads before planning: only what the
// engine reports as installed in this session.
export function capabilitiesText(
  tools: readonly ToolLine[],
  commands: readonly CommandLine[],
  agentTypes: readonly string[],
  prices: string,
  filter: string,
): string {
  const word = filter.trim().toLowerCase()
  const keep = (text: string) => word === '' || text.toLowerCase().includes(word)
  const builtIn = tools.filter(tool => !tool.mcp && keep(tool.name)).map(tool => tool.name)
  const servers = new Map<string, string[]>()
  for (const tool of tools) {
    if (!tool.mcp || !keep(tool.name)) continue
    const server = /^mcp__(.+?)__/.exec(tool.name)?.[1] ?? 'other'
    servers.set(server, [...(servers.get(server) ?? []), tool.name.replace(/^mcp__.+?__/, '')])
  }
  const skills = commands.filter(command => command.source !== 'builtin' && keep(`${command.name} ${command.description}`))
  const agents = agentTypes.filter(keep)
  const lines = [
    `CAPABILITIES installed in this session${word === '' ? '' : ` matching "${word}"`} (from the engine; nothing here is assumed):`,
    `Built-in tools (${builtIn.length}): ${builtIn.join(', ') || 'none'}`,
    `MCP connectors (${servers.size}):`,
    ...[...servers.entries()].map(([server, names]) => `- ${server} (${names.length} tools): ${names.slice(0, 12).join(', ')}${names.length > 12 ? ', …' : ''}`),
    `Skills and plugin commands (${skills.length}):`,
    ...skills.slice(0, 120).map(command => `- /${command.name}${command.plugin ? ` [${command.plugin}]` : ''}: ${command.description.replace(/\s+/g, ' ').slice(0, 110)}`),
    `Agent types offered so far (${agents.length}): ${agents.join(', ') || 'none seen yet'}`,
    `Models: ${prices}`,
    'A connector that failed to connect, or a skill not listed here, is not available: say so rather than planning on it.',
  ]

  return lines.join('\n').slice(0, 14_000)
}
