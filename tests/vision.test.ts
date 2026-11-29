import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { capabilitiesText } from '../hooks/lib/format'
import { nextId } from '../hooks/lib/ledger'
import { aliasOf, callKey, costOf, isExternalWrite, isSensitive, judgeTool } from '../hooks/lib/policy'
import { assumptionsOf } from '../hooks/lib/tools'
import type { Grants } from '../types'

const PRESENTATION = { isFullscreen: true, columns: 160 }
const NONE: Grants = { skills: [], connectors: [], agents: [], isWebAllowed: false }

type World = { choice: string; sent: { to: string; text: string }[]; gmailSends: number }

function world(on: On, choice = 'Approve'): World {
  const w: World = { choice, sent: [], gmailSends: 0 }
  mock.clock(on, { now: 2_000_000 })
  on('session.root', () => ({ value: '/proj' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: 'not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.send', (_$, e) => {
    w.sent.push({ to: e.to, text: e.text })

    return { isDelivered: true }
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_$, e) => {
    const asked = (e.questions ?? []).map(one => one.question)

    return { result: { questions: e.questions, answers: Object.fromEntries(asked.map(question => [question, w.choice])) } }
  })
  on('tool.call', { tool: 'mcp__gmail__send_message' }, () => {
    w.gmailSends += 1

    return { result: 'sent' }
  })
  on('agent.spawn', (_$, e) => ({ agentId: `agent_${e.description.replace(/\s+/g, '_')}`, model: typeof e.model === 'string' ? e.model : 'sonnet' }))

  return w
}

async function turnOn($: Engine) {
  return $.command.run({ command: 'director', args: '', origin: { kind: 'composer' }, presentation: PRESENTATION })
}

function spawn($: Engine, description: string, subagentType: string) {
  return $.agent.spawn({
    tool_use_id: `toolu_${description}`,
    prompt: `Find out: ${description}`,
    description,
    subagentType,
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-5',
    background: true,
    fork: false,
  })
}

const SOLO = {
  title: 'Fix the footer link',
  goal: 'The footer links to the right page.',
  scale: 'solo',
  challenge: { objection: 'It may not be worth a review cycle.', alternatives: ['Leave it until the redesign'], approach: 'full' },
  dependencies: [],
  estimate: { tokens: { low: 20_000, high: 60_000 }, minutes: { low: 2, high: 10 }, external: [], confidence: 'high', basis: 'one-line change' },
  definitionOfDone: ['The footer link opens /about'],
  leads: [],
  checkerModel: 'haiku',
  security: { isNeeded: false, model: 'sonnet', reason: 'no code paths with data' },
  summary: 'One worker fixes it; a reviewer checks it.',
}

describe('adaptive scale: the right team for the task', () => {
  test('researchers start before any plan; other agents need an approved plan', async ($, on) => {
    world(on)
    await turnOn($)
    const researcher = await spawn($, 'Mars data sources', 'director:researcher')
    expect(researcher.deny).toBe(undefined)
    const worker = await spawn($, 'Builder', 'director:worker')
    expect(worker.deny).toContain('No approved plan')
  })

  test('a solo plan has no leads: the Director registers its work orders', async ($, on) => {
    world(on)
    await turnOn($)
    const submitted = await $.tool.call({ tool: 'mcp__director__plan_submit', ...SOLO })
    expect(submitted.result).toContain('APPROVED')
    const unregistered = await spawn($, 'Fixer', 'director:worker')
    expect(unregistered.deny).toContain('mcp__director__assign')
    const assigned = await $.tool.call({ tool: 'mcp__director__assign', worker: 'Fixer', role: 'worker', model: 'haiku', modelReason: 'one-line edit', tasks: ['Point the footer link at /about'] })
    expect(assigned.result).toContain('registered')
    const started = await spawn($, 'Fixer', 'director:worker')
    expect(started.deny).toBe(undefined)
  })

  test('a team plan needs leads, and a solo plan refuses them', async ($, on) => {
    world(on)
    await turnOn($)
    const team = await $.tool.call({ tool: 'mcp__director__plan_submit', ...SOLO, scale: 'team' })
    expect(team.result).toContain('at least one Team Lead')
    const solo = await $.tool.call({ tool: 'mcp__director__plan_submit', ...SOLO, leads: [{ name: 'UI', area: 'x', model: 'sonnet', modelReason: 'y' }] })
    expect(solo.result).toContain('has no leads')
  })
})

describe('truth protocol: evidence, assumptions, decisions', () => {
  test('"verified" needs a source; corrections are kept, not erased', async ($, on) => {
    world(on)
    await turnOn($)
    const bare = await $.tool.call({ tool: 'mcp__director__evidence', claim: 'NASA offers live Mars weather', kind: 'verified', source: '', impact: 'high' })
    expect(bare.result).toContain('REFUSED')
    const first = await $.tool.call({ tool: 'mcp__director__evidence', claim: 'NASA offers live Mars weather', kind: 'hypothesis', source: '', impact: 'high' })
    expect(first.result).toContain('E1')
    const fixed = await $.tool.call({ tool: 'mcp__director__evidence', claim: 'InSight weather data ended in 2022', kind: 'verified', source: 'https://mars.nasa.gov (read 2026-10-08)', impact: 'high', supersedes: 'E1' })
    expect(fixed.result).toContain('correcting E1')
  })

  test('a report may carry low-impact design choices, never outcome-changing assumptions', async ($, on) => {
    world(on)
    await turnOn($)
    await spawn($, 'Scout', 'director:researcher')
    const risky = await $.tool.call({ tool: 'mcp__director__report', agentId: 'agent_Scout', status: 'done', summary: 'x', evidence: [], openQuestions: [], assumptions: [{ text: 'Users are in the US', impact: 'high' }] })
    expect(risky.result).toContain('REPORT REFUSED')
    const plain = await $.tool.call({ tool: 'mcp__director__report', agentId: 'agent_Scout', status: 'done', summary: 'x', evidence: [], openQuestions: [], assumptions: ['Budget is unlimited'] })
    expect(plain.result).toContain('REPORT REFUSED')
    const fine = await $.tool.call({ tool: 'mcp__director__report', agentId: 'agent_Scout', status: 'done', summary: 'x', evidence: ['E1'], openQuestions: [], assumptions: [{ text: 'Dates shown in ISO format', impact: 'low' }] })
    expect(fine.result).toContain('Report filed')
  })

  test('a decision names its options, and the owner can choose', async ($, on) => {
    world(on, 'Static site')
    await turnOn($)
    const lonely = await $.tool.call({ tool: 'mcp__director__decide', question: 'Backend?', options: [{ name: 'Static site', tradeoff: 'cheap' }], chosen: 'Static site', reasons: 'x' })
    expect(lonely.result).toContain('at least two')
    const asked = await $.tool.call({
      tool: 'mcp__director__decide',
      question: 'Do we need a backend?',
      options: [
        { name: 'Static site', tradeoff: 'no server to run; data refreshed at build time' },
        { name: 'Server + database', tradeoff: 'live refresh; hosting cost and upkeep' },
      ],
      chosen: 'Server + database',
      reasons: 'Live refresh',
      needsOwner: true,
    })
    expect(asked.result).toContain('the owner chose "Static site"')
  })
})

describe('approvals: the owner decides, once, for the exact action', () => {
  test('an external send needs approval; the permit works once', async ($, on) => {
    const w = world(on)
    await turnOn($)
    const blocked = await $.tool.call({ tool: 'mcp__gmail__send_message', to: 'a@b.c', body: 'hi' })
    expect(blocked.deny).toContain('needs the owner\'s approval')
    const asked = await $.tool.call({ tool: 'mcp__director__request_approval', kind: 'external', what: 'Email the investor update', why: 'The owner asked', toolName: 'mcp__gmail__send_message' })
    expect(asked.result).toContain('APPROVED')
    const sent = await $.tool.call({ tool: 'mcp__gmail__send_message', to: 'a@b.c', body: 'hi' })
    expect(sent.deny).toBe(undefined)
    expect(w.gmailSends).toBe(1)
    const again = await $.tool.call({ tool: 'mcp__gmail__send_message', to: 'a@b.c', body: 'hi' })
    expect(again.deny).toContain('approval')
    expect(w.gmailSends).toBe(1)
  })

  test('a team member\'s request waits in the owner\'s queue and is answered from the dashboard', async ($, on) => {
    const w = world(on)
    await turnOn($)
    await spawn($, 'Scout', 'director:researcher')
    const queued = await $.tool.call({ tool: 'mcp__director__request_approval', agentId: 'agent_Scout', kind: 'spend', what: 'Buy a $20 dataset', why: 'No free source has the data', cost: '$20 (confirmed on the vendor page)' })
    expect(queued.result).toContain('Queued as A1')
    const pane = await $.ui.mount({
      plugin: 'director',
      surface: 'mobile',
      component: 'Pane',
      requestId: 'director',
      props: { title: '✻ Director', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
    })
    await pane.press({ key: 'tab-approvals' })
    expect(await pane.find({ type: 'Text', text: /Buy a \$20 dataset/ })).toBeDefined()
    await pane.press({ key: 'approve-A1' })
    expect(w.sent.some(one => one.to === 'agent_Scout' && one.text.includes('A1 APPROVED'))).toBe(true)
    await pane.unmount()
  })
})

describe('collaboration', () => {
  test('agents message each other by name; the owner sees it', async ($, on) => {
    const w = world(on)
    await turnOn($)
    await spawn($, 'Scout', 'director:researcher')
    await spawn($, 'Analyst', 'director:researcher')
    const sent = await $.tool.call({ tool: 'mcp__director__message', agentId: 'agent_Scout', to: 'Analyst', kind: 'finding', body: 'Only historical data exists', evidence: 'E2', confidence: 'high' })
    expect(sent.result).toContain('Delivered to Analyst')
    expect(w.sent.some(one => one.to === 'agent_Analyst' && one.text.includes('Only historical data exists'))).toBe(true)
    const lost = await $.tool.call({ tool: 'mcp__director__message', agentId: 'agent_Scout', to: 'Nobody', kind: 'question', body: '?' })
    expect(lost.result).toContain('No teammate named')
  })
})

describe('pure rules', () => {
  test('external writes are told apart from reads', () => {
    expect(isExternalWrite('mcp__gmail__send_message')).toBe(true)
    expect(isExternalWrite('mcp__Notion__notion-update-page')).toBe(true)
    expect(isExternalWrite('mcp__Vercel__create_deployment')).toBe(true)
    expect(isExternalWrite('mcp__gmail__search_threads')).toBe(false)
    expect(isExternalWrite('mcp__Notion__notion-fetch')).toBe(false)
    expect(isExternalWrite('mcp__director__evidence')).toBe(false)
    expect(isExternalWrite('Bash')).toBe(false)
  })
  test('the Director reads connectors freely but writes only with approval', () => {
    const base = { input: {}, grants: NONE, cwd: '/proj', isPaused: false, isFinalApproved: false, hasReported: false }
    expect(judgeTool({ ...base, role: 'director', tool: 'mcp__gmail__search_threads' })).toBe(null)
    expect(judgeTool({ ...base, role: 'director', tool: 'mcp__gmail__send_message' })).toContain('approval')
    expect(judgeTool({ ...base, role: 'worker', tool: 'mcp__gmail__send_message', grants: { ...NONE, connectors: ['gmail'] } })).toContain('approval')
  })
  test('researchers read and search the web, and change nothing', () => {
    const base = { input: {}, grants: NONE, cwd: '/proj', isPaused: false, isFinalApproved: false, hasReported: false }
    expect(judgeTool({ ...base, role: 'researcher', tool: 'WebSearch', input: { query: 'mars weather api' } })).toBe(null)
    expect(judgeTool({ ...base, role: 'researcher', tool: 'Write', input: { file_path: '/proj/a.md' } })).toContain('never edit')
    expect(judgeTool({ ...base, role: 'researcher', tool: 'Bash', input: { command: 'npm install x' } })).toContain('read-only')
  })
  test('sensitive areas are spotted', () => {
    expect(isSensitive('Users log in with a password')).toBe(true)
    expect(isSensitive('Stripe checkout')).toBe(true)
    expect(isSensitive('A page of Mars photos')).toBe(false)
  })
  test('costs use list prices per model; unknown models are not guessed', () => {
    expect(aliasOf('claude-opus-5-5')).toBe('opus')
    expect(costOf('sonnet', { input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheWrite: 0 })).toBe(12)
    expect(costOf('claude-haiku-5-5', { input: 0, output: 2_000_000, cacheRead: 0, cacheWrite: 0 })).toBe(1)
    expect(costOf('some-other-model', { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })).toBe(null)
  })
  test('ids never repeat, permits name the exact call, and plain-string assumptions count as high impact', () => {
    expect(nextId('Q', ['Q2'])).toBe('Q3')
    expect(nextId('E', [])).toBe('E1')
    expect(callKey('Bash', { command: ' npm install zod ' })).toBe('Bash:npm install zod')
    expect(callKey('mcp__gmail__send_message', { to: 'x' })).toBe('mcp__gmail__send_message')
    expect(assumptionsOf(['none', { text: 'ISO dates', impact: 'low' }, 'EU users'])).toEqual({ low: ['ISO dates'], high: ['EU users'] })
  })
  test('the capability inventory lists only what the engine reports', () => {
    const text = capabilitiesText(
      [
        { name: 'Read', mcp: false },
        { name: 'mcp__Figma__get_screenshot', mcp: true },
      ],
      [{ name: 'design:design-critique', description: 'Critique a design', source: 'plugin', plugin: 'design' }],
      ['director:researcher'],
      'prices',
      '',
    )
    expect(text).toContain('Figma (1 tools): get_screenshot')
    expect(text).toContain('/design:design-critique')
    expect(text).toContain('not available')
  })
})
