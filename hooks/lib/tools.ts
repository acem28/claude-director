import type { ToolSpec } from 'claude-code'

import type {
  ApprovalKind,
  Challenge,
  Check,
  CheckStatus,
  DecisionOption,
  DeliverableKind,
  Dependency,
  Estimate,
  Finding,
  Grants,
  Knowledge,
  ModelAlias,
  PeerKind,
  Range,
} from '../../types'
import { isModelAlias } from './policy'

const MODEL = { type: 'string', enum: ['haiku', 'sonnet', 'opus', 'fable'] }
const STRINGS = { type: 'array', items: { type: 'string' } }
const RANGE = {
  type: 'object',
  required: ['low', 'high'],
  properties: { low: { type: 'number', minimum: 0 }, high: { type: 'number', minimum: 0 } },
}

export const KNOWLEDGE: readonly Knowledge[] = ['verified', 'inference', 'assumption', 'hypothesis', 'unknown']
const APPROVAL_KINDS: readonly ApprovalKind[] = ['install', 'network', 'delete', 'external', 'spend', 'deploy', 'scope', 'sensitive', 'outside', 'other']
const PEER_KINDS: readonly PeerKind[] = ['question', 'answer', 'handoff', 'contract', 'finding', 'defect', 'update']
const DELIVERABLE_KINDS: readonly DeliverableKind[] = ['code', 'design', 'research', 'document', 'data', 'deployment', 'other']

