import type { ApprovalKind, DirectorSettings, Effort, Grants, Meter, ModelAlias, Plan, Role } from '../../types'

// Skills that plan, route or manage work: the Director may consult them,
// leads and workers never use them.
const PLANNING_SKILLS: readonly RegExp[] = [
  /^small-business:smb-router$/,
  /^productivity:(start|task-management)$/,
  /^loop$/,
  /brainstorm/,
]

// Skills that start agents of their own. Usable only when the approved plan
// grants them, never by the Director itself.
const FLEET_SKILLS: readonly RegExp[] = [
  /^qt-development-skills:qt-(cpp|qml)-review$/,
  /^brand-voice:discover-brand$/,
  /^buildkite:/,
  /^zoom-plugin:(choose-zoom-approach|general)$/,
  /^cowork-plugin-management:create-cowork-plugin$/,
  /^code-review$/,
  /^anthropic-skills:deep-research$/,
]

// Agents that describe themselves as "use proactively": hidden unless the
// approved plan grants them.
export const PROACTIVE_AGENTS: readonly string[] = [
  'nimble:nimble-analyst',
  'nimble:nimble-researcher',
  'product-tracking-skills:tracking-watchdog',
]

export const ROLE_AGENT_TYPES: Record<'lead' | 'worker' | 'checker' | 'security' | 'researcher', string> = {
  lead: 'director:lead',
  worker: 'director:worker',
  checker: 'director:checker',
  security: 'director:security',
  researcher: 'director:researcher',
}

type LeanRole = keyof typeof ROLE_AGENT_TYPES

// The director tools every team member uses; leads add the planning ones.
const MEMBER_TOOLS = [
  'mcp__director__task', 'mcp__director__report', 'mcp__director__message',
  'mcp__director__request_approval', 'mcp__director__evidence', 'mcp__director__deliverable',
]
const LEAD_TOOLS = [
  'mcp__director__assign', 'mcp__director__capabilities', 'mcp__director__status', 'mcp__director__ask_up',
]

// What a lean agent of each role may call, before its granted connectors.
export const ROLE_BASE_TOOLS: Record<LeanRole, readonly string[]> = {
  worker: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'PowerShell', 'Skill', ...MEMBER_TOOLS],
  checker: ['Read', 'Glob', 'Grep', 'Bash', 'PowerShell', 'Skill', ...MEMBER_TOOLS],
  security: ['Read', 'Glob', 'Grep', 'Bash', 'PowerShell', 'Skill', ...MEMBER_TOOLS],
  researcher: ['Read', 'Glob', 'Grep', 'Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Skill', ...MEMBER_TOOLS],
  lead: ['Read', 'Glob', 'Grep', 'Bash', 'PowerShell', 'Skill', 'Agent', 'SendMessage', ...MEMBER_TOOLS, ...LEAD_TOOLS],
}

export const ROLE_MAX_TURNS: Record<LeanRole, number> = { worker: 200, checker: 120, security: 120, researcher: 60, lead: 300 }

// Harness tools a subagent needs to finish its run; the engine's tool list may
// not name them, so they are always allowed.
export const ALWAYS_TOOLS = ['SubagentHandback'] as const

// The fallback when a lean type cannot be registered: the role's protocol with
// every tool, as 0.3.0 ran it, so granted connectors keep working.
export const FULL_AGENT_TYPES: Record<LeanRole, string> = {
  lead: 'director:lead-full',
  worker: 'director:worker-full',
  checker: 'director:checker-full',
  security: 'director:security-full',
  researcher: 'director:researcher-full',
}

