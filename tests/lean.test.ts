import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { budgetRatio, costOf, leanToolsFor, ROLE_BASE_TOOLS, settingsOf, spentSince } from '../hooks/lib/policy'
import type { Meter, Plan } from '../types'

const PRESENTATION = { isFullscreen: true, columns: 160 }
const NONE = { skills: [], connectors: [], agents: [], isWebAllowed: false }
const ALL_TOOLS = [
  'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'PowerShell', 'Skill', 'WebFetch', 'WebSearch', 'Agent', 'SendMessage',
  'mcp__director__task', 'mcp__director__report', 'mcp__director__message', 'mcp__director__request_approval',
  'mcp__director__evidence', 'mcp__director__deliverable', 'mcp__director__plan_submit', 'mcp__director__assign',
  'mcp__gmail__search_threads', 'mcp__gmail__send_message', 'mcp__notion__search',
]

type World = {
  choice: string
  files: Map<string, string>
  store: Map<string, unknown>
  registered: { name: string; tools?: string[]; omitClaudeMd?: boolean; maxTurns?: number; effort?: string }[]
  spawnTypes: string[]
  isRegisterBroken: boolean
  onAsk: () => void
}

// The fake engine on Windows hands back C:\proj\...; files are keyed by the plain /proj/... form.
const plain = (path: string) => path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