export const TOOL_SPECS: readonly ToolSpec[] = [
  {
    name: 'capabilities',
    description:
      'Director and leads. The tools, MCP connectors, skills and agent types really installed in this session, and the models with their prices. Check here before assuming a capability exists.',
    isDeferred: false,
    inputSchema: { type: 'object', properties: { filter: { type: 'string', description: 'Optional word to narrow the list (e.g. "figma", "deploy").' } } },
  },
  {
    name: 'evidence',
    description:
      'Everyone. Record one claim in the evidence ledger, labelled by kind. "verified" needs the source you actually read (URL and date, file:line, or command and output). Returns its id (E1, E2…) for plans, decisions and reports.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['claim', 'kind', 'source', 'impact'],
      properties: {
        claim: { type: 'string' },
        kind: { type: 'string', enum: KNOWLEDGE, description: 'verified · inference (reasoned from evidence) · assumption (accepted for planning) · hypothesis (to be tested) · unknown.' },
        source: { type: 'string', description: 'Where it comes from; for inference, the evidence ids it rests on; empty only for unknown.' },
        impact: { type: 'string', enum: ['high', 'low'], description: 'high when a decision, cost or risk depends on it.' },
        supersedes: { type: 'string', description: 'The id of an earlier entry this corrects, if any.' },
      },
    },
  },
  {
    name: 'decide',
    description:
      'Director only. Record a consequential decision: the question, the options considered, the choice, the reasons and the evidence ids. With needsOwner the owner picks from the options.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['question', 'options', 'chosen', 'reasons'],
      properties: {
        question: { type: 'string' },
        options: {
          type: 'array',
          minItems: 2,
          items: { type: 'object', required: ['name', 'tradeoff'], properties: { name: { type: 'string' }, tradeoff: { type: 'string' } } },
        },
        chosen: { type: 'string', description: 'The option you recommend (its name).' },
        reasons: { type: 'string' },
        evidence: { ...STRINGS, description: 'Evidence ids (E3…).' },
        risks: STRINGS,
        needsOwner: { type: 'boolean', description: 'True when the owner must choose (scope, money, architecture, risk).' },
        supersedes: { type: 'string', description: 'The id of an earlier decision this replaces, if any.' },
      },
    },
  },
  {
    name: 'plan_submit',
    description:
      'Director only. Submit a solo or team plan for the owner\'s approval. Shows the owner an Approve / Change picker and returns their decision. Required before any work starts.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['title', 'goal', 'scale', 'challenge', 'dependencies', 'estimate', 'definitionOfDone', 'leads', 'checkerModel', 'security', 'summary'],
      properties: {
        title: { type: 'string', description: 'Short task title.' },
        goal: { type: 'string', description: 'What success means, one or two sentences.' },
        scale: { type: 'string', enum: ['solo', 'team'], description: 'solo: no leads, you register the work orders. team: one lead per area.' },
        challenge: {
          type: 'object',
          description: 'Your honest challenge to this plan, shown to the owner before they approve.',
          required: ['objection', 'alternatives', 'approach'],
          properties: {
            objection: { type: 'string', description: 'The strongest argument against doing it this way, in plain language.' },
            alternatives: { ...STRINGS, minItems: 1, description: 'One or two materially different options (simpler, cheaper, or buy-not-build), each with its trade-off.' },
            approach: { type: 'string', enum: ['full', 'prototype-first'], description: 'prototype-first when the riskiest assumption should be tested before the full build.' },
          },
        },
        dependencies: {
          type: 'array',
          description: 'What the plan cannot work without (an API, a data source, a service, a licence). Empty when nothing external.',
          items: {
            type: 'object',
            required: ['name', 'status', 'evidence'],
            properties: {
              name: { type: 'string' },
              status: { type: 'string', enum: ['verified', 'unverified'] },
              evidence: { type: 'string', description: 'Evidence ids or the source that verified it.' },
            },
          },
        },
        estimate: {
          type: 'object',
          required: ['tokens', 'minutes', 'external', 'confidence', 'basis'],
          properties: {
            tokens: { ...RANGE, description: 'Model tokens the whole task will use, as a range.' },
            minutes: { ...RANGE, description: 'Wall-clock minutes of agent work, as a range (excludes waiting on the owner).' },
            external: {
              type: 'array',
              description: 'Costs outside the model (APIs, hosting, subscriptions). Empty when none.',
              items: {
                type: 'object',
                required: ['item', 'amount', 'status'],
                properties: { item: { type: 'string' }, amount: { type: 'string' }, status: { type: 'string', enum: ['confirmed', 'estimate', 'unknown'] } },
              },
            },
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            basis: { type: 'string', description: 'What the estimate rests on.' },
          },
        },
        definitionOfDone: { ...STRINGS, minItems: 1, description: 'Checkable items the final result must meet.' },
        leads: {
          type: 'array',
          description: 'Team plans: one lead per area. Solo plans: empty.',
          items: {
            type: 'object',
            required: ['name', 'area', 'model', 'modelReason'],
            properties: {
              name: { type: 'string', description: 'Unique short name, e.g. "UI".' },
              area: { type: 'string', description: 'What this lead owns.' },
              model: MODEL,
              modelReason: { type: 'string' },
              skills: { ...STRINGS, description: 'Skills this area may use.' },
              connectors: { ...STRINGS, description: 'Connector (MCP server) names this area may use.' },
              agents: { ...STRINGS, description: 'Extra agent types this area may start (e.g. nimble:nimble-researcher).' },
              isWebAllowed: { type: 'boolean' },
            },
          },
        },
        grants: {
          type: 'object',
          description: 'Solo plans: what your work orders may use (skills, connectors, agents, isWebAllowed).',
          properties: { skills: STRINGS, connectors: STRINGS, agents: STRINGS, isWebAllowed: { type: 'boolean' } },
        },
        checkerModel: MODEL,
        security: {
          type: 'object',
          required: ['isNeeded', 'model', 'reason'],
          properties: { isNeeded: { type: 'boolean' }, model: MODEL, reason: { type: 'string' } },
        },
        budgetUsd: { type: ['number', 'null'], description: 'Optional budget in US dollars (API-equivalent), counted from plan approval. Warns at 80%, pauses at 100%.' },
        budgetTokens: { type: ['integer', 'null'], description: 'Old: effective-token budget since approval. Prefer budgetUsd.' },
        summary: { type: 'string', description: 'Your recommendation in plain language, for the approval picker (under 600 characters).' },
      },
    },
  },
  {
    name: 'assign',
    description:
      'Team Leads, and the Director on a solo plan. Register a worker\'s ordered work order before starting it with the Agent tool (subagent_type "director:<role>", description = the label).',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['worker', 'role', 'model', 'modelReason', 'tasks'],
      properties: {
        worker: { type: 'string', description: 'Unique label, used as the Agent description.' },
        role: { type: 'string', enum: ['worker', 'checker', 'security'], description: 'checker is the reviewer.' },
        model: MODEL,
        modelReason: { type: 'string', description: 'Why this model is the cheapest reliable choice.' },
        tasks: { ...STRINGS, minItems: 1, description: 'The ordered, concrete tasks.' },
        skills: STRINGS,
        connectors: STRINGS,
        isWebAllowed: { type: 'boolean' },
        agentType: { type: 'string', description: 'Only for an extra agent the plan granted; else omit.' },
        effort: { type: 'string', enum: ['low', 'medium', 'high', 'xhigh', 'max'], description: 'Optional reasoning effort for this agent.' },
      },
    },
  },
  {
    name: 'task',
    description: 'Workers, reviewers and security workers. Mark a task of your work order as doing, done or blocked.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['n', 'status'],
      properties: {
        n: { type: 'integer', minimum: 1, description: 'Task number in your work order.' },
        status: { type: 'string', enum: ['doing', 'done', 'blocked'] },
        note: { type: 'string', description: 'Evidence when done; the reason when blocked.' },
      },
    },
  },
  {
    name: 'report',
    description: 'Every team member. File a report in the strict form. Assumptions may only be low-impact design choices.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['status', 'summary', 'evidence', 'openQuestions', 'assumptions'],
      properties: {
        status: { type: 'string', enum: ['done', 'partial', 'blocked'] },
        summary: { type: 'string' },
        evidence: { ...STRINGS, description: 'Commands and results, files, evidence ids.' },
        openQuestions: STRINGS,
        assumptions: {
          type: 'array',
          description: 'Low-impact design choices you made, each {text, impact: "low"}. Anything that could change the outcome is an open question.',
          items: { type: 'object', required: ['text', 'impact'], properties: { text: { type: 'string' }, impact: { type: 'string', enum: ['low', 'high'] } } },
        },
        findings: {
          type: 'array',
          items: {
            type: 'object',
            required: ['severity', 'title'],
            properties: {
              severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
              title: { type: 'string' },
              where: { type: 'string' },
              fix: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    name: 'message',
    description:
      'Every team member. Send a message straight to a teammate by name (another lead, a worker, the reviewer). It is delivered to them and shown on the owner\'s dashboard. Give the conclusion, the evidence and your confidence.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['to', 'kind', 'body'],
      properties: {
        to: { type: 'string', description: 'The teammate\'s name, as on the dashboard.' },
        kind: { type: 'string', enum: PEER_KINDS },
        body: { type: 'string' },
        evidence: { type: 'string', description: 'What it rests on: evidence ids, files, commands.' },
        confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
      },
    },
  },
  {
    name: 'request_approval',
    description:
      'Everyone. Ask the owner to approve one consequential action: a delete, an install, network access, an edit outside your directory, anything sent or published outside the project, spending, a deploy, a scope change. Non-blocking: carry on with other work. Once approved, the exact call named may run once.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['kind', 'what', 'why'],
      properties: {
        kind: { type: 'string', enum: APPROVAL_KINDS },
        what: { type: 'string', description: 'The action in plain language.' },
        why: { type: 'string', description: 'Why it is needed, and what happens without it.' },
        toolName: { type: 'string', description: 'The tool that will make the call (Bash, Write, mcp__gmail__send_message…).' },
        exact: { type: 'string', description: 'For Bash/PowerShell the exact command; for Edit/Write the file path. Omit for other tools.' },
        cost: { type: 'string', description: 'Money it costs, if any, and whether that is confirmed or an estimate.' },
        risk: { type: 'string', description: 'What could go wrong, and how to undo it.' },
      },
    },
  },
  {
    name: 'deliverable',
    description:
      'Everyone. Register something produced (code, design, research, document, data, deployment) with its status: draft, verified (needs evidence) or deployed (needs an approved deploy).',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['title', 'kind', 'location', 'status'],
      properties: {
        title: { type: 'string' },
        kind: { type: 'string', enum: DELIVERABLE_KINDS },
        location: { type: 'string', description: 'File path, branch, URL or artifact link.' },
        status: { type: 'string', enum: ['draft', 'verified', 'deployed'] },
        evidence: { type: 'string', description: 'What verified it (tests, review report, evidence ids).' },
      },
    },
  },
  {
    name: 'ask_up',
    description: 'Team Lead only. Send a question or an escalation to the Director without stopping. The answer arrives later as a message.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['question', 'isBlocking', 'kind'],
      properties: {
        question: { type: 'string' },
        isBlocking: { type: 'boolean', description: 'True when some work cannot continue without the answer.' },
        kind: { type: 'string', enum: ['question', 'escalation'] },
        context: { type: 'string' },
      },
    },
  },
  {
    name: 'answer',
    description: 'Director only. Answer a queued question (by id); the answer is delivered to whoever asked.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['id', 'answer'],
      properties: { id: { type: 'string' }, answer: { type: 'string' } },
    },
  },
  {
    name: 'status',
    description: 'Director and leads. Live snapshot: every agent, its task, progress, last action, tokens, cost, open questions, approvals and unverified claims.',
    isDeferred: false,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'pause_area',
    description: 'Director only. Pause one lead\'s area (the owner changed something there). Other areas keep going.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['lead', 'reason'],
      properties: { lead: { type: 'string' }, reason: { type: 'string' } },
    },
  },
  {
    name: 'resume_area',
    description: 'Director only. Resume a paused area with the new, approved instructions.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['lead', 'instructions'],
      properties: { lead: { type: 'string' }, instructions: { type: 'string' } },
    },
  },
  {
    name: 'deliver',
    description: 'Director only. Present the verified result; asks the owner to approve it. Commit, push and merge are allowed only after approval.',
    isDeferred: false,
    inputSchema: {
      type: 'object',
      required: ['summary', 'checks', 'security', 'risks'],
      properties: {
        summary: { type: 'string', description: 'What was delivered, under 600 characters.' },
        checks: {
          type: 'array',
          description: 'One entry per definition-of-done item, in the plan\'s order.',
          items: {
            type: 'object',
            required: ['status', 'evidence'],
            properties: {
              status: { type: 'string', enum: ['verified', 'partial', 'failed', 'untested'], description: 'verified only with evidence you or the reviewer actually ran or read.' },
              evidence: { type: 'string', description: 'The command and its result, the file and line, or the report that shows it. Empty only when untested.' },
            },
          },
        },
        security: { type: 'string', description: 'Security result, or why no scan was needed.' },
        risks: STRINGS,
      },
    },
  },
  {
    name: 'merge',
    description: 'Director only, after the owner approved delivery. Commits each lead\'s worktree and merges it into the base branch.',
    isDeferred: false,
    inputSchema: { type: 'object', properties: {} },
  },
]

