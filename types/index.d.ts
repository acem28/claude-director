// The Director mod's type contract: every value it keeps in $.state.

export type Role = 'director' | 'lead' | 'worker' | 'checker' | 'security' | 'researcher' | 'other'

// How much team a task gets. Questions and small writing are answered by
// the Director directly and never reach a plan.
export type Scale = 'solo' | 'team'

export type Phase =
  | 'idle'
  | 'research'
  | 'awaiting-approval'
  | 'executing'
  | 'verifying'
  | 'awaiting-final'
  | 'delivered'

export type ModelAlias = 'haiku' | 'sonnet' | 'opus' | 'fable'

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

// How the Director itself runs and talks, picked with the dashboard buttons
// and kept across sessions.
export type DirectorSettings = {
  model: ModelAlias
  effort: Effort
  style: 'adhd' | 'normal'
}

export type Grants = {
  skills: string[]
  connectors: string[]
  agents: string[]
  isWebAllowed: boolean
}

export type PlanLead = {
  name: string
  area: string
  model: ModelAlias
  modelReason: string
  grants: Grants
  branch: string | null
  cwd: string | null
}

// The Director's challenge to its own plan, shown to the owner before approval.
export type Challenge = {
  objection: string
  alternatives: string[]
  approach: 'full' | 'prototype-first'
}

// The five kinds of knowledge the truth protocol keeps apart.
export type Knowledge = 'verified' | 'inference' | 'assumption' | 'hypothesis' | 'unknown'

// Something the plan cannot work without (an API, a data source, a licence).
export type Dependency = { name: string; status: 'verified' | 'unverified'; evidence: string }

export type Range = { low: number; high: number }

export type ExternalCost = { item: string; amount: string; status: 'confirmed' | 'estimate' | 'unknown' }

export type Estimate = {
  tokens: Range
  minutes: Range
  external: ExternalCost[]
  confidence: 'high' | 'medium' | 'low'
  basis: string
}

export type Plan = {
  id: string
  version: number
  title: string
  goal: string
  scale: Scale
  challenge: Challenge
  dependencies: Dependency[]
  estimate: Estimate | null
  definitionOfDone: string[]
  leads: PlanLead[]
  // A solo plan's grants, for the work orders the Director registers itself.
  grants: Grants
  checkerModel: ModelAlias
  security: { isNeeded: boolean; model: ModelAlias; reason: string }
  // Dollars since approval; budgetTokens (old plans) counts effective tokens since approval.
  budgetUsd: number | null
  budgetTokens: number | null
  summary: string
  approvedAt: number | null
  finalApprovedAt: number | null
  baseBranch: string | null
}

// How a definition-of-done item was checked before delivery.
export type CheckStatus = 'verified' | 'partial' | 'failed' | 'untested'

export type Check = { item: string; status: CheckStatus; evidence: string }

export type TaskStatus = 'todo' | 'doing' | 'done' | 'blocked'

export type WorkTask = { text: string; status: TaskStatus; note: string }

export type AgentStatus = 'running' | 'stalled' | 'paused' | 'done' | 'failed'

export type Finding = {
  severity: 'critical' | 'high' | 'medium' | 'low'
  title: string
  where: string
  fix: string
}

export type Report = {
  status: 'done' | 'partial' | 'blocked'
  summary: string
  evidence: string[]
  openQuestions: string[]
  // Low-impact design choices only; high-impact ones are refused as questions.
  assumptions: string[]
  findings: Finding[]
  at: number
}

export type AgentCard = {
  id: string
  name: string
  role: Role
  parentId: string | null
  leadName: string | null
  model: string
  modelReason: string
  status: AgentStatus
  tasks: WorkTask[]
  grants: Grants
  cwd: string | null
  startedAt: number
  endedAt: number | null
  lastActivityAt: number
  tokensIn: number
  tokensOut: number
  costUsd: number
  contextTokens: number
  lastAction: string
  trail: string[]
  recentCalls: string[]
  reports: Report[]
  hasCheckIn: boolean
  callStartedAt: number | null
  // Files this agent changed, and the corrections its lead sent it.
  edits: number
  corrections: number
}

