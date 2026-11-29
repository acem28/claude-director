import type { AgentCard, Approval, Check, Decision, Deliverable, Evidence, Finding, Knowledge, Plan, Question } from '../../types'
import { PRICES_AS_OF } from './policy'

// The next id in a ledger: one past the highest number used, so ids are never
// reused when older entries are cleared.
export function nextId(prefix: string, ids: readonly string[]): string {
  const highest = Math.max(0, ...ids.map(id => (id.startsWith(prefix) ? Number(id.slice(prefix.length)) || 0 : 0)))

  return `${prefix}${highest + 1}`
}

export const KNOWLEDGE_LABEL: Record<Knowledge, string> = {
  verified: 'Verified',
  inference: 'Inference',
  assumption: 'Assumption',
  hypothesis: 'Hypothesis',
  unknown: 'Unknown',
}

export const KNOWLEDGE_ICON: Record<Knowledge, string> = {
  verified: '✓',
  inference: '≈',
  assumption: '◌',
  hypothesis: '◇',
  unknown: '?',
}

// A finished or abandoned task, kept in the project's memory.
export type TaskRecord = {
  planId: string
  title: string
  goal: string
  scale: string
  approvedAt: number | null
  deliveredAt: number | null
  summary: string
}

// What the project remembers across sessions: .director/project.json.
export type ProjectMemory = {
  version: 1
  updatedAt: number
  tasks: TaskRecord[]
  evidence: Evidence[]
  decisions: Decision[]
  deliverables: Deliverable[]
  approvals: Approval[]
}

export function emptyMemory(): ProjectMemory {
  return { version: 1, updatedAt: 0, tasks: [], evidence: [], decisions: [], deliverables: [], approvals: [] }
}

export function parseMemory(text: string): ProjectMemory {
  try {
    const raw = JSON.parse(text) as Partial<ProjectMemory>
    if (raw.version !== 1) return emptyMemory()

    return {
      version: 1,
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
      tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
      evidence: Array.isArray(raw.evidence) ? raw.evidence : [],
      decisions: Array.isArray(raw.decisions) ? raw.decisions : [],
      deliverables: Array.isArray(raw.deliverables) ? raw.deliverables : [],
      approvals: Array.isArray(raw.approvals) ? raw.approvals : [],
    }
  } catch {
    return emptyMemory()
  }
}

