import type { Elements, RenderElement } from 'claude-code'

import type { AgentCard, AgentStatus, Approval, DirectorSettings, Effort, Knowledge, LogTone, ModelAlias, Question, Tab } from '../../types'
import {
  PHASE_LABEL,
  STAGES,
  STATUS_ICON,
  TASK_ICON,
  activeAgents,
  bar,
  contextFraction,
  currentTask,
  duration,
  needsOwner,
  overall,
  pendingApprovals,
  percent,
  range,
  stageIndex,
  taskProgress,
  teamCounts,
  tokens,
  usd,
} from './format'
import { KNOWLEDGE_ICON, KNOWLEDGE_LABEL } from './ledger'
import { MODEL_LABEL, PRICES_AS_OF, budgetRatio, isModelAlias, spentSince } from './policy'
import type { Snapshot } from './state'

type Kit = Pick<Elements['mobile'], 'Box' | 'Text' | 'Button'> & {
  Input?: Elements['terminal']['Input'] | undefined
  Svg?: Elements['mobile']['Svg'] | undefined
}

export type Actions = {
  openPane: () => void
  setTab: (tab: Tab) => void
  toggle: (id: string) => void
  ask: (text: string) => void
  approve: (id: string) => void
  reject: (id: string) => void
  setModel: (model: ModelAlias) => void
  setEffort: (effort: Effort) => void
  setStyle: (style: DirectorSettings['style']) => void
}

const STATUS_COLOR: Record<AgentStatus, string> = {
  running: 'claude',
  stalled: 'warning',
  paused: 'warning',
  done: 'success',
  failed: 'error',
}

const TONE_COLOR: Record<LogTone, string> = {
  info: 'text',
  good: 'success',
  warn: 'warning',
  bad: 'error',
}

const KNOWLEDGE_COLOR: Record<Knowledge, string> = {
  verified: 'success',
  inference: 'text',
  assumption: 'warning',
  hypothesis: 'suggestion',
  unknown: 'error',
}

const ROLE_LABEL: Record<AgentCard['role'], string> = {
  director: 'DIRECTOR',
  lead: '◆ LEAD',
  worker: '●',
  checker: '☑ REVIEW',
  security: '⛨ SEC',
  researcher: '🔎 RESEARCH',
  other: '○',
}

// ponytail: set by drawPane on every render from the owner's settings; the
// agents tab reads it too. Pass it down if more tabs start to need it.
let DIRECTOR_LABEL = 'opus 5.5 · max'

const MODEL_CHOICES: readonly ModelAlias[] = ['haiku', 'sonnet', 'opus', 'fable']
const EFFORT_CHOICES: readonly Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

// The owner's picks for the Director itself, as buttons: no typing needed.
function settingsBar(kit: Kit, chosen: DirectorSettings, actions: Actions): RenderElement {
  const { Box, Text, Button } = kit

  return (
    <Box key="settings" flexDirection="column" marginBottom={1}>
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Text dimColor>Director model</Text>
        {MODEL_CHOICES.map(model => (
          <Button key={`model-${model}`} label={MODEL_LABEL[model]} variant={model === chosen.model ? 'primary' : 'secondary'} onPress={() => actions.setModel(model)} />
        ))}
      </Box>
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Text dimColor>Effort</Text>
        {EFFORT_CHOICES.map(effort => (
          <Button key={`effort-${effort}`} label={effort} variant={effort === chosen.effort ? 'primary' : 'secondary'} onPress={() => actions.setEffort(effort)} />
        ))}
        <Text dimColor>Style</Text>
        <Button key="style-adhd" label="ADHD" variant={chosen.style === 'adhd' ? 'primary' : 'secondary'} onPress={() => actions.setStyle('adhd')} />
        <Button key="style-normal" label="Normal" variant={chosen.style === 'normal' ? 'primary' : 'secondary'} onPress={() => actions.setStyle('normal')} />
      </Box>
    </Box>
  )
}

function modelLabel(model: string): string {
  return isModelAlias(model) ? MODEL_LABEL[model] : model
}

function ago(now: number, at: number): string {
  return `${duration(now - at)} ago`
}

// A titled card: the editorial building block of every view.
function card(kit: Kit, key: string, title: string, children: RenderElement[], accent = 'subtle', badge = ''): RenderElement {
  const { Box, Text } = kit

  return (
    <Box key={key} flexDirection="column" borderStyle="round" borderColor={accent} paddingX={1} marginBottom={1}>
      <Box flexDirection="row" justifyContent="space-between">
        <Text bold>{title}</Text>
        {badge === '' ? null : <Text color="warning">{badge}</Text>}
      </Box>
      {children}
    </Box>
  )
}