function world(on: On, choice = 'Approve'): World {
  const w: World = { choice, files: new Map(), store: new Map(), registered: [], spawnTypes: [], isRegisterBroken: false, onAsk: () => undefined }
  mock.clock(on, { now: 5_000_000 })
  on('session.root', () => ({ value: '/proj' }))
  on('session.id', () => ({ value: 'session-a' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('fs.exists', (_$, e) => ({ value: w.files.has(plain(e.path)) }))
  on('fs.read', (_$, e) => ({ value: w.files.get(plain(e.path)) ?? '' }))
  on('fs.write', (_$, e) => {
    w.files.set(plain(e.path), e.text)

    return { value: undefined }
  })
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: 'not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('store.get', (_$, e) => ({ value: w.store.get(e.key) }))
  on('store.set', (_$, e) => {
    w.store.set(e.key, e.value)

    return { value: undefined }
  })
  on('tool.list', () => ({ value: ALL_TOOLS.map(name => ({ name, description: '', mcp: name.startsWith('mcp__') })) }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('agent.offer', () => ({ isOffered: true }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('tool.register', (_$, e) => ({ value: { tool: `mcp__director__${e.name}` } }))
  on('agent.register', (_$, e) => {
    if (w.isRegisterBroken) throw new Error('register is not available')
    w.registered.push(e as unknown as World['registered'][number])

    return { value: { agent: `director:${e.name}` } }
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_$, e) => {
    w.onAsk()
    const asked = (e.questions ?? []).map(one => one.question)

    return { result: { questions: e.questions, answers: Object.fromEntries(asked.map(question => [question, w.choice])) } }
  })
  on('agent.spawn', (_$, e) => {
    w.spawnTypes.push(e.subagentType)

    return { agentId: `agent_${e.description.replace(/\s+/g, '_')}`, model: typeof e.model === 'string' ? e.model : 'sonnet' }
  })

  return w
}

const turnOn = ($: Engine) => $.command.run({ command: 'director', args: '', origin: { kind: 'composer' }, presentation: PRESENTATION })
const run = ($: Engine, args: string) => $.command.run({ command: 'director', args, origin: { kind: 'composer' }, presentation: PRESENTATION })

const SOLO = {
  title: 'Fix the footer link',
  goal: 'The footer links to the right page.',
  scale: 'solo',
  challenge: { objection: 'It may not be worth a review cycle.', alternatives: ['Leave it'], approach: 'full' },
  dependencies: [],
  estimate: { tokens: { low: 20_000, high: 60_000 }, minutes: { low: 2, high: 10 }, external: [], confidence: 'high', basis: 'one-line change' },
  definitionOfDone: ['The footer link opens /about', 'Nothing else changed'],
  leads: [],
  grants: { connectors: ['gmail'] },
  checkerModel: 'haiku',
  security: { isNeeded: false, model: 'sonnet', reason: 'none' },
  summary: 'One worker fixes it.',
}

function spawn($: Engine, description: string, subagentType: string) {
  return $.agent.spawn({
    tool_use_id: `toolu_${description}`,
    prompt: 'short note',
    description,
    subagentType,
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-5',
    background: true,
    fork: false,
  })
}

async function approvedSolo($: Engine, extra: Record<string, unknown> = {}) {
  await turnOn($)
  const submitted = await $.tool.call({ tool: 'mcp__director__plan_submit', ...SOLO, ...extra })
  expect(submitted.result).toContain('APPROVED')
}

const ORDER = { tool: 'mcp__director__assign', worker: 'Fixer', role: 'worker', model: 'haiku', modelReason: 'one-line edit', tasks: ['Fix the link'] }

// --- lean tools (pure)

test('leanToolsFor never adds a tool that was not granted', () => {
  const plain = leanToolsFor('worker', NONE, ALL_TOOLS)
  expect(plain).toContain('Write')
  expect(plain).toContain('mcp__director__task')
  expect(plain.some(tool => tool.startsWith('mcp__gmail__') || tool.startsWith('mcp__notion__'))).toBe(false)
  expect(plain).not.toContain('WebFetch')
  expect(plain).not.toContain('Agent')
  // Only tools the engine really has.
  expect(leanToolsFor('worker', NONE, ['Read'])).toEqual(['Read', 'SubagentHandback'])
  // Every role can always hand its report back, even when the engine's list omits it.
  for (const role of ['worker', 'checker', 'security', 'researcher', 'lead'] as const) expect(leanToolsFor(role, NONE, [])).toContain('SubagentHandback')
  // Researchers keep a shell (the policy still holds them read-only).
  expect(leanToolsFor('researcher', NONE, ALL_TOOLS)).toContain('Bash')
  // A reviewer never gets file-editing tools; only a researcher has the web by default.
  expect(leanToolsFor('checker', NONE, ALL_TOOLS)).not.toContain('Edit')
  expect(leanToolsFor('researcher', NONE, ALL_TOOLS)).toContain('WebSearch')
  expect(ROLE_BASE_TOOLS.lead).toContain('Agent')
})

test('connector tools and the web arrive only when granted, once each', () => {
  const granted = leanToolsFor('worker', { ...NONE, connectors: ['Gmail'], isWebAllowed: true }, ALL_TOOLS)
  expect(granted).toContain('mcp__gmail__search_threads')
  expect(granted).toContain('WebFetch')
  expect(granted.some(tool => tool.startsWith('mcp__notion__'))).toBe(false)
  expect(new Set(granted).size).toBe(granted.length)
  // A granted connector cannot smuggle in the director's own tools.
  expect(leanToolsFor('worker', { ...NONE, connectors: ['director'] }, ALL_TOOLS)).not.toContain('mcp__director__plan_submit')
})

// --- lean agents at assign time

test('every work order gets its own lean agent type, hidden from the Director', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  await approvedSolo($)
  const assigned = await $.tool.call({ ...ORDER, connectors: ['gmail'], effort: 'low' })
  expect(assigned.result).toContain('registered')
  expect(assigned.result).toContain('subagent_type "director:worker"')
  const order = w.registered.find(one => one.name.startsWith('wo-fixer-'))
  expect(order).toBeDefined()
  expect(order?.omitClaudeMd).toBe(true)
  expect(order?.maxTurns).toBe(200)
  expect(order?.effort).toBe('low')
  expect(order?.tools).toContain('mcp__gmail__search_threads')
  expect(order?.tools).not.toContain('mcp__notion__search')
  expect(order?.tools).not.toContain('WebFetch')
  expect(order?.name).toMatch(/^[a-z0-9-]{1,64}$/)
  // The spawn hook swaps the type in.
  await spawn($, 'Fixer', 'director:worker')
  expect(w.spawnTypes.at(-1)).toBe(`director:${order?.name}`)
  // The role types are lean too.
  const worker = w.registered.find(one => one.name === 'worker')
  expect(worker?.omitClaudeMd).toBe(true)
  expect(worker?.tools).not.toContain('mcp__gmail__search_threads')
})

test('when the per-order type cannot be registered, the all-tools fallback is used', async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  // The all-tools twin is registered at session start, with no tool list.
  const full = w.registered.find(one => one.name === 'worker-full')
  expect(full).toBeDefined()
  expect(full?.tools).toBe(undefined)
  await approvedSolo($)
  w.isRegisterBroken = true
  const assigned = await $.tool.call({ ...ORDER, connectors: ['gmail'] })
  expect(assigned.result).toContain('registered')
  const started = await spawn($, 'Fixer', 'director:worker')
  expect(started.deny).toBe(undefined)
  expect(w.spawnTypes.at(-1)).toBe('director:worker-full')
})

test('work-order agent types are never offered to any loop', async ($, on) => {
  world(on)
  await turnOn($)
  const base = { description: 'x', source: 'plugin', provider: { plugin: 'director', tier: 'user' } as const }
  expect((await $.agent.offer({ ...base, agent: 'director:wo-fixer-ab12' })).isOffered).toBe(false)
  expect((await $.agent.offer({ ...base, agent: 'director:worker-full' })).isOffered).toBe(false)
  expect((await $.agent.offer({ ...base, agent: 'director:lead' })).isOffered).toBe(true)
})

// --- the fair meter and the dollar budget

// A step is a stream: read it to its end and take the result.
async function drive($: Engine, input: typeof STEP) {
  const stream = $.turn.step(input)
  for await (const _chunk of stream) void _chunk

  return stream.result
}

const STEP = { turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 1 }

function stepWith(on: On, usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number }) {
  on('turn.step', async function* (_$, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: { ...usage, model: 'claude-opus-5-5' } }
  })
}

test('effective tokens leave out cached re-reads; the total keeps them', async ($, on) => {
  world(on)
  stepWith(on, { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 10_000, cache_creation_input_tokens: 400 })
  await approvedSolo($)
  await drive($, STEP)
  const status = await run($, 'status')
  expect(status.text).toContain('effective tokens: 550')
  expect(status.text).toContain('total counted: 11k')
})

test('spending counts from the plan approval (the baseline)', () => {
  const meter: Meter = { tokens: 1000, costUsd: 3, rateLimitPct: null, directorTokens: 0, directorContext: 0, effectiveTokens: 400, baseline: { costUsd: 2, tokens: 600, effectiveTokens: 100 } }
  expect(spentSince(meter)).toEqual({ costUsd: 1, tokens: 400, effectiveTokens: 300 })
  const plan = { budgetUsd: 2, budgetTokens: null } as Plan
  expect(budgetRatio(plan, meter)).toBe(0.5)
  expect(budgetRatio({ budgetUsd: null, budgetTokens: 600 } as Plan, meter)).toBe(0.5)
  expect(budgetRatio({ budgetUsd: null, budgetTokens: null } as Plan, meter)).toBe(null)
})

test('cache writes are priced at the cache-write rate', () => {
  expect(costOf('opus', { input: 0, output: 0, cacheRead: 0, cacheWrite: 1_000_000 })).toBe(5)
  expect(costOf('haiku', { input: 0, output: 0, cacheRead: 1_000_000, cacheWrite: 0 })).toBe(0.01)
})

// Opus 5.5: $4 in, $20 out per million: 100k output = $2.
const BIG = { input_tokens: 0, output_tokens: 100_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

test('a dollar budget warns at 80% and pauses at 100%', async ($, on) => {
  world(on)
  stepWith(on, { ...BIG, output_tokens: 85_000 })
  await approvedSolo($, { budgetUsd: 2 })
  await drive($, STEP)
  let status = await run($, 'status')
  expect(status.text).not.toContain('PAUSED')
  expect(status.text).toContain('of $2.00 budget since approval')
  await drive($, { ...STEP, index: 1 })
  status = await run($, 'status')
  expect(status.text).toContain('PAUSED (budget reached')
})

test('resume over budget keeps the pause and explains; /director budget raises it and resumes', async ($, on) => {
  world(on)
  stepWith(on, BIG)
  await approvedSolo($, { budgetUsd: 1 })
  await drive($, STEP)
  const stuck = await run($, 'resume')
  expect(stuck.text).toContain('Still over budget')
  expect(stuck.text).toContain('$2.00 spent of a $1.00 budget')
  expect(stuck.text).toContain('/director budget')
  expect((await run($, 'status')).text).toContain('PAUSED')
  expect((await run($, 'budget nonsense')).text).toContain('Usage')
  const raised = await run($, 'budget 10')
  expect(raised.text).toContain('Budget set to $10.00')
  expect(raised.text).toContain('resumed')
  const status = await run($, 'status')
  expect(status.text).not.toContain('PAUSED')
  expect(status.text).toContain('of $10.00 budget')
})

// --- restart-proof

const SAVED_PLAN = {
  id: 'fix-1', version: 1, title: 'Fix the footer link', goal: 'g', scale: 'solo',
  challenge: { objection: 'o', alternatives: ['a'], approach: 'full' }, dependencies: [], estimate: null,
  definitionOfDone: ['one'], leads: [], grants: NONE, checkerModel: 'haiku', security: { isNeeded: false, model: 'sonnet', reason: '' },
  budgetUsd: 5, budgetTokens: null, summary: 's', approvedAt: 10, finalApprovedAt: null, baseBranch: null,
}

function startWorld(on: On, saved: Record<string, unknown> | null, isModeOn = true): World {
  const w = world(on)
  if (isModeOn) w.files.set('/proj/.director/mode.json', JSON.stringify({ isOn: true, sessionId: 'session-a', at: 1 }))
  if (saved !== null) w.files.set('/proj/.director/state.json', JSON.stringify(saved))
  on('prompt.submit', (_$, e) => ({ text: e.text, context: e.context ?? [] }))

  return w
}

const START = { cwd: '/proj', surface: 'terminal' as const, isInteractive: true }

test('session start restores an unfinished plan on its own and tells the Director', async ($, on) => {
  startWorld(on, {
    savedAt: 1,
    plan: SAVED_PLAN,
    agents: { a1: { id: 'a1', name: 'Fixer', role: 'worker', parentId: null, leadName: null, status: 'running', reports: [], trail: [], calls: [], tasks: [{ text: 'Fix the link', status: 'doing', note: '' }], model: 'haiku', grants: NONE } },
    meter: { tokens: 10, costUsd: 1, rateLimitPct: null, directorTokens: 0, directorContext: 0, effectiveTokens: 5, baseline: { costUsd: 0.5, tokens: 0, effectiveTokens: 0 } },
  })
  await $.session.start(START)
  const status = await run($, 'status')
  expect(status.text).toContain('Plan: Fix the footer link')
  const prompt = await $.prompt.submit({ text: 'where are we?' })
  const context = (prompt.context ?? []).join('\n')
  expect(context).toContain('RECOVERY after a restart')
  expect(context).toContain('interrupted agents [Fixer]')
  // Told once only.
  const again = await $.prompt.submit({ text: 'and now?' })
  expect((again.context ?? []).join('\n')).not.toContain('RECOVERY after a restart')
})

test('a delivered plan, or a mode that is off, is not restored', async ($, on) => {
  startWorld(on, { savedAt: 1, plan: { ...SAVED_PLAN, finalApprovedAt: 20 } })
  await $.session.start(START)
  expect((await run($, 'status')).text).not.toContain('Plan: Fix the footer link')
})

test('a delivery waiting for the owner is saved first, offered again after a restart, and cleared when decided', async ($, on) => {
  const w = world(on, 'Approve')
  let savedWhileAsking = ''
  await approvedSolo($)
  w.choice = 'Changes needed'
  w.onAsk = () => {
    savedWhileAsking = w.files.get('/proj/.director/state.json') ?? ''
  }
  await $.tool.call({
    tool: 'mcp__director__deliver',
    summary: 'Link fixed',
    checks: [{ status: 'verified', evidence: 'opened /about' }, { status: 'untested', evidence: '' }],
    security: 'none',
    risks: [],
  })
  expect(savedWhileAsking).toContain('"pendingDelivery"')
  expect(savedWhileAsking).toContain('Link fixed')
  // The owner answered, so nothing is pending any more.
  expect(w.files.get('/proj/.director/state.json')).toContain('"pendingDelivery": null')
})

test('recovery tells the Director a delivery was pending', async ($, on) => {
  startWorld(on, { savedAt: 1, plan: SAVED_PLAN, agents: {}, pendingDelivery: { summary: 'Link fixed', checks: [] } })
  await $.session.start(START)
  const context = ((await $.prompt.submit({ text: 'hi' })).context ?? []).join('\n')
  expect(context).toContain('A delivery was pending')
  expect(context).toContain('Link fixed')
})

// --- the owner's dashboard picks for the Director itself

test('settingsOf keeps valid picks and falls back on anything else', () => {
  expect(settingsOf(undefined)).toEqual({ model: 'opus', effort: 'max', style: 'adhd' })
  expect(settingsOf({ model: 'sonnet', effort: 'high', style: 'normal' })).toEqual({ model: 'sonnet', effort: 'high', style: 'normal' })
  expect(settingsOf({ model: 'gpt', effort: 'turbo', style: 'loud' })).toEqual({ model: 'opus', effort: 'max', style: 'adhd' })
})

test('the Director runs on the model and effort the owner picked, remembered across sessions', async ($, on) => {
  const w = world(on)
  w.store.set('settings', { model: 'sonnet', effort: 'high', style: 'normal' })
  const seen: { model: string; effort?: unknown }[] = []
  on('turn.step', async function* (_$, e) {
    seen.push({ model: e.model, effort: e.effort })

    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: e.model } }
  })
  on('prompt.submit', (_$, e) => ({ text: e.text, context: e.context ?? [] }))
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  await turnOn($)
  await drive($, STEP)
  expect(seen.at(-1)).toEqual({ model: 'claude-sonnet-5-5', effort: 'high' })
  // The normal style adds no ADHD rules; the ADHD style does.
  const plainPrompt = await $.prompt.submit({ text: 'hello' })
  expect(JSON.stringify(plainPrompt)).not.toContain('ADHD')
})

test('the ADHD style is the default and shapes the Director', async ($, on) => {
  world(on)
  await $.session.start({ cwd: '/proj', surface: 'terminal', isInteractive: true })
  const started = await turnOn($)
  expect(JSON.stringify(started)).toContain("Owner's reading style: ADHD")
})
