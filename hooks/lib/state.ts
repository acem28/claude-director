import type {
  AgentCard,
  Approval,
  Assignment,
  Decision,
  Deliverable,
  Evidence,
  Grants,
  LogEntry,
  Meter,
  Mode,
  PeerMessage,
  Plan,
  Question,
  Role,
} from '../../types'

export const LOG_LIMIT = 300
const TRAIL_LIMIT = 12
const CALLS_LIMIT = 8

export function newCard(args: {
  id: string
  name: string
  role: Role
  parentId: string | null
  leadName: string | null
  model: string
  modelReason: string
  tasks: string[]
  grants: Grants
  cwd: string | null
  now: number
}): AgentCard {
  return {
    id: args.id,
    name: args.name,
    role: args.role,
    parentId: args.parentId,
    leadName: args.leadName,
    model: args.model,
    modelReason: args.modelReason,
    status: 'running',
    tasks: args.tasks.map(text => ({ text, status: 'todo', note: '' })),
    grants: args.grants,
    cwd: args.cwd,
    startedAt: args.now,
    endedAt: null,
    lastActivityAt: args.now,
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
    contextTokens: 0,
    lastAction: 'starting',
    trail: [],
    recentCalls: [],
    reports: [],
    hasCheckIn: false,
    callStartedAt: null,
    edits: 0,
    corrections: 0,
  }
}

export function withTrail(card: AgentCard, line: string): AgentCard {
  const clean = line.replace(/\s+/g, ' ').trim()
  if (clean === '') return card

  return { ...card, trail: [...card.trail, clean.slice(0, 240)].slice(-TRAIL_LIMIT) }
}

export function withCall(card: AgentCard, signature: string, action: string, now: number): AgentCard {
  return {
    ...card,
    lastAction: action,
    lastActivityAt: now,
    recentCalls: [...card.recentCalls, signature].slice(-CALLS_LIMIT),
    status: card.status === 'stalled' ? 'running' : card.status,
  }
}

// True when the agent's last 4 tool calls are the same call.
export function isLooping(card: AgentCard): boolean {
  const last = card.recentCalls.slice(-4)

  return last.length === 4 && last.every(call => call === last[0])
}

export type Snapshot = {
  mode: Mode
  plan: Plan | null
  agents: Record<string, AgentCard>
  questions: Question[]
  log: LogEntry[]
  meter: Meter
  assignments: Assignment[]
  evidence: Evidence[]
  decisions: Decision[]
  approvals: Approval[]
  messages: PeerMessage[]
  deliverables: Deliverable[]
  pendingDelivery?: Record<string, unknown> | null
}

export const MESSAGE_LIMIT = 200