// A progress ring on surfaces that draw SVG; a text bar elsewhere.
function ring(kit: Kit, key: string, fraction: number): RenderElement {
  const { Svg, Text } = kit
  const clamped = Math.min(1, Math.max(0, fraction))
  if (Svg === undefined) {
    return (
      <Text key={key} color="claude">
        {bar(clamped, 8)} {percent(clamped)}
      </Text>
    )
  }
  const radius = 18
  const length = 2 * Math.PI * radius
  const source = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">',
    `<circle cx="24" cy="24" r="${radius}" fill="none" stroke="#D9D3C7" stroke-opacity="0.6" stroke-width="5"/>`,
    `<circle cx="24" cy="24" r="${radius}" fill="none" stroke="#D97757" stroke-width="5" stroke-linecap="round" stroke-dasharray="${(length * clamped).toFixed(1)} ${length.toFixed(1)}" transform="rotate(-90 24 24)"/>`,
    `<text x="24" y="28" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" fill="#9B8F80">${percent(clamped)}</text>`,
    '</svg>',
  ].join('')

  return <Svg key={key} source={source} alt={`${percent(clamped)} complete`} width={48} height={48} />
}

function stat(kit: Kit, key: string, label: string, value: string, note: string, extra: RenderElement | null = null): RenderElement {
  const { Box, Text } = kit

  return (
    <Box key={key} flexDirection="column" borderStyle="round" borderColor="subtle" paddingX={1} minWidth={18} flexGrow={1}>
      <Text dimColor>{label}</Text>
      {extra}
      <Text bold>{value}</Text>
      <Text dimColor wrap="truncate-end">
        {note}
      </Text>
    </Box>
  )
}

function stages(kit: Kit, snap: Snapshot): RenderElement {
  const { Box, Text } = kit
  const at = stageIndex(snap.mode.phase, snap.plan !== null)
  const isDone = snap.mode.phase === 'delivered'

  return (
    <Box key="stages" flexDirection="row" flexWrap="wrap" columnGap={1} marginBottom={1}>
      {STAGES.map((name, index) => {
        const isPast = index < at || isDone
        const isHere = index === at && !isDone

        return (
          <Text key={`stage-${name}`} color={isHere ? 'claude' : isPast ? 'success' : 'inactive'} bold={isHere}>
            {isPast ? '●' : isHere ? '◉' : '○'} {name}
            {index < STAGES.length - 1 ? ' ─' : ''}
          </Text>
        )
      })}
    </Box>
  )
}

function costNote(snap: Snapshot): string {
  const estimate = snap.plan?.estimate
  if (estimate === null || estimate === undefined) return `${tokens(snap.meter.tokens)} tokens`

  return `${tokens(snap.meter.tokens)} of est. ${range(estimate.tokens.low, estimate.tokens.high, tokens)}`
}

// --- the HUD strip above the prompt

export function drawHud(kit: Kit, snap: Snapshot, now: number, actions: Actions): RenderElement {
  const { Box, Text, Button } = kit
  const { mode, meter, plan } = snap
  const progress = overall(snap)
  const owner = needsOwner(snap)
  const active = activeAgents(snap)
  const elapsed = mode.taskStartedAt === null ? null : duration(now - mode.taskStartedAt)
  const busiest = Object.values(snap.agents)
    .filter(card => card.status === 'running' && card.role !== 'lead')
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0]

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Text color="claude" bold>
          ✻ DIRECTOR
        </Text>
        <Text bold wrap="truncate-end">
          {plan?.title ?? 'ready: tell me your idea'}
        </Text>
        <Text dimColor>· {PHASE_LABEL[mode.phase]}</Text>
        {plan === null ? null : (
          <Text>
            <Text color="claude">│ {bar(progress, 6)}</Text> {percent(progress)}
          </Text>
        )}
        {active > 0 ? <Text>│ {active} active</Text> : null}
        {owner > 0 ? <Text color="warning">│ ⚑ {owner} need you</Text> : null}
        {meter.tokens > 0 ? <Text dimColor>│ ≈{usd(meter.costUsd)}</Text> : null}
        {elapsed === null ? null : <Text dimColor>│ {elapsed}</Text>}
        <Button key="hud-open" label="Open dashboard" onPress={() => actions.openPane()} />
      </Box>
      {mode.pausedReason !== null ? <Text color="warning">⏸ Paused: {mode.pausedReason}. Type /director resume to continue.</Text> : null}
      {busiest !== undefined ? (
        <Text dimColor wrap="truncate-end">
          ⟳ {busiest.name}: {busiest.lastAction}
        </Text>
      ) : null}
    </Box>
  )
}

// --- Overview

