import { describe, expect, test } from 'claude-code/testing'

import type { Grants, Role } from '../types'
import { classifyBash, judgeTool, normalizePath } from '../hooks/lib/policy'

const ROOT = '/proj'
const TREE = '/proj/.director/worktrees/ui'
const NONE: Grants = { skills: [], connectors: [], agents: [], isWebAllowed: false }

function judge(role: Role, tool: string, input: Record<string, unknown>, more: Partial<{ grants: Grants; cwd: string; isPaused: boolean; isFinalApproved: boolean; hasReported: boolean }> = {}) {
  return judgeTool({
    role,
    tool,
    input,
    grants: more.grants ?? NONE,
    cwd: more.cwd ?? TREE,
    isPaused: more.isPaused ?? false,
    isFinalApproved: more.isFinalApproved ?? false,
    hasReported: more.hasReported ?? false,
  })
}

describe('the Director is a read-only manager', () => {
  test('never edits files', () => {
    expect(judge('director', 'Edit', { file_path: `${ROOT}/a.ts` }, { cwd: ROOT })).not.toBe(null)
    expect(judge('director', 'Write', { file_path: `${ROOT}/a.ts` }, { cwd: ROOT })).not.toBe(null)
  })
  test('may inspect with read-only commands', () => {
    expect(judge('director', 'Bash', { command: 'git status && ls src | grep ts' })).toBe(null)
    expect(judge('director', 'Read', { file_path: '/etc/hosts' })).toBe(null)
  })
  test('commits and pushes only after the owner approves the final result', () => {
    expect(judge('director', 'Bash', { command: 'git push origin main' })).not.toBe(null)
    expect(judge('director', 'Bash', { command: 'git push origin main' }, { isFinalApproved: true })).toBe(null)
    expect(judge('director', 'Bash', { command: 'npm run build' }, { isFinalApproved: true })).not.toBe(null)
  })
  test('never runs skills that start agents outside the plan', () => {
    expect(judge('director', 'Skill', { skill: 'code-review' })).not.toBe(null)
    expect(judge('director', 'Skill', { skill: 'small-business:smb-router' })).toBe(null)
  })
})

describe('Team Leads manage and never change things', () => {
  test('no edits and no changing commands', () => {
    expect(judge('lead', 'Edit', { file_path: `${TREE}/a.ts` })).not.toBe(null)
    expect(judge('lead', 'Bash', { command: 'npm test' })).not.toBe(null)
    expect(judge('lead', 'Bash', { command: 'git diff HEAD' })).toBe(null)
  })
  test('planning skills are the Director\'s alone', () => {
    expect(judge('lead', 'Skill', { skill: 'productivity:task-management' }, { grants: { ...NONE, skills: ['productivity:task-management'] } })).not.toBe(null)
  })
})

describe('workers stay inside their work order', () => {
  test('edit only inside their working directory', () => {
    expect(judge('worker', 'Edit', { file_path: `${TREE}/src/a.ts` })).toBe(null)
    expect(judge('worker', 'Edit', { file_path: 'src/a.ts' })).toBe(null)
    expect(judge('worker', 'Edit', { file_path: `${ROOT}/other/a.ts` })).not.toBe(null)
    expect(judge('worker', 'Write', { file_path: `${TREE}/../../../etc/passwd` })).not.toBe(null)
  })
  test('deletes, installs, network and git writes need approval', () => {
    expect(judge('worker', 'Bash', { command: 'rm -rf build' })).not.toBe(null)
    expect(judge('worker', 'Bash', { command: 'npm install left-pad' })).not.toBe(null)
    expect(judge('worker', 'Bash', { command: 'curl https://example.com' })).not.toBe(null)
    expect(judge('worker', 'Bash', { command: 'git commit -m x' })).not.toBe(null)
    expect(judge('worker', 'Bash', { command: 'npm test' })).toBe(null)
  })
  test('deploying and publishing need approval too', () => {
    expect(judge('worker', 'Bash', { command: 'vercel --prod' })).not.toBe(null)
    expect(judge('worker', 'Bash', { command: 'npm publish' })).not.toBe(null)
    expect(judge('worker', 'Bash', { command: 'terraform apply -auto-approve' })).not.toBe(null)
    expect(judge('worker', 'Bash', { command: 'firebase deploy --only hosting' })).not.toBe(null)
    expect(judge('worker', 'Bash', { command: 'npm run build' })).toBe(null)
  })
  test('skills, connectors and the web only when granted', () => {
    const grants: Grants = { skills: ['docx'], connectors: ['Notion'], agents: [], isWebAllowed: false }
    expect(judge('worker', 'Skill', { skill: 'docx' }, { grants })).toBe(null)
    expect(judge('worker', 'Skill', { skill: 'pdf' }, { grants })).not.toBe(null)
    expect(judge('worker', 'mcp__Notion__search', {}, { grants })).toBe(null)
    expect(judge('worker', 'mcp__Gmail__send_message', {}, { grants })).not.toBe(null)
    expect(judge('worker', 'WebFetch', { url: 'https://x.dev' }, { grants })).not.toBe(null)
  })
  test('never start agents or ask the owner; teammates are reached through the logged message tool', () => {
    expect(judge('worker', 'Agent', {})).not.toBe(null)
    expect(judge('worker', 'SendMessage', {})).not.toBe(null)
    expect(judge('worker', 'AskUserQuestion', {})).not.toBe(null)
  })
  test('a pause stops everything but the report', () => {
    expect(judge('worker', 'Bash', { command: 'ls' }, { isPaused: true })).not.toBe(null)
    expect(judge('worker', 'mcp__director__report', {}, { isPaused: true })).toBe(null)
  })
})

