import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const PRESENTATION = { isFullscreen: true, columns: 160 }

// The engine beneath the mod: a project at /proj that is not a git repository.
function world(on: On) {
  mock.clock(on, { now: 1_000_000 })
  on('session.root', () => ({ value: '/proj' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: 'not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }))
}

async function turnOn($: Engine) {
  return $.command.run({ command: 'director', args: '', origin: { kind: 'composer' }, presentation: PRESENTATION })
}

test('/director turns Director mode on and hands the model the protocol', async ($, on) => {
  world(on)
  const ran = await turnOn($)
  expect(ran.text).toContain('Director mode on')
  expect(ran.context?.[0]).toContain('You are the DIRECTOR')
})

test('in Director mode the Director cannot edit files', async ($, on) => {
  world(on)
  let isEdited = false
  on('tool.call', { tool: 'Edit' }, () => {
    isEdited = true

    return { result: 'edited' }
  })
  await turnOn($)
  const called = await $.tool.call({ tool: 'Edit', file_path: '/proj/a.ts', old_string: 'a', new_string: 'b' })
  expect(called.deny).toContain('manager only')
  expect(isEdited).toBe(false)
})

test('with Director mode off, nothing is gated', async ($, on) => {
  world(on)
  on('tool.call', { tool: 'Edit' }, () => ({ result: 'edited' }))
  const called = await $.tool.call({ tool: 'Edit', file_path: '/proj/a.ts', old_string: 'a', new_string: 'b' })
  expect(called.deny).toBe(undefined)
})

test('no lead starts before the owner approves a plan', async ($, on) => {
  world(on)
  await turnOn($)
  const started = await $.agent.spawn({
    tool_use_id: 'toolu_1',
    prompt: 'Build the form',
    description: 'UI',
    subagentType: 'director:lead',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-5',
    background: true,
    fork: false,
  })
  expect(started.deny).toContain('No approved plan')
})

test('a worker that was never registered cannot report or mark tasks', async ($, on) => {
  world(on)
  await turnOn($)
  const marked = await $.tool.call({ tool: 'mcp__director__task', n: 1, status: 'done', agentId: 'agent_x' })
  expect(marked.result).toContain('no registered work order')
})

const SURFACES = ['terminal', 'desktop', 'mobile'] as const

test('the dashboard and the HUD draw on every screen the owner uses', async ($, on) => {
  world(on)
  await turnOn($)
  for (const surface of SURFACES) {
    const pane = await $.ui.mount({
      plugin: 'director',
      surface,
      component: 'Pane',
      requestId: 'director',
      props: { title: '✻ Director', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
    })
    expect(await pane.find({ type: 'Text', text: /DIRECTOR/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /From idea to verified result/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /Understand/ })).toBeDefined()
    await pane.press({ key: 'tab-overview' })
    const hud = await $.ui.mount({
      plugin: 'director',
      surface,
      component: 'AbovePrompt',
      props: { hasSurvey: false, isWorking: false, maxRows: 3, bodyColumns: 100, scroll: { offset: 0, bodyRows: 3 }, view: {} },
    })
    expect(await hud.find({ type: 'Text', text: /DIRECTOR/ })).toBeDefined()
    expect(await hud.find({ type: 'Text', text: /tell me your idea/ })).toBeDefined()
    await pane.unmount()
    await hud.unmount()
  }
})