function approvalCard(kit: Kit, approval: Approval, now: number, actions: Actions): RenderElement {
  const { Box, Text, Button } = kit
  const isPending = approval.status === 'pending'

  return (
    <Box key={`approval-${approval.id}`} flexDirection="column" marginBottom={1}>
      <Text color={isPending ? 'warning' : approval.status === 'approved' ? 'success' : 'error'}>
        {isPending ? '⚑' : approval.status === 'approved' ? '✓' : '✗'} {approval.id} · {approval.kind} · from {approval.fromName} · {ago(now, approval.askedAt)}
      </Text>
      <Text bold>{approval.what}</Text>
      {approval.why === '' ? null : <Text dimColor>Why: {approval.why}</Text>}
      {approval.cost === '' ? null : <Text dimColor>Cost: {approval.cost}</Text>}
      {approval.risk === '' ? null : <Text dimColor>Risk: {approval.risk}</Text>}
      {approval.exact === '' ? null : <Text dimColor>Exact: {approval.exact}</Text>}
      {isPending ? (
        <Box flexDirection="row" columnGap={1}>
          <Button key={`approve-${approval.id}`} label="Approve" variant="primary" onPress={() => actions.approve(approval.id)} />
          <Button key={`reject-${approval.id}`} label="Reject" onPress={() => actions.reject(approval.id)} />
        </Box>
      ) : approval.note === '' ? null : (
        <Text dimColor>Note: {approval.note}</Text>
      )}
    </Box>
  )
}

function welcome(kit: Kit): RenderElement {
  const { Text } = kit

  return card(
    kit,
    'welcome',
    'From idea to verified result',
    [
      <Text key="w1">Tell the Director what you want to achieve: an app, a website, a business question, an email.</Text>,
      <Text key="w2" dimColor>
        It sizes the task, researches what it doesn't know, challenges weak assumptions, recommends one approach and asks for your approval before any work starts.
      </Text>,
      <Text key="w3" dimColor>
        Questions and small writing it answers directly. Bigger work gets the smallest team that can do it well.
      </Text>,
    ],
    'claude',
  )
}

function overviewTab(kit: Kit, snap: Snapshot, now: number, actions: Actions): RenderElement {
  const { Box, Text } = kit
  const { plan } = snap
  const progress = overall(snap)
  const counts = teamCounts(snap)
  const pending = snap.approvals.filter(one => one.status === 'pending')
  const ownerQuestions = snap.questions.filter(one => one.answer === null && one.to === 'owner')
  const shaky = snap.evidence.filter(one => one.impact === 'high' && one.kind !== 'verified' && one.supersededBy === null && (plan === null || one.planId === plan.id))
  const recent = snap.decisions.filter(one => one.supersededBy === null).slice(-4).reverse()
  const elapsed = snap.mode.taskStartedAt === null ? '—' : duration(now - snap.mode.taskStartedAt)
  const estimate = plan?.estimate ?? null

  return (
    <Box flexDirection="column">
      {stages(kit, snap)}
      {plan === null
        ? welcome(kit)
        : card(
            kit,
            'goal',
            plan.title,
            [
              <Text key="goal-text">{plan.goal}</Text>,
              <Text key="goal-chips" dimColor>
                {plan.scale === 'solo' ? 'Solo' : `Team of ${plan.leads.length} lead${plan.leads.length === 1 ? '' : 's'}`} ·{' '}
                {plan.challenge.approach === 'prototype-first' ? 'Prototype first' : 'Full build'} · {PHASE_LABEL[snap.mode.phase]}
                {plan.version > 1 ? ` · plan v${plan.version}` : ''}
              </Text>,
            ],
            'claude',
            plan.approvedAt === null ? 'awaiting your approval' : '',
          )}
      {plan === null && snap.agents !== undefined && Object.keys(snap.agents).length === 0 ? null : (
        <Box key="stats" flexDirection="row" flexWrap="wrap" columnGap={1} marginBottom={1}>
          {stat(kit, 'stat-progress', 'Progress', percent(progress), plan?.finalApprovedAt ? 'delivered' : 'tasks cleared', ring(kit, 'ring', progress))}
          {stat(kit, 'stat-agents', 'Agents', `${activeAgents(snap)} active`, `${counts.leads} leads · ${counts.workers} specialists`)}
          {stat(kit, 'stat-owner', 'Needs you', String(needsOwner(snap)), `${pendingApprovals(snap)} approvals · ${ownerQuestions.length} questions`)}
          {stat(kit, 'stat-cost', 'Cost so far', `≈${usd(snap.meter.costUsd)}`, costNote(snap))}
          {stat(kit, 'stat-time', 'Time', elapsed, estimate === null ? 'no estimate yet' : `est. ${range(estimate.minutes.low, estimate.minutes.high, n => `${n}m`)}`)}
        </Box>
      )}
      {plan === null || plan.summary === ''
        ? null
        : card(kit, 'recommendation', "Director's recommendation", [<Text key="rec">{plan.summary}</Text>], 'claude')}
      {plan === null
        ? null
        : card(
            kit,
            'risks',
            'Risks & alternatives',
            [
              plan.challenge.objection === '' ? (
                <Text key="obj-none" dimColor>
                  No challenge recorded.
                </Text>
              ) : (
                <Text key="obj" color="warning">
                  ⚠ {plan.challenge.objection}
                </Text>
              ),
              ...plan.challenge.alternatives.map((option, index) => (
                <Text key={`alt-${index}`} color="success">
                  ↳ Alternative: {option}
                </Text>
              )),
              ...plan.dependencies
                .filter(one => one.status === 'unverified')
                .map(one => (
                  <Text key={`dep-${one.name}`} color="error">
                    ? Unverified dependency: {one.name}
                  </Text>
                )),
              ...shaky.slice(-4).map(one => (
                <Text key={`shaky-${one.id}`} dimColor>
                  {KNOWLEDGE_ICON[one.kind]} {one.id} {KNOWLEDGE_LABEL[one.kind]}: {one.claim}
                </Text>
              )),
            ],
            'warning',
            'not a yes-man',
          )}
      {pending.length + ownerQuestions.length === 0
        ? null
        : card(
            kit,
            'needs-you',
            'Needs you',
            [
              ...pending.slice(0, 3).map(one => approvalCard(kit, one, now, actions)),
              ...ownerQuestions.map(one => (
                <Text key={`oq-${one.id}`} color="warning">
                  ❓ {one.id}: {one.text}
                </Text>
              )),
            ],
            'warning',
            `${pending.length + ownerQuestions.length}`,
          )}
      {recent.length === 0
        ? null
        : card(
            kit,
            'decisions',
            'Recent decisions',
            recent.map(one => (
              <Text key={`dec-${one.id}`}>
                <Text color={one.status === 'owner-rejected' ? 'error' : one.status === 'awaiting-owner' ? 'warning' : 'success'}>
                  {one.status === 'awaiting-owner' ? '…' : one.status === 'owner-rejected' ? '✗' : '✓'}
                </Text>{' '}
                {one.question} → <Text bold>{one.chosen}</Text> <Text dimColor>· {ago(now, one.at)}</Text>
              </Text>
            )),
          )}
    </Box>
  )
}