export function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

export function bool(value: unknown): boolean {
  return value === true
}

export function model(value: unknown, fallback: ModelAlias): ModelAlias {
  return isModelAlias(value) ? value : fallback
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record) : []
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.find(item => item === value) ?? fallback
}

export function grantsOf(input: Record<string, unknown>): Grants {
  return {
    skills: strings(input['skills']),
    connectors: strings(input['connectors']),
    agents: strings(input['agents']),
    isWebAllowed: bool(input['isWebAllowed']),
  }
}

export function findingsOf(value: unknown): Finding[] {
  return records(value).flatMap(raw => {
    const severity = raw['severity']
    if (severity !== 'critical' && severity !== 'high' && severity !== 'medium' && severity !== 'low') return []

    return [{ severity, title: str(raw['title']), where: str(raw['where']), fix: str(raw['fix']) }]
  })
}

export function challengeOf(value: unknown): Challenge {
  const raw = record(value)

  return {
    objection: str(raw['objection']).trim(),
    alternatives: strings(raw['alternatives']).filter(item => item.trim() !== ''),
    approach: raw['approach'] === 'prototype-first' ? 'prototype-first' : 'full',
  }
}

export function dependenciesOf(value: unknown): Dependency[] {
  return records(value)
    .map(raw => ({
      name: str(raw['name']).trim(),
      status: raw['status'] === 'verified' ? ('verified' as const) : ('unverified' as const),
      evidence: str(raw['evidence']).trim(),
    }))
    .filter(one => one.name !== '')
}

