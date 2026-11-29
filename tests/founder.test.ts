import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const PRESENTATION = { isFullscreen: true, columns: 160 }

// The engine may spell paths C:\proj\... (Windows); key the fake files by /proj/....
const plain = (path: string) => path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

type World = { choice: string; written: Map<string, string>; spawned: string[] }

// A project at /proj, not a git repository. The owner answers every picker
// with `w.choice`; the engine starts any agent asked for, as agent_<n>.
function world(on: On, choice = 'Approve'): World {
  const w: World = { choice, written: new Map(), spawned: [] }
  mock.clock(on, { now: 1_000_000 })
  on('session.root', () => ({ value: '/proj' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('fs.exists', (_$, e) => ({ value: w.written.has(plain(e.path)) }))
  on('fs.read', (_$, e) => ({ value: w.written.get(plain(e.path)) ?? '' }))
  on('fs.write', (_$, e) => {
    w.written.set(plain(e.path), e.text)

    return { value: undefined }
  })
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: 'not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('tool.call', { tool: 'AskUserQuestion' }, (_$, e) => {
    const asked = (e.questions ?? []).map(one => one.question)

    return { result: { questions: e.questions, answers: Object.fromEntries(asked.map(question => [question, w.choice])) } }
  })
  on('agent.spawn', (_$, e) => {
    const agentId = `agent_${w.spawned.length + 1}`
    w.spawned.push(e.description)

    return { agentId, model: typeof e.model === 'string' ? e.model : 'sonnet' }
  })

  return w
}

async function turnOn($: Engine) {
  return $.command.run({ command: 'director', args: '', origin: { kind: 'composer' }, presentation: PRESENTATION })
}

const ESTIMATE = { tokens: { low: 200_000, high: 600_000 }, minutes: { low: 20, high: 60 }, external: [], confidence: 'medium', basis: 'one small form' }

const PLAN = {
  title: 'Signup form',
  goal: 'Visitors can sign up with an email address.',
  scale: 'team',
  dependencies: [],
  estimate: ESTIMATE,
  definitionOfDone: ['The form saves a valid email', 'Invalid emails show an error'],
  leads: [{ name: 'UI', area: 'The signup form', model: 'sonnet', modelReason: 'routine UI work' }],
  checkerModel: 'sonnet',
  security: { isNeeded: false, model: 'sonnet', reason: 'no secrets or payments' },
  summary: 'One lead builds the form; a reviewer verifies it.',
}

const CHALLENGE = {
  objection: 'A hosted form service would do this in an hour with no code to maintain.',
  alternatives: ['Embed a hosted form (cheaper, less control)'],
  approach: 'full',
}

function spawnArgs(description: string, subagentType: string, extra: Record<string, unknown> = {}) {
  return {
    tool_use_id: `toolu_${description}`,
    prompt: `Work on ${description}`,
    description,
    subagentType,
    provider: { plugin: 'engine', tier: 'core' } as const,
    parentModel: 'claude-opus-5-5',
    background: true,
    fork: false,
    ...extra,
  }
}

test('a plan without the Director\'s challenge is sent back', async ($, on) => {
  world(on)
  await turnOn($)
  const bare = await $.tool.call({ tool: 'mcp__director__plan_submit', ...PLAN })
  expect(bare.result).toContain('needs your challenge')
  const noAlternative = await $.tool.call({ tool: 'mcp__director__plan_submit', ...PLAN, challenge: { ...CHALLENGE, alternatives: [] } })
  expect(noAlternative.result).toContain('needs your challenge')
})

test('a plan needs an honest estimate, and never builds fully on an unverified dependency', async ($, on) => {
  world(on)
  await turnOn($)
  const noEstimate = await $.tool.call({ tool: 'mcp__director__plan_submit', ...PLAN, challenge: CHALLENGE, estimate: undefined })
  expect(noEstimate.result).toContain('honest estimate')
  const dependencies = [{ name: 'Mars weather API', status: 'unverified', evidence: '' }]
  const full = await $.tool.call({ tool: 'mcp__director__plan_submit', ...PLAN, challenge: CHALLENGE, dependencies })
  expect(full.result).toContain('Unverified critical dependencies')
  const prototype = await $.tool.call({ tool: 'mcp__director__plan_submit', ...PLAN, challenge: { ...CHALLENGE, approach: 'prototype-first' }, dependencies })
  expect(prototype.result).toContain('APPROVED')
})

test('work on logins, payments or personal data gets an Opus security review', async ($, on) => {
  world(on)
  await turnOn($)
  const weak = await $.tool.call({
    tool: 'mcp__director__plan_submit',
    ...PLAN,
    goal: 'Customers pay with a credit card at checkout.',
    challenge: CHALLENGE,
    security: { isNeeded: true, model: 'sonnet', reason: 'payments' },
  })
  expect(weak.result).toContain('must run on opus')
})

test('the owner sees the challenge with the plan, and approves it', async ($, on) => {
  world(on)
  await turnOn($)
  const submitted = await $.tool.call({ tool: 'mcp__director__plan_submit', ...PLAN, challenge: CHALLENGE })
  expect(submitted.result).toContain('APPROVED')
  const pane = await $.ui.mount({
    plugin: 'director',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'director',
    props: { title: '✻ Director', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  })
  expect(await pane.find({ type: 'Text', text: /A hosted form service/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /Alternative: Embed a hosted form/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /Director's recommendation/ })).toBeDefined()
  await pane.press({ key: 'tab-strategy' })
  expect(await pane.find({ type: 'Text', text: /Invalid emails show an error/ })).toBeDefined()
  await pane.unmount()
})

test('a re-plan the owner rejects leaves the approved plan in force', async ($, on) => {
  const w = world(on)
  await turnOn($)
  await $.tool.call({ tool: 'mcp__director__plan_submit', ...PLAN, challenge: CHALLENGE })
  w.choice = 'Change something'
  const replan = await $.tool.call({ tool: 'mcp__director__plan_submit', ...PLAN, title: 'Signup form v2', challenge: CHALLENGE })
  expect(replan.result).toContain('previously approved plan stays in force')
  const status = await $.tool.call({ tool: 'mcp__director__status' })
  expect(status.result).toContain('Plan: Signup form (team, v1) — approved')
})

async function approvedPlan($: Engine, extra: Record<string, unknown> = {}) {
  await turnOn($)
  await $.tool.call({ tool: 'mcp__director__plan_submit', ...PLAN, challenge: CHALLENGE, ...extra })
}

test('delivery needs one check per definition-of-done item', async ($, on) => {
  world(on)
  await approvedPlan($)
  const short = await $.tool.call({
    tool: 'mcp__director__deliver',
    summary: 'Form built',
    checks: [{ status: 'verified', evidence: 'npm test: 4 passed' }],
    security: 'no findings',
    risks: [],
  })
  expect(short.result).toContain('one check per definition-of-done item')
})

test('"verified" needs evidence, and a failed item blocks delivery', async ($, on) => {
  world(on)
  await approvedPlan($)
  const unproven = await $.tool.call({
    tool: 'mcp__director__deliver',
    summary: 'Form built',
    checks: [{ status: 'verified', evidence: '' }, { status: 'untested', evidence: '' }],
    security: 'no findings',
    risks: [],
  })
  expect(unproven.result).toContain('no evidence')
  const failed = await $.tool.call({
    tool: 'mcp__director__deliver',
    summary: 'Form built',
    checks: [{ status: 'verified', evidence: 'npm test: 4 passed' }, { status: 'failed', evidence: 'no error shown' }],
    security: 'no findings',
    risks: [],
  })
  expect(failed.result).toContain('BLOCKED')
  expect(failed.result).toContain('Invalid emails show an error')
})

test('a planned security review must report before delivery', async ($, on) => {
  world(on)
  await approvedPlan($, { security: { isNeeded: true, model: 'opus', reason: 'stores emails' } })
  const delivered = await $.tool.call({
    tool: 'mcp__director__deliver',
    summary: 'Form built',
    checks: [{ status: 'verified', evidence: 'npm test: 4 passed' }, { status: 'untested', evidence: '' }],
    security: 'not run',
    risks: [],
  })
  expect(delivered.result).toContain('no security worker has reported')
})

test('an approved delivery writes a report and the project memory', async ($, on) => {
  const w = world(on)
  await approvedPlan($)
  await $.tool.call({ tool: 'mcp__director__evidence', claim: 'Email validation uses the WHATWG pattern', kind: 'verified', source: 'src/form.ts:12', impact: 'high' })
  const delivered = await $.tool.call({
    tool: 'mcp__director__deliver',
    summary: 'Form built',
    checks: [{ status: 'verified', evidence: 'npm test: 4 passed' }, { status: 'untested', evidence: '' }],
    security: 'no findings',
    risks: ['error copy not reviewed'],
  })
  expect(delivered.result).toContain('APPROVED')
  const report = [...w.written.entries()].find(([path]) => path.includes('/.director/reports/'))?.[1] ?? ''
  expect(report).toContain('VERIFIED: The form saves a valid email')
  expect(report).toContain('Evidence: npm test: 4 passed')
  expect(report).toContain('UNTESTED: Invalid emails show an error')
  expect(report).toContain('Objection: A hosted form service')
  expect(report).toContain('API-equivalent')
  const memory = JSON.parse(w.written.get('/proj/.director/project.json') ?? '{}') as { tasks: { title: string; deliveredAt: number | null }[]; evidence: { id: string }[] }
  expect(memory.tasks[0]?.title).toBe('Signup form')
  expect(memory.tasks[0]?.deliveredAt).not.toBe(null)
  expect(memory.evidence[0]?.id).toBe('E1')
})

test('the project memory reaches the Director in the next session', async ($, on) => {
  const w = world(on)
  w.written.set(
    '/proj/.director/project.json',
    JSON.stringify({
      version: 1,
      updatedAt: 1,
      tasks: [{ planId: 'p1', title: 'Mars weather site', goal: 'Show Mars weather', scale: 'team', approvedAt: 1, deliveredAt: 2, summary: 'Static site with the latest verified readings' }],
      evidence: [{ id: 'E4', planId: 'p1', claim: 'InSight stopped sending data in 2022', kind: 'verified', source: 'nasa.gov, read 2026-10-01', impact: 'high', by: 'Researcher', at: 1, supersededBy: null }],
      decisions: [],
      deliverables: [],
      approvals: [],
    }),
  )
  const ran = await turnOn($)
  expect(ran.context?.[1]).toContain('PROJECT MEMORY')
  expect(ran.context?.[1]).toContain('InSight stopped sending data in 2022')
  const next = await $.tool.call({ tool: 'mcp__director__evidence', claim: 'A second source', kind: 'inference', source: 'E4', impact: 'low' })
  expect(next.result).toContain('E5')
})

// The engine beneath for a session with a known id, sharing one file store.
function sessionWorld(on: On, files: Map<string, string>, sessionId: () => string) {
  mock.clock(on, { now: 3_000_000 })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('tool.register', (_$, e) => ({ value: { tool: `mcp__director__${e.name}` } }))
  on('agent.register', (_$, e) => ({ value: { agent: `director:${e.name}` } }))
  on('ui.close', () => ({ value: undefined }))
  on('session.root', () => ({ value: '/proj' }))
  on('session.id', () => ({ value: sessionId() }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('fs.exists', (_$, e) => ({ value: files.has(plain(e.path)) }))
  on('fs.read', (_$, e) => ({ value: files.get(plain(e.path)) ?? '' }))
  on('fs.write', (_$, e) => {
    files.set(plain(e.path), e.text)

    return { value: undefined }
  })
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: 'not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }))
}

const START = { cwd: '/proj', surface: 'terminal' as const, isInteractive: true }

test('a resumed session comes back with Director mode on; a new session does not', async ($, on) => {
  const files = new Map<string, string>()
  files.set('/proj/.director/mode.json', JSON.stringify({ isOn: true, sessionId: 'session-a', at: 1 }))
  let sessionId = 'session-a'
  sessionWorld(on, files, () => sessionId)
  await $.session.start(START)
  const resumed = await $.command.run({ command: 'director', args: 'status', origin: { kind: 'composer' }, presentation: PRESENTATION })
  expect(resumed.text).toContain('Director mode: ON')
  // With the rules re-armed, the Director still may not edit files.
  const edit = await $.tool.call({ tool: 'Write', file_path: '/proj/a.txt', content: 'x' })
  expect(edit.deny).toContain('manager only')
  sessionId = 'session-b'
  await $.command.run({ command: 'director', args: 'off', origin: { kind: 'composer' }, presentation: PRESENTATION })
  expect(files.get('/proj/.director/mode.json')).toContain('"isOn":false')
  expect(files.get('/proj/.director/.gitignore')).toContain('mode.json')
})

test('a brand-new session in the same project starts with Director mode off', async ($, on) => {
  const files = new Map<string, string>()
  files.set('/proj/.director/mode.json', JSON.stringify({ isOn: true, sessionId: 'session-a', at: 1 }))
  sessionWorld(on, files, () => 'session-new')
  await $.session.start(START)
  const fresh = await $.command.run({ command: 'director', args: 'status', origin: { kind: 'composer' }, presentation: PRESENTATION })
  expect(fresh.text).toContain('Director mode: off')
})