// --- Strategy: challenge, dependencies, evidence, decisions

const KNOWLEDGE_ORDER: readonly Knowledge[] = ['verified', 'inference', 'assumption', 'hypothesis', 'unknown']

function strategyTab(kit: Kit, snap: Snapshot, expanded: readonly string[], actions: Actions): RenderElement {
  const { Box, Text, Button } = kit
  const { plan } = snap
  const ledger = snap.evidence.slice(-60)
  const decisions = snap.decisions.slice(-15).reverse()

  return (
    <Box flexDirection="column">
      {plan === null
        ? null
        : card(kit, 'plan-core', plan.title, [
            <Text key="goal">Goal: {plan.goal}</Text>,
            <Text key="dod-h" bold>
              Definition of done
            </Text>,
            ...plan.definitionOfDone.map((item, index) => (
              <Text key={`dod-${index}`}>
                {'  '}
                {index + 1}. {item}
              </Text>
            )),
            ...(plan.dependencies.length === 0
              ? []
              : [
                  <Text key="deps-h" bold>
                    Critical dependencies
                  </Text>,
                  ...plan.dependencies.map(one => (
                    <Text key={`deps-${one.name}`} color={one.status === 'verified' ? 'success' : 'error'}>
                      {'  '}
                      {one.status === 'verified' ? '✓' : '?'} {one.name}
                      {one.evidence === '' ? '' : ` — ${one.evidence}`}
                    </Text>
                  )),
                ]),
          ])}
      {card(
        kit,
        'ledger',
        'Evidence ledger',
        ledger.length === 0
          ? [
              <Text key="ledger-empty" dimColor>
                Nothing recorded yet. Every claim a decision rests on is recorded here, labelled verified, inference, assumption, hypothesis or unknown.
              </Text>,
            ]
          : [
              <Text key="ledger-counts" dimColor>
                {KNOWLEDGE_ORDER.map(kind => `${KNOWLEDGE_ICON[kind]} ${ledger.filter(one => one.kind === kind && one.supersededBy === null).length} ${KNOWLEDGE_LABEL[kind].toLowerCase()}`).join(' · ')}
              </Text>,
              ...KNOWLEDGE_ORDER.flatMap(kind =>
                ledger
                  .filter(one => one.kind === kind)
                  .map(one => (
                    <Box key={`ev-${one.id}`} flexDirection="column">
                      <Text color={one.supersededBy === null ? KNOWLEDGE_COLOR[kind] : 'inactive'} strikethrough={one.supersededBy !== null}>
                        {KNOWLEDGE_ICON[kind]} {one.id} {one.claim}
                        {one.impact === 'high' ? ' ·  high impact' : ''}
                      </Text>
                      <Text dimColor wrap="truncate-end">
                        {'   '}
                        {one.source === '' ? 'no source' : one.source} · {one.by}
                        {one.supersededBy === null ? '' : ` · corrected by ${one.supersededBy}`}
                      </Text>
                    </Box>
                  )),
              ),
            ],
      )}
      {card(
        kit,
        'decision-log',
        'Decisions',
        decisions.length === 0
          ? [
              <Text key="dec-empty" dimColor>
                Consequential choices appear here with the options weighed and why.
              </Text>,
            ]
          : decisions.map(one => {
              const isOpen = expanded.includes(one.id)

              return (
                <Box key={`dl-${one.id}`} flexDirection="column">
                  <Button
                    key={`toggle-${one.id}`}
                    plain
                    label={`${isOpen ? '▾' : '▸'} ${one.id} ${one.question} → ${one.chosen} (${one.status})`}
                    onPress={() => actions.toggle(one.id)}
                  />
                  {isOpen ? (
                    <Box key={`dl-body-${one.id}`} flexDirection="column" paddingLeft={2}>
                      {one.options.map(option => (
                        <Text key={`opt-${one.id}-${option.name}`} color={option.name === one.chosen ? 'success' : 'text'}>
                          {option.name === one.chosen ? '●' : '○'} {option.name}: {option.tradeoff}
                        </Text>
                      ))}
                      <Text dimColor>Why: {one.reasons}</Text>
                      {one.evidence.length > 0 ? <Text dimColor>Evidence: {one.evidence.join(', ')}</Text> : null}
                      {one.risks.length > 0 ? <Text dimColor>Risks: {one.risks.join('; ')}</Text> : null}
                    </Box>
                  ) : null}
                </Box>
              )
            }),
      )}
    </Box>
  )
}