export type Question = {
  id: string
  fromId: string | null
  fromName: string
  to: 'director' | 'owner'
  kind: 'question' | 'escalation'
  text: string
  isBlocking: boolean
  askedAt: number
  answer: string | null
  answeredAt: number | null
}

// One entry of the evidence ledger.
export type Evidence = {
  id: string
  planId: string | null
  claim: string
  kind: Knowledge
  source: string
  impact: 'high' | 'low'
  by: string
  at: number
  supersededBy: string | null
}

export type DecisionOption = { name: string; tradeoff: string }

export type Decision = {
  id: string
  planId: string | null
  question: string
  options: DecisionOption[]
  chosen: string
  reasons: string
  evidence: string[]
  risks: string[]
  by: string
  at: number
  status: 'decided' | 'awaiting-owner' | 'owner-approved' | 'owner-rejected'
  supersedes: string | null
  supersededBy: string | null
}

export type ApprovalKind = 'install' | 'network' | 'delete' | 'external' | 'spend' | 'deploy' | 'scope' | 'sensitive' | 'outside' | 'other'

// An action that needs the owner. Approved, it is a one-time permit for the
// exact call it names, used by the agent that asked.
export type Approval = {
  id: string
  planId: string | null
  kind: ApprovalKind
  what: string
  why: string
  cost: string
  risk: string
  tool: string
  exact: string
  fromId: string | null
  fromName: string
  status: 'pending' | 'approved' | 'rejected'
  isUsed: boolean
  askedAt: number
  decidedAt: number | null
  note: string
}

export type PeerKind = 'question' | 'answer' | 'handoff' | 'contract' | 'finding' | 'defect' | 'update'

export type PeerMessage = {
  at: number
  fromId: string | null
  fromName: string
  toName: string
  kind: PeerKind
  body: string
  evidence: string
  confidence: 'high' | 'medium' | 'low' | null
}

export type DeliverableKind = 'code' | 'design' | 'research' | 'document' | 'data' | 'deployment' | 'other'

export type Deliverable = {
  id: string
  planId: string | null
  title: string
  kind: DeliverableKind
  location: string
  status: 'draft' | 'verified' | 'deployed'
  evidence: string
  by: string
  at: number
}

export type LogTone = 'info' | 'good' | 'warn' | 'bad'

export type LogEntry = { at: number; icon: string; text: string; tone: LogTone }

export type Assignment = {
  label: string
  // A lead's agent id, or "director" for a solo plan's work orders.
  leadId: string
  role: Role
  model: ModelAlias
  modelReason: string
  tasks: string[]
  grants: Grants
  agentType: string
}

export type Mode = {
  isOn: boolean
  phase: Phase
  pausedReason: string | null
  isProtocolSent: boolean
  taskStartedAt: number | null
}

export type Meter = {
  tokens: number
  costUsd: number
  rateLimitPct: number | null
  directorTokens: number
  directorContext: number
  // New input + cache writes + output (no cached re-reads); tokens is the total.
  effectiveTokens: number
  // The meter when the plan was first approved: spending counts from there.
  baseline: { costUsd: number; tokens: number; effectiveTokens: number } | null
}

export type Tab = 'overview' | 'strategy' | 'agents' | 'execution' | 'approvals' | 'costs' | 'deliverables'

export type View = { tab: Tab; expanded: string[] }

declare module 'claude-code' {
  interface PluginState {
    director: {
      mode: Mode
      plan: Plan | null
      agents: Record<string, AgentCard>
      questions: Question[]
      log: LogEntry[]
      meter: Meter
      view: View
      assignments: Assignment[]
      inbox: string[]
      evidence: Evidence[]
      decisions: Decision[]
      approvals: Approval[]
      messages: PeerMessage[]
      deliverables: Deliverable[]
      agentTypes: string[]
      pendingDelivery: Record<string, unknown> | null
      settings: DirectorSettings
    }
  }
}