// The tools a lean agent gets: its role's base tools the engine really has,
// plus every tool of a connector the plan granted it, plus the web tools only
// when web access was granted. Nothing else is ever added.
export function leanToolsFor(role: LeanRole, grants: Grants, available: readonly string[]): string[] {
  const have = new Set(available)
  const tools: string[] = [...ROLE_BASE_TOOLS[role].filter(tool => have.has(tool)), ...ALWAYS_TOOLS]
  for (const tool of available) {
    const connector = connectorOf(tool)
    if (connector !== null && connector !== 'director' && grants.connectors.some(granted => sameName(granted, connector))) tools.push(tool)
  }
  if (grants.isWebAllowed) for (const tool of ['WebFetch', 'WebSearch']) if (have.has(tool)) tools.push(tool)

  return [...new Set(tools)]
}

export const MODEL_LABEL: Record<ModelAlias, string> = {
  haiku: 'haiku 5.5',
  sonnet: 'sonnet 5.5',
  opus: 'opus 5.5',
  fable: 'fable 5.1',
}

// Anthropic API list prices in USD per million tokens, as published on
// 2026-10-06 (the claude-api reference bundled with Claude Code 2.1.295).
// Cache reads: Haiku 0.1x, Sonnet/Opus 5.5 0.2, Fable 0.25. Cache writes are
// 1.25x input (5-minute duration). Haiku's 100K+ prompt tier ($0.50/$2.50) is
// not modelled. The cost shown is an approximate API-equivalent, never an
// invoice. On a Claude plan the same tokens count against the usage allowance.
export const PRICES_AS_OF = '2026-10-06'
const PRICES: Record<ModelAlias, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  haiku: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  sonnet: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  opus: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  fable: { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
}

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number }

// The alias a model id or label belongs to, or null for an unknown model.
export function aliasOf(model: string): ModelAlias | null {
  const lower = model.toLowerCase()
  for (const alias of ['haiku', 'sonnet', 'opus', 'fable'] as const) if (lower.includes(alias)) return alias

  return null
}

// API-equivalent cost in USD, or null when the model has no known price.
export function costOf(model: string, usage: Usage): number | null {
  const alias = aliasOf(model)
  if (alias === null) return null
  const price = PRICES[alias]

  return (usage.input * price.input + usage.cacheWrite * price.cacheWrite + usage.cacheRead * price.cacheRead + usage.output * price.output) / 1_000_000
}

// What a turn.step adds to the meter: effective tokens leave out cached re-reads.
export function effectiveOf(usage: Usage): number {
  return usage.input + usage.cacheWrite + usage.output
}

// Spending since the plan was approved (the whole meter when no baseline).
export function spentSince(meter: Meter): { costUsd: number; tokens: number; effectiveTokens: number } {
  const base = meter.baseline ?? { costUsd: 0, tokens: 0, effectiveTokens: 0 }
  const effective = meter.effectiveTokens ?? 0

  return {
    costUsd: Math.max(0, meter.costUsd - base.costUsd),
    tokens: Math.max(0, meter.tokens - base.tokens),
    effectiveTokens: Math.max(0, effective - (base.effectiveTokens ?? 0)),
  }
}

// How much of the plan's budget is used (1 = all), or null without a budget.
// Dollars win; an old plan's token budget counts effective tokens.
export function budgetRatio(plan: Plan | null, meter: Meter): number | null {
  if (plan === null) return null
  const spent = spentSince(meter)
  if (plan.budgetUsd) return spent.costUsd / plan.budgetUsd
  if (plan.budgetTokens) return spent.effectiveTokens / plan.budgetTokens

  return null
}

export const DIRECTOR_MODEL = 'claude-opus-5-5'
export const DIRECTOR_EFFORT: 'max' = 'max'

// The model ids the Director's own steps run on, by the alias the owner picks.
export const MODEL_IDS: Record<ModelAlias, string> = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  fable: 'claude-fable-5-1',
}
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
export const DEFAULT_SETTINGS: DirectorSettings = { model: 'opus', effort: 'max', style: 'adhd' }