// --- Agents: the team and their conversation

function cardHeader(kit: Kit, card: AgentCard, isOpen: boolean, actions: Actions): RenderElement {
  const { Box, Text, Button } = kit
  const { done, total } = taskProgress(card)
  const label = `${isOpen ? '▾' : '▸'} ${ROLE_LABEL[card.role]} ${card.name} · ${modelLabel(card.model)}`

  return (
    <Box key={`head-${card.id}`} flexDirection="row" columnGap={1} flexWrap="wrap">
      <Button key={`toggle-${card.id}`} plain label={label} onPress={() => actions.toggle(card.id)} />
      <Text color={STATUS_COLOR[card.status]}>
        {STATUS_ICON[card.status]} {card.status}
        {total > 0 ? ` ${done}/${total}` : ''}
      </Text>
    </Box>
  )
}

function cardDetails(kit: Kit, card: AgentCard, now: number, actions: Actions): RenderElement {
  const { Box, Text, Button } = kit
  const ctx = contextFraction(card)
  const current = currentTask(card)
  const report = card.reports.at(-1)

  return (
    <Box key={`body-${card.id}`} flexDirection="column" paddingLeft={2}>
      {current !== null && card.status !== 'done' ? <Text bold>{current}</Text> : null}
      <Text>⟳ {card.lastAction}</Text>
      <Text dimColor>
        {duration((card.endedAt ?? now) - card.startedAt)} · {tokens(card.tokensIn + card.tokensOut)} tok · ≈{usd(card.costUsd)} · ctx {bar(ctx, 5)} {percent(ctx)}
      </Text>
      {card.modelReason !== '' ? <Text dimColor>model: {card.modelReason}</Text> : null}
      {card.tasks.map((task, index) => (
        <Text
          key={`task-${card.id}-${index}`}
          color={task.status === 'done' ? 'success' : task.status === 'blocked' ? 'warning' : 'text'}
          dimColor={task.status === 'todo'}
        >
          {TASK_ICON[task.status]} {index + 1}. {task.text}
          {task.note !== '' ? ` — ${task.note}` : ''}
        </Text>
      ))}
      {card.trail.slice(-4).map((line, index) => (
        <Text key={`trail-${card.id}-${index}`} dimColor italic wrap="truncate-end">
          › {line}
        </Text>
      ))}
      {report !== undefined ? (
        <Text color={report.status === 'done' ? 'success' : 'warning'}>
          report: {report.status} — {report.summary}
          {report.findings.length > 0 ? ` · ${report.findings.length} findings` : ''}
        </Text>
      ) : null}
      <Box flexDirection="row" columnGap={1}>
        <Button key={`ask-about-${card.id}`} label="Ask Director about this" onPress={() => actions.ask(`How is ${card.name} doing, and is it on track?`)} />
        {card.role === 'lead' && (card.status === 'running' || card.status === 'stalled') ? (
          <Button key={`pause-${card.id}`} label="Pause this area" onPress={() => actions.ask(`Pause the ${card.name} area for now.`)} />
        ) : null}
      </Box>
    </Box>
  )
}

function agentBlock(kit: Kit, card: AgentCard, expanded: readonly string[], now: number, actions: Actions): RenderElement {
  const { Box } = kit
  const isOpen = expanded.includes(card.id)

  return (
    <Box
      key={`card-${card.id}`}
      flexDirection="column"
      borderStyle={card.role === 'lead' ? undefined : 'round'}
      borderColor={STATUS_COLOR[card.status]}
      paddingX={card.role === 'lead' ? 0 : 1}
    >
      {cardHeader(kit, card, isOpen, actions)}
      {isOpen ? cardDetails(kit, card, now, actions) : null}
    </Box>
  )
}