function day(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

// The project memory the Director reads when Director mode turns on: what was
// decided and found before, dated, with what is still unverified marked so.
export function memoryContext(memory: ProjectMemory): string {
  if (memory.tasks.length === 0 && memory.evidence.length === 0 && memory.decisions.length === 0) return ''
  const live = <T extends { supersededBy: string | null }>(items: readonly T[]) => items.filter(item => item.supersededBy === null)
  const lines = [
    'PROJECT MEMORY (.director/project.json). Earlier work on this project; dated, and possibly outdated: re-check anything a new decision depends on.',
  ]
  if (memory.tasks.length > 0) {
    lines.push('Tasks:')
    for (const task of memory.tasks.slice(-8)) {
      lines.push(`- ${task.title} (${task.scale}) — ${task.deliveredAt === null ? 'not delivered' : `delivered ${day(task.deliveredAt)}`}: ${task.summary.slice(0, 200)}`)
    }
  }
  const decisions = live(memory.decisions).slice(-10)
  if (decisions.length > 0) {
    lines.push('Decisions:')
    for (const one of decisions) lines.push(`- ${one.id} ${day(one.at)}: ${one.question} → ${one.chosen} (${one.status})`)
  }
  const evidence = live(memory.evidence).filter(one => one.impact === 'high').slice(-15)
  if (evidence.length > 0) {
    lines.push('Key evidence:')
    for (const one of evidence) lines.push(`- ${one.id} [${KNOWLEDGE_LABEL[one.kind]}] ${day(one.at)}: ${one.claim}${one.source === '' ? '' : ` (source: ${one.source.slice(0, 120)})`}`)
  }
  const outputs = memory.deliverables.slice(-10)
  if (outputs.length > 0) {
    lines.push('Deliverables:')
    for (const one of outputs) lines.push(`- ${one.id} ${one.title} [${one.status}] at ${one.location}`)
  }

  return lines.join('\n')
}

// The human-readable report saved for every delivered task.
export function reportText(args: {
  plan: Plan
  day: string
  summary: string
  checks: Check[]
  security: string
  findings: Finding[]
  risks: string[]
  agents: AgentCard[]
  questions: Question[]
  evidence: Evidence[]
  decisions: Decision[]
  deliverables: Deliverable[]
  approvals: Approval[]
  tokens: number
  costUsd: number
}): string {
  const { plan } = args
  const icon: Record<Check['status'], string> = { verified: '✓', partial: '◐', failed: '✗', untested: '?' }
  const challenge = plan.challenge ?? { objection: '', alternatives: [], approach: 'full' }
  const estimate = plan.estimate
  const unverified = args.evidence.filter(one => one.kind !== 'verified' && one.impact === 'high' && one.supersededBy === null)

  return [
    `# ${plan.title}`,
    '',
    `Delivered ${args.day}. Goal: ${plan.goal}`,
    '',
    '## Result',
    args.summary,
    '',
    '## Challenge considered before approval',
    challenge.objection === '' ? '- none recorded' : `- Objection: ${challenge.objection}`,
    ...challenge.alternatives.map(option => `- Alternative: ${option}`),
    `- Approach chosen: ${challenge.approach}`,
    '',
    '## Definition of done',
    ...args.checks.map(check => `- ${icon[check.status]} ${check.status.toUpperCase()}: ${check.item}${check.evidence === '' ? '' : `\n  - Evidence: ${check.evidence}`}`),
    '',
    '## Deliverables',
    ...(args.deliverables.length === 0 ? ['- none registered'] : args.deliverables.map(one => `- ${one.id} ${one.title} — ${one.status.toUpperCase()} (${one.kind}) at ${one.location}${one.evidence === '' ? '' : `; evidence: ${one.evidence}`}`)),
    '',
    '## Security',
    args.security,
    ...(args.findings.length === 0 ? ['- no findings filed'] : args.findings.map(one => `- ${one.severity.toUpperCase()}: ${one.title}${one.where === '' ? '' : ` (${one.where})`}${one.fix === '' ? '' : ` — fix: ${one.fix}`}`)),
    '',
    '## Risks and what is not verified',
    ...(args.risks.length === 0 ? ['- no risks listed'] : args.risks.map(risk => `- ${risk}`)),
    ...unverified.map(one => `- ${one.id} [${KNOWLEDGE_LABEL[one.kind]}] ${one.claim}`),
    '',
    '## Decisions',
    ...(args.decisions.length === 0 ? ['- none recorded'] : args.decisions.map(one => `- ${one.id}: ${one.question} → **${one.chosen}** (${one.status}). ${one.reasons}`)),
    ...args.questions.filter(one => one.answer !== null).map(one => `- ${one.id} (${one.fromName} → ${one.to}): ${one.text} → ${one.answer}`),
    '',
    '## Approvals',
    ...(args.approvals.length === 0 ? ['- none requested'] : args.approvals.map(one => `- ${one.id} ${one.kind}: ${one.what} — ${one.status}${one.note === '' ? '' : ` (${one.note})`}`)),
    '',
    '## Team',
    ...args.agents.map(card => `- ${card.role} **${card.name}** (${card.model}) — ${card.status}, ${card.tokensIn + card.tokensOut} tokens${card.reports.at(-1) ? `: ${card.reports.at(-1)?.summary}` : ''}`),
    '',
    '## Cost',
    `- Tokens used: ${args.tokens}`,
    `- API-equivalent at list prices (${PRICES_AS_OF}, approximate): $${args.costUsd.toFixed(2)}`,
    estimate === null
      ? '- No estimate was given.'
      : `- Estimated beforehand: ${estimate.tokens.low}–${estimate.tokens.high} tokens, ${estimate.minutes.low}–${estimate.minutes.high} min (${estimate.confidence} confidence)`,
    ...(estimate?.external ?? []).map(one => `- External: ${one.item} — ${one.amount} (${one.status})`),
  ].join('\n')
}