// Settings read back from the store; anything unknown falls back to the default.
export function settingsOf(raw: unknown): DirectorSettings {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const model = typeof value['model'] === 'string' && value['model'] in MODEL_IDS ? (value['model'] as ModelAlias) : DEFAULT_SETTINGS.model
  const effort = EFFORTS.includes(value['effort'] as Effort) ? (value['effort'] as Effort) : DEFAULT_SETTINGS.effort
  const style = value['style'] === 'normal' ? 'normal' : 'adhd'

  return { model, effort, style }
}
export const PAUSE_AT_PERCENT = 90
export const CONTEXT_WINDOW = 1_000_000

export const NO_GRANTS: Grants = { skills: [], connectors: [], agents: [], isWebAllowed: false }

export function isPlanningSkill(skill: string): boolean {
  return PLANNING_SKILLS.some(pattern => pattern.test(skill))
}

export function isFleetSkill(skill: string): boolean {
  return FLEET_SKILLS.some(pattern => pattern.test(skill))
}

export function isModelAlias(value: unknown): value is ModelAlias {
  return value === 'haiku' || value === 'sonnet' || value === 'opus' || value === 'fable'
}

// The server part of an MCP tool name: `mcp__Notion__search` → `notion`.
export function connectorOf(tool: string): string | null {
  const match = /^mcp__(.+?)__/.exec(tool)

  return match?.[1] ? match[1].toLowerCase() : null
}

// Words in an MCP tool's name that mean it changes something outside the
// project: sends, publishes, spends, deletes. A tool named with one needs the
// owner's approval even when the plan granted its connector.
// ponytail: a name heuristic, on the safe side (a harmless "create_draft"
// asks too); a per-connector allow-list if the prompts get noisy.
const WRITE_WORDS = new Set([
  'send', 'post', 'publish', 'create', 'delete', 'remove', 'update', 'write', 'edit', 'pay', 'charge', 'transfer',
  'refund', 'deploy', 'share', 'invite', 'trash', 'archive', 'merge', 'move', 'upload', 'reply', 'forward', 'label',
  'schedule', 'cancel', 'exec', 'execute', 'apply', 'set', 'add', 'rename', 'restore', 'buy', 'purchase', 'book',
  'submit', 'comment', 'insert', 'drop', 'generate', 'fire', 'mark', 'unmark', 'respond', 'run', 'push', 'promote',
  'rollback', 'pause', 'unpause', 'enable', 'disable', 'import', 'duplicate', 'copy', 'sign', 'order',
])

export function isExternalWrite(tool: string): boolean {
  const connector = connectorOf(tool)
  if (connector === null || connector === 'director') return false
  const name = tool.slice(tool.indexOf('__', 5) + 2).toLowerCase()

  return name.split(/[^a-z0-9]+/).some(word => WRITE_WORDS.has(word))
}

// Areas where the security worker must run on Opus.
const SENSITIVE = /\b(log ?in|sign[- ]?in|auth\w*|password\w*|payments?|billing|checkout|credit cards?|stripe|paypal|personal data|pii|user data|health data|medical|secrets?|api keys?|tokens?|encrypt\w*)\b/i

export function isSensitive(text: string): boolean {
  return SENSITIVE.test(text)
}