function agentsTab(kit: Kit, snap: Snapshot, expanded: readonly string[], now: number, actions: Actions): RenderElement {
  const { Box, Text } = kit
  const cards = Object.values(snap.agents).sort((a, b) => a.startedAt - b.startedAt)
  const leads = cards.filter(card => card.role === 'lead')
  const leadIds = new Set(leads.map(card => card.id))
  const loose = cards.filter(card => card.role !== 'lead' && (card.parentId === null || !leadIds.has(card.parentId)))
  const talk = snap.messages.slice(-12).reverse()

  return (
    <Box flexDirection="column">
      <Text>
        <Text color="claude" bold>
          ✻ Director
        </Text>
        {` · ${DIRECTOR_LABEL} · ${PHASE_LABEL[snap.mode.phase]} · ${tokens(snap.meter.directorTokens)} tok · ctx ${bar(snap.meter.directorContext / 1_000_000, 5)}`}
      </Text>
      {cards.length === 0 ? <Text dimColor>No team yet. Give the Director a task.</Text> : null}
      {leads.map(lead => (
        <Box key={`lead-${lead.id}`} flexDirection="column" marginTop={1}>
          {agentBlock(kit, lead, expanded, now, actions)}
          <Box flexDirection="column" paddingLeft={2}>
            {cards.filter(card => card.parentId === lead.id).map(card => agentBlock(kit, card, expanded, now, actions))}
          </Box>
        </Box>
      ))}
      {loose.length > 0 ? (
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>{snap.plan?.scale === 'solo' ? 'Working for the Director' : 'Researchers and other agents'}</Text>
          {loose.map(card => agentBlock(kit, card, expanded, now, actions))}
        </Box>
      ) : null}
      <Box flexDirection="column" marginTop={1}>
        {card(
          kit,
          'collab',
          'Collaboration',
          talk.length === 0
            ? [
                <Text key="collab-empty" dimColor>
                  Messages between agents (contracts, handoffs, findings, defects) appear here.
                </Text>,
              ]
            : talk.map((message, index) => (
                <Box key={`msg-${index}`} flexDirection="column" marginBottom={1}>
                  <Text>
                    <Text bold>{message.fromName}</Text> → <Text bold>{message.toName}</Text>{' '}
                    <Text color="claude">· {message.kind}</Text>
                    {message.confidence === null ? '' : ` · ${message.confidence} confidence`} <Text dimColor>· {ago(now, message.at)}</Text>
                  </Text>
                  <Text wrap="truncate-end">{message.body}</Text>
                  {message.evidence === '' ? null : <Text dimColor>evidence: {message.evidence}</Text>}
                </Box>
              )),
        )}
      </Box>
    </Box>
  )
}

// --- Execution: progress per work order, blockers, the log

function executionTab(kit: Kit, snap: Snapshot, now: number): RenderElement {
  const { Box, Text } = kit
  const working = Object.values(snap.agents).filter(card => card.tasks.length > 0)
  const blocked = working.flatMap(card => card.tasks.filter(task => task.status === 'blocked').map(task => ({ card, task })))
  const questions = snap.questions.filter(one => one.answer === null)

  return (
    <Box flexDirection="column">
      {card(
        kit,
        'orders',
        'Work orders',
        working.length === 0
          ? [
              <Text key="orders-empty" dimColor>
                No work orders yet.
              </Text>,
            ]
          : working.map(one => {
              const { done, total } = taskProgress(one)

              return (
                <Text key={`order-${one.id}`}>
                  <Text color={STATUS_COLOR[one.status]}>{STATUS_ICON[one.status]}</Text> {one.name}{' '}
                  <Text color="claude">{bar(total === 0 ? 0 : done / total, 8)}</Text> {done}/{total}
                  <Text dimColor>{one.leadName === null ? '' : ` · ${one.leadName}`}</Text>
                </Text>
              )
            }),
      )}
      {blocked.length + questions.length === 0
        ? null
        : card(
            kit,
            'blockers',
            'Blockers and open questions',
            [
              ...blocked.map(({ card: one, task }, index) => (
                <Text key={`blk-${index}`} color="warning">
                  ⚠ {one.name}: {task.text} — {task.note}
                </Text>
              )),
              ...questions.map((question: Question) => (
                <Text key={`q-${question.id}`} color="warning">
                  ❓ {question.id} {question.fromName} → {question.to}: {question.text}
                </Text>
              )),
            ],
            'warning',
          )}
      {card(
        kit,
        'activity',
        'Activity',
        snap.log.length === 0
          ? [
              <Text key="log-empty" dimColor>
                Nothing yet.
              </Text>,
            ]
          : snap.log
              .slice(-30)
              .reverse()
              .map((entry, index) => (
                <Text key={`log-${index}`} color={TONE_COLOR[entry.tone]} wrap="truncate-end">
                  {entry.icon} {entry.text} <Text dimColor>· {ago(now, entry.at)}</Text>
                </Text>
              )),
      )}
    </Box>
  )
}