function rangeOf(value: unknown): Range {
  const raw = record(value)
  const low = typeof raw['low'] === 'number' && raw['low'] >= 0 ? raw['low'] : 0
  const high = typeof raw['high'] === 'number' && raw['high'] >= low ? raw['high'] : low

  return { low, high }
}

// Null when no estimate was given at all.
export function estimateOf(value: unknown): Estimate | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = record(value)

  return {
    tokens: rangeOf(raw['tokens']),
    minutes: rangeOf(raw['minutes']),
    external: records(raw['external'])
      .map(one => ({ item: str(one['item']), amount: str(one['amount']), status: oneOf(one['status'], ['confirmed', 'estimate', 'unknown'] as const, 'unknown') }))
      .filter(one => one.item !== ''),
    confidence: oneOf(raw['confidence'], ['high', 'medium', 'low'] as const, 'low'),
    basis: str(raw['basis']),
  }
}

// Report assumptions: a plain string carries no impact, so it counts as high.
export function assumptionsOf(value: unknown): { low: string[]; high: string[] } {
  const low: string[] = []
  const high: string[] = []
  for (const item of Array.isArray(value) ? value : []) {
    if (typeof item === 'string') {
      if (item.trim() !== '' && item.trim().toLowerCase() !== 'none') high.push(item.trim())
      continue
    }
    const raw = record(item)
    const text = str(raw['text']).trim()
    if (text === '') continue
    if (raw['impact'] === 'low') low.push(text)
    else high.push(text)
  }

  return { low, high }
}