// What an approval permits: the shell command, the edited path or the MCP
// tool. A permit matches the same call by the same agent, once.
export function callKey(tool: string, input: Record<string, unknown>): string {
  const pick = (key: string) => (typeof input[key] === 'string' ? (input[key] as string).trim() : '')
  if (tool === 'Bash' || tool === 'PowerShell') return `${tool}:${pick('command')}`
  if (tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit' || tool === 'NotebookEdit') return `${tool}:${pick('file_path') || pick('notebook_path')}`

  return tool
}

export function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

export function slugOf(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

  return slug === '' ? 'area' : slug
}

// Forward slashes, and a Windows drive as Git Bash spells it, so `C:\a`,
// `C:/a` and `/c/a` compare equal.
// ponytail: case-sensitive past the drive letter; a path in other casing is
// refused (the safe side). Fold case on Windows if that ever bites.
function canonical(path: string): string {
  const forward = path.replace(/\\/g, '/')
  const drive = /^([a-zA-Z]):(\/|$)/.exec(forward)

  return drive?.[1] ? `/${drive[1].toLowerCase()}/${forward.slice(drive[0].length)}` : forward
}

export function normalizePath(path: string, cwd: string): string {
  const own = canonical(path)
  const absolute = own.startsWith('/') ? own : `${canonical(cwd)}/${own}`
  const parts: string[] = []
  for (const part of absolute.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }

  return `/${parts.join('/')}`
}

export function isInside(path: string, dir: string): boolean {
  const base = normalizePath(dir, '/')

  return path === base || path.startsWith(`${base}/`)
}

const TEST_FILE = /(^|\/)(tests?|__tests__|spec|specs)\/|\.(test|spec)\.[a-z0-9]+$/i

export type BashKind = {
  isDestructive: boolean
  isInstall: boolean
  isNetwork: boolean
  isGitWrite: boolean
  isGitPublish: boolean
  isScanner: boolean
  isReadOnly: boolean
}

// Bash and PowerShell share these: the PowerShell cmdlets and aliases are
// listed alongside, and the `i` flag matches PowerShell's any-case names.
// ponytail: word heuristics, not a sandbox (`node -e` can still delete);
// a parser or an OS sandbox if agents start working around them.
const DESTRUCTIVE =
  /(^|[\s;&|(])(rm|rmdir|unlink|shred|truncate|remove-item|ri|del|erase|rd|clear-content)\s|find\s.*-delete\b|\bgit\s+(clean|reset\s+--hard|checkout\s+--|restore)\b/i
const INSTALL =
  /\b(npm|pnpm|yarn|bun)\s+(i|install|add|ci)\b|\bnpx\s|\bpip3?\s+install\b|\bpoetry\s+add\b|\buv\s+(add|pip\s+install)\b|\bcargo\s+(add|install)\b|\bgo\s+(get|install)\b|\bgem\s+install\b|\bapt(-get)?\s+install\b|\bbrew\s+install\b|\b(winget|choco|scoop)\s+install\b|\binstall-(module|package|script)\b/i
const NETWORK =
  /(^|[\s;&|(])(curl|wget|ssh|scp|sftp|rsync|nc|ncat|telnet|ftp|invoke-webrequest|iwr|invoke-restmethod|irm|start-bitstransfer)\s|net\.webclient|\bgit\s+(push|pull|fetch|clone)\b/i
// Deploying or publishing reaches outside the project like network access does.
const DEPLOY =
  /(^|[\s;&|(])(vercel|netlify|heroku|surge)(\s|$)|\b(firebase|fly|flyctl|wrangler|railway|eas)\s+(deploy|publish|up|submit)\b|\b(npm|pnpm|yarn)\s+publish\b|\bdocker\s+push\b|\b(terraform|pulumi)\s+(apply|up)\b|\bkubectl\s+(apply|delete|rollout)\b|\bgh\s+(release|pr|repo)\s+create\b|(^|[\s;&|(])(aws|gcloud|az)\s/i
const GIT_WRITE =
  /\bgit\s+(add|commit|push|merge|rebase|reset|checkout|switch|tag|cherry-pick|revert|stash|worktree|am|apply|rm|mv)\b|\bgit\s+branch\s+-[dDmM]\b/
const GIT_PUBLISH = /\bgit\s+(add|commit|push)\b/
const SCANNER = /^\s*((npm|pnpm|yarn)\s+audit|pip-audit|osv-scanner|gitleaks|semgrep|trivy|bandit|safety\s+check)\b/

const READ_ONLY_COMMANDS = new Set([
  'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'pwd', 'echo', 'tree', 'stat',
  'file', 'jq', 'sort', 'uniq', 'diff', 'cut', 'awk', 'sed', 'which', 'date', 'du', 'df',
  // PowerShell (compared lowercased)
  'get-childitem', 'gci', 'dir', 'get-content', 'gc', 'type', 'select-string', 'sls', 'test-path',
  'get-item', 'gi', 'get-location', 'resolve-path', 'split-path', 'join-path', 'measure-object',
  'select-object', 'sort-object', 'format-table', 'format-list', 'out-string', 'write-output',
  'get-command', 'get-filehash',
])
const READ_ONLY_GIT = new Set(['status', 'log', 'diff', 'show', 'branch', 'rev-parse', 'ls-files', 'blame', 'remote'])

function isReadOnlySegment(segment: string): boolean {
  const words = segment.trim().toLowerCase().split(/\s+/)
  const [first, second] = words
  if (first === undefined || first === '') return true
  if (first === 'git') return second !== undefined && READ_ONLY_GIT.has(second)
  if (!READ_ONLY_COMMANDS.has(first)) return false
  if (first === 'find' && /-(delete|exec|execdir|ok)\b/.test(segment)) return false
  if (first === 'sed' && /\s-i\b|--in-place/.test(segment)) return false

  return true
}

export function classifyBash(command: string): BashKind {
  const withoutSafeRedirects = command.replace(/\d?>\s*(\/dev\/null|\$null)|2>&1/gi, '')
  const hasWriteRedirect = /(^|[^<])>{1,2}\s*[^&\s]/.test(withoutSafeRedirects)
  const segments = withoutSafeRedirects.split(/&&|\|\||;|\||\n/)

  return {
    isDestructive: DESTRUCTIVE.test(command),
    isInstall: INSTALL.test(command),
    isNetwork: NETWORK.test(command) || DEPLOY.test(command),
    isGitWrite: GIT_WRITE.test(command),
    isGitPublish: GIT_PUBLISH.test(command),
    isScanner: SCANNER.test(command),
    isReadOnly: !hasWriteRedirect && segments.every(isReadOnlySegment),
  }
}

export type ToolContext = {
  role: Role
  tool: string
  input: Record<string, unknown>
  grants: Grants
  cwd: string
  isPaused: boolean
  isFinalApproved: boolean
  hasReported: boolean
}

const FILE_EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit', 'MultiEdit'])
const ALWAYS_OK = new Set(['Read', 'Grep', 'Glob', 'ToolSearch', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'TaskStop'])
const WORKER_REPORT_TOOLS = new Set(['mcp__director__task', 'mcp__director__report'])

function editPathOf(input: Record<string, unknown>): string | null {
  const path = input['file_path'] ?? input['notebook_path']

  return typeof path === 'string' ? path : null
}

const ASK_OWNER = 'If it is truly needed, call mcp__director__request_approval (kind, what, why, toolName, exact) and carry on with other work; the owner decides.'

// The approval kind a refused shell command needs.
export function approvalKindOf(kind: BashKind): ApprovalKind {
  if (kind.isDestructive) return 'delete'
  if (kind.isInstall) return 'install'
  if (kind.isNetwork) return 'network'

  return 'other'
}

// Decides whether a tool call is allowed for an agent of `role`. Returns the
// refusal reason, or null when the call may run. Agent spawns are judged by
// the `agent.spawn` hook, which sees the spawn's details; one-time permits the
// owner approved are honoured before this runs.
export function judgeTool(ctx: ToolContext): string | null {
  const { role, tool, input, grants, cwd } = ctx
  const isSubagent = role !== 'director'

  if (ctx.isPaused && isSubagent && !WORKER_REPORT_TOOLS.has(tool)) {
    return 'PAUSED by the Director (usage limit or owner request). Stop now: call mcp__director__report with your current progress, then end your turn.'
  }
  if (tool === 'SubagentHandback' && isSubagent && role !== 'other' && !ctx.hasReported) {
    return 'File your strict report with mcp__director__report first (mark your tasks with mcp__director__task too), then hand back.'
  }
  if (ALWAYS_OK.has(tool) || tool.startsWith('mcp__director__')) return null
  if (tool === 'Workflow') return 'Director mode: workflows start agents outside the team hierarchy. Not allowed.'

  if (FILE_EDIT_TOOLS.has(tool)) {
    if (role === 'director') return 'The Director is a manager only and never edits files. Assign the change to a worker.'
    if (role === 'lead') return 'Team Leads never edit files. Put the change in a worker\'s work order.'
    if (role === 'security') return 'The security worker reports findings; it never edits files.'
    if (role === 'researcher') return 'Researchers gather evidence; they never edit files. Record findings with mcp__director__evidence.'
    const path = editPathOf(input)
    if (path === null) return null
    const absolute = normalizePath(path, cwd)
    if (!isInside(absolute, cwd)) return `Edits are limited to your working directory (${cwd}). ${ASK_OWNER}`
    if (role === 'checker' && !TEST_FILE.test(absolute)) {
      return 'The reviewer never fixes the work; it may only add or edit test files. Report the failure instead.'
    }

    return null
  }

  if (tool === 'Bash' || tool === 'PowerShell') {
    const command = typeof input['command'] === 'string' ? input['command'] : ''
    const kind = classifyBash(command)
    if (role === 'director') {
      if (kind.isGitPublish && ctx.isFinalApproved && !kind.isDestructive) return null
      if (kind.isReadOnly) return null

      return 'The Director is read-only: it may inspect (ls, cat, grep, git status/log/diff…) and commit/push only after the owner approves the final result.'
    }
    if (role === 'lead' || role === 'researcher') {
      return kind.isReadOnly ? null : `${role === 'lead' ? 'Team Leads' : 'Researchers'} are read-only. Put commands that change things in a worker's work order.`
    }
    if (role === 'security' && kind.isScanner) return null
    if (kind.isGitWrite) return 'Only the Director commits, after the owner approves. Leave your changes uncommitted.'
    if (kind.isDestructive) return `Deleting files needs the owner's approval. ${ASK_OWNER}`
    if (kind.isInstall) return `Installing packages needs the owner's approval. ${ASK_OWNER}`
    if (kind.isNetwork) return `Network access needs the owner's approval. ${ASK_OWNER}`

    return null
  }

  if (tool === 'WebFetch' || tool === 'WebSearch') {
    if (role === 'director' || role === 'researcher' || grants.isWebAllowed) return null

    return 'Web access was not granted to you in the approved plan. Ask your lead.'
  }

  if (tool === 'Skill') {
    const skill = typeof input['skill'] === 'string' ? input['skill'] : ''
    if (role === 'director') {
      return isFleetSkill(skill) ? `The Director never runs "${skill}": it starts agents outside the plan. Grant it to a lead in the plan instead.` : null
    }
    if (isPlanningSkill(skill)) return `"${skill}" plans or routes work; only the Director may consult it.`
    if (grants.skills.some(granted => sameName(granted, skill))) return null

    return `The skill "${skill}" was not granted to you in the approved plan. Ask your lead.`
  }

  if (tool === 'SendMessage') {
    return role === 'director' || role === 'lead' ? null : 'Talk to teammates with mcp__director__message, so the owner can see the collaboration.'
  }

  if (tool === 'AskUserQuestion') {
    return role === 'director' ? null : 'Only the Director talks to the owner. Escalate the question up the chain.'
  }

  if (tool === 'Agent') {
    return role === 'director' || role === 'lead' ? null : 'Workers never start agents.'
  }

  const connector = connectorOf(tool)
  if (connector !== null) {
    if (role !== 'director' && !grants.connectors.some(granted => sameName(granted, connector))) {
      return `The connector "${connector}" was not granted to you in the approved plan. Ask your lead.`
    }
    if (isExternalWrite(tool)) {
      return `"${tool}" changes something outside the project (sends, publishes, spends or deletes), so it needs the owner's approval first. Call mcp__director__request_approval with kind "external", toolName "${tool}", what it does and why.`
    }

    return null
  }

  return null
}

// The items of `wanted` that `allowed` does not hold.
export function missingFrom(wanted: readonly string[], allowed: readonly string[]): string[] {
  return wanted.filter(item => !allowed.some(one => sameName(one, item)))
}