// --- Approvals

function approvalsTab(kit: Kit, snap: Snapshot, now: number, actions: Actions): RenderElement {
  const { Box, Text } = kit
  const pending = snap.approvals.filter(one => one.status === 'pending')
  const decided = snap.approvals.filter(one => one.status !== 'pending').slice(-12).reverse()

  return (
    <Box flexDirection="column">
      {card(
        kit,
        'pending',
        'Waiting for you',
        pending.length === 0
          ? [
              <Text key="none" dimColor>
                Nothing to approve. Deletes, installs, network access, spending, deploys and anything sent outside the project come here first.
              </Text>,
            ]
          : pending.map(one => approvalCard(kit, one, now, actions)),
        pending.length === 0 ? 'subtle' : 'warning',
      )}
      {decided.length === 0 ? null : card(kit, 'decided', 'Decided', decided.map(one => approvalCard(kit, one, now, actions)))}
    </Box>
  )
}

// --- Costs

function costsTab(kit: Kit, snap: Snapshot, now: number): RenderElement {
  const { Box, Text } = kit
  const estimate = snap.plan?.estimate ?? null
  const spent = spentSince(snap.meter)
  const ratio = budgetRatio(snap.plan, snap.meter)
  const budgetUsd = snap.plan?.budgetUsd ?? null
  const budgetTokens = snap.plan?.budgetTokens ?? null
  const cards = Object.values(snap.agents).sort((a, b) => b.costUsd - a.costUsd)
  const elapsed = snap.mode.taskStartedAt === null ? 0 : (now - snap.mode.taskStartedAt) / 60000
  const directorCost = Math.max(0, snap.meter.costUsd - cards.reduce((sum, one) => sum + one.costUsd, 0))

  return (
    <Box flexDirection="column">
      {card(
        kit,
        'measured',
        'Measured',
        [
          <Text key="tok">
            Effective tokens: <Text bold>{tokens(spent.effectiveTokens)}</Text>
            {estimate === null ? '' : ` of est. ${range(estimate.tokens.low, estimate.tokens.high, tokens)}`}
            <Text dimColor> (new input, cache writes, output) · total counted {tokens(snap.meter.tokens)}</Text>
          </Text>,
          <Text key="usd">
            Since approval: <Text bold>≈{usd(spent.costUsd)}</Text>{budgetUsd === null ? null : ` of ${usd(budgetUsd)}`}
            <Text dimColor> at list prices ({PRICES_AS_OF}); on a Claude plan this is usage, not a bill</Text>
          </Text>,
          <Text key="time">
            Time: <Text bold>{duration(elapsed * 60000)}</Text>
            {estimate === null ? '' : ` of est. ${range(estimate.minutes.low, estimate.minutes.high, n => `${n}m`)}`}
          </Text>,
          ratio === null ? (
            <Text key="budget" dimColor>
              No budget: everything pauses at 90% of your usage allowance{snap.meter.rateLimitPct === null ? '' : ` (now ${snap.meter.rateLimitPct}%)`}.
            </Text>
          ) : (
            <Text key="budget">
              Budget: <Text color={ratio >= 0.8 ? 'warning' : 'claude'}>{bar(ratio, 12)}</Text> {percent(ratio)} of {budgetUsd === null ? tokens(budgetTokens ?? 0) : usd(budgetUsd)}
            </Text>
          ),
        ],
        'claude',
      )}
      {estimate === null
        ? null
        : card(kit, 'estimate', `Estimate (${estimate.confidence} confidence)`, [
            <Text key="basis" dimColor>
              Basis: {estimate.basis === '' ? 'not given' : estimate.basis}
            </Text>,
            ...(estimate.external.length === 0
              ? [
                  <Text key="ext-none" dimColor>
                    No costs outside the model.
                  </Text>,
                ]
              : estimate.external.map((one, index) => (
                  <Text key={`ext-${index}`} color={one.status === 'confirmed' ? 'success' : one.status === 'unknown' ? 'error' : 'warning'}>
                    {one.status === 'confirmed' ? '✓' : one.status === 'unknown' ? '?' : '≈'} {one.item}: {one.amount} ({one.status})
                  </Text>
                ))),
          ])}
      {card(kit, 'by-agent', 'By agent', [
        <Text key="director-cost">
          ✻ Director · opus 5.5 · {tokens(snap.meter.directorTokens)} tok · ≈{usd(directorCost)}
        </Text>,
        ...cards.map(one => (
          <Text key={`cost-${one.id}`}>
            {ROLE_LABEL[one.role]} {one.name} · {modelLabel(one.model)} · {tokens(one.tokensIn + one.tokensOut)} tok · ≈{usd(one.costUsd)}
          </Text>
        )),
      ])}
    </Box>
  )
}

// --- Deliverables