describe('checkers and security workers never fix code', () => {
  test('the code checker may only touch test files', () => {
    expect(judge('checker', 'Edit', { file_path: `${TREE}/src/a.ts` })).not.toBe(null)
    expect(judge('checker', 'Write', { file_path: `${TREE}/src/a.test.ts` })).toBe(null)
    expect(judge('checker', 'Write', { file_path: `${TREE}/tests/form.ts` })).toBe(null)
  })
  test('the security worker reads and runs live scanners', () => {
    expect(judge('security', 'Edit', { file_path: `${TREE}/src/a.ts` })).not.toBe(null)
    expect(judge('security', 'Bash', { command: 'npm audit --json' })).toBe(null)
    expect(judge('security', 'Bash', { command: 'curl https://evil.example' })).not.toBe(null)
  })
})

describe('shell classification', () => {
  test('redirects are writes', () => {
    expect(classifyBash('echo hi > notes.txt').isReadOnly).toBe(false)
    expect(classifyBash('ls 2>/dev/null').isReadOnly).toBe(true)
  })
  test('paths normalise against the working directory', () => {
    expect(normalizePath('../x', '/a/b')).toBe('/a/x')
    expect(normalizePath('/c/./d', '/a')).toBe('/c/d')
  })
})

describe('Windows paths', () => {
  const WIN = String.raw`C:\Users\me\proj`
  test('backslash, forward-slash and Git Bash spellings match', () => {
    expect(normalizePath(String.raw`C:\a\b\..\c`, '/x')).toBe('/c/a/c')
    expect(normalizePath(String.raw`site\index.html`, WIN)).toBe('/c/Users/me/proj/site/index.html')
  })
  test('workers may edit inside a Windows working directory, not outside it', () => {
    expect(judge('worker', 'Write', { file_path: String.raw`C:\Users\me\proj\site\index.html` }, { cwd: WIN })).toBe(null)
    expect(judge('worker', 'Write', { file_path: 'C:/Users/me/proj/a.css' }, { cwd: WIN })).toBe(null)
    expect(judge('worker', 'Write', { file_path: '/c/Users/me/proj/a.css' }, { cwd: WIN })).toBe(null)
    expect(judge('worker', 'Write', { file_path: String.raw`C:\Users\me\other\a.css` }, { cwd: WIN })).not.toBe(null)
    expect(judge('worker', 'Write', { file_path: String.raw`D:\Users\me\proj\a.css` }, { cwd: WIN })).not.toBe(null)
  })
})

describe('PowerShell follows the same rules as Bash', () => {
  test('the Director and leads stay read-only', () => {
    expect(judge('director', 'PowerShell', { command: 'Get-ChildItem src | Select-Object Name' })).toBe(null)
    expect(judge('director', 'PowerShell', { command: 'Get-Content a.txt 2>$null' })).toBe(null)
    expect(judge('director', 'PowerShell', { command: "Set-Content a.txt 'x'" })).not.toBe(null)
    expect(judge('lead', 'PowerShell', { command: "'x' | Out-File a.txt" })).not.toBe(null)
  })
  test('workers need approval for deletes, installs, network and git writes', () => {
    expect(judge('worker', 'PowerShell', { command: 'Remove-Item -Recurse build' })).not.toBe(null)
    expect(judge('worker', 'PowerShell', { command: 'del notes.txt' })).not.toBe(null)
    expect(judge('worker', 'PowerShell', { command: 'winget install foo' })).not.toBe(null)
    expect(judge('worker', 'PowerShell', { command: 'Invoke-WebRequest https://x.dev -OutFile a' })).not.toBe(null)
    expect(judge('worker', 'PowerShell', { command: 'git push' })).not.toBe(null)
    expect(judge('worker', 'PowerShell', { command: String.raw`Set-Content site\a.css 'x'` })).toBe(null)
  })
})

describe('no hand-back without a report', () => {
  test('workers, checkers, security and leads report before handing back', () => {
    for (const role of ['worker', 'checker', 'security', 'lead'] as const) {
      expect(judge(role, 'SubagentHandback', {})).not.toBe(null)
      expect(judge(role, 'SubagentHandback', {}, { hasReported: true })).toBe(null)
    }
  })
  test('agents outside the team are not held up', () => {
    expect(judge('other', 'SubagentHandback', {})).toBe(null)
  })
})