export function optionsOf(value: unknown): DecisionOption[] {
  return records(value)
    .map(raw => ({ name: str(raw['name']).trim(), tradeoff: str(raw['tradeoff']).trim() }))
    .filter(one => one.name !== '')
}

export function knowledgeOf(value: unknown): Knowledge | null {
  return KNOWLEDGE.find(kind => kind === value) ?? null
}

export function approvalKindOfInput(value: unknown): ApprovalKind {
  return oneOf(value, APPROVAL_KINDS, 'other')
}

export function peerKindOf(value: unknown): PeerKind {
  return oneOf(value, PEER_KINDS, 'update')
}

export function deliverableKindOf(value: unknown): DeliverableKind {
  return oneOf(value, DELIVERABLE_KINDS, 'other')
}

const CHECK_STATUSES: readonly CheckStatus[] = ['verified', 'partial', 'failed', 'untested']

// Pairs each definition-of-done item with the check filed for it, by order.
// An item with no check filed counts as untested.
export function checksOf(value: unknown, items: readonly string[]): Check[] {
  const raw = records(value)

  return items.map((item, index) => {
    const one = raw[index] ?? {}

    return { item, status: oneOf(one['status'], CHECK_STATUSES, 'untested'), evidence: str(one['evidence']).trim() }
  })
}