function deliverablesTab(kit: Kit, snap: Snapshot, now: number): RenderElement {
  const { Box, Text } = kit
  const items = snap.deliverables.slice(-20).reverse()
  const color = { draft: 'inactive', verified: 'success', deployed: 'claude' } as const

  return (
    <Box flexDirection="column">
      {card(
        kit,
        'outputs',
        'Deliverables',
        items.length === 0
          ? [
              <Text key="none" dimColor>
                Nothing registered yet. Each output is labelled draft, verified (with evidence) or deployed (after your approval).
              </Text>,
            ]
          : items.map(one => (
              <Box key={`out-${one.id}`} flexDirection="column" marginBottom={1}>
                <Text>
                  <Text color={color[one.status]} bold>
                    {one.status.toUpperCase()}
                  </Text>{' '}
                  {one.id} <Text bold>{one.title}</Text> <Text dimColor>· {one.kind} · {ago(now, one.at)}</Text>
                </Text>
                <Text dimColor wrap="truncate-end">
                  {one.location}
                </Text>
                {one.evidence === '' ? null : <Text dimColor>evidence: {one.evidence}</Text>}
              </Box>
            )),
      )}
    </Box>
  )
}

// --- the pane

const TABS: readonly { tab: Tab; label: string }[] = [
  { tab: 'overview', label: 'Overview' },
  { tab: 'strategy', label: 'Strategy' },
  { tab: 'agents', label: 'Agents' },
  { tab: 'execution', label: 'Execution' },
  { tab: 'approvals', label: 'Approvals' },
  { tab: 'costs', label: 'Costs' },
  { tab: 'deliverables', label: 'Deliverables' },
]

// Tabs appear as they gain something to show, so a new project is one calm view.
function visibleTabs(snap: Snapshot): Tab[] {
  const hasAgents = Object.keys(snap.agents).length > 0
  const shown: Record<Tab, boolean> = {
    overview: true,
    strategy: snap.plan !== null || snap.evidence.length > 0 || snap.decisions.length > 0,
    agents: hasAgents,
    execution: hasAgents || snap.log.length > 0,
    approvals: snap.approvals.length > 0,
    costs: snap.meter.tokens > 0 || snap.plan?.estimate != null,
    deliverables: snap.deliverables.length > 0,
  }

  return TABS.filter(item => shown[item.tab]).map(item => item.tab)
}

export function drawPane(
  kit: Kit,
  snap: Snapshot,
  tab: Tab,
  expanded: readonly string[],
  now: number,
  actions: Actions,
  chosen: DirectorSettings = { model: 'opus', effort: 'max', style: 'adhd' },
): RenderElement {
  const { Box, Text, Button, Input } = kit
  DIRECTOR_LABEL = `${MODEL_LABEL[chosen.model]} · ${chosen.effort}`
  const tabs = visibleTabs(snap)
  const current = tabs.includes(tab) ? tab : 'overview'
  const approvalsWaiting = pendingApprovals(snap)
  const body =
    current === 'strategy'
      ? strategyTab(kit, snap, expanded, actions)
      : current === 'agents'
        ? agentsTab(kit, snap, expanded, now, actions)
        : current === 'execution'
          ? executionTab(kit, snap, now)
          : current === 'approvals'
            ? approvalsTab(kit, snap, now, actions)
            : current === 'costs'
              ? costsTab(kit, snap, now)
              : current === 'deliverables'
                ? deliverablesTab(kit, snap, now)
                : overviewTab(kit, snap, now, actions)

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" justifyContent="space-between" flexWrap="wrap">
        <Text>
          <Text color="claude" bold>
            ✻ DIRECTOR
          </Text>
          <Text dimColor>{` · ${DIRECTOR_LABEL} · ${PHASE_LABEL[snap.mode.phase]}`}</Text>
        </Text>
        <Text dimColor>One vision. One Director.</Text>
      </Box>
      {settingsBar(kit, chosen, actions)}
      {snap.mode.pausedReason !== null ? <Text color="warning">⏸ Paused: {snap.mode.pausedReason}. /director resume</Text> : null}
      <Box flexDirection="row" flexWrap="wrap" columnGap={1} marginY={1}>
        {tabs.map(item => {
          const label = TABS.find(one => one.tab === item)?.label ?? item

          return (
            <Button
              key={`tab-${item}`}
              label={item === 'approvals' && approvalsWaiting > 0 ? `${label} ${approvalsWaiting}` : label}
              variant={item === current ? 'primary' : 'secondary'}
              onPress={() => actions.setTab(item)}
            />
          )
        })}
      </Box>
      {body}
      <Box marginTop={1}>
        {Input !== undefined ? (
          <Input key="ask" label="Tell Director ›" placeholder="an idea, a question, a change…" submitLabel="send" onSubmit={value => actions.ask(value)} />
        ) : (
          <Text dimColor>Talk to the Director in the main chat.</Text>
        )}
      </Box>
    </Box>
  )
}
