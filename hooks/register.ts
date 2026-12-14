import type { EngineInterface, Register, Timer } from 'claude-code'

// Feeds the WinRust "Agent status" mod (agent-status.rhai): its widget shows `status` from its
// settings file, %APPDATA%\WinRust\mods\settings\agent-status.ini, as a pill on the topbar, until
// the local time in `until` has passed.
//
// Several Claude sessions share that file. Each keeps a line of its own in it,
// `s.<session> = <state>|<unix seconds>`, and whoever writes also works out `status`, the one
// line the bar shows, from all of them:
//   one session      Claude · Bash          Claude · thinking +2 agents
//   several          Claude ×3 · Bash       (one of them busy)
//                    Claude ×3 · 2 working  (more than one busy)
//                    Claude ×3 · idle       (none busy)
//
// Closing Claude Code ends its process without a word to the mod, so a line cannot count on being
// taken out: each session renews its line every 30 seconds while it runs, a line not renewed for
// 75 seconds is dropped, and `until` (the newest line's time + 75 s) hides the pill by itself once
// every session is gone, with nobody left to write.
//
// A session first writes when its first turn starts, so `claude plugin ...` commands and sessions
// opened and left alone never show. The WinRust mod creates the file on its first run; this mod only
// rewrites a file that is already there, so it never makes a folder of its own under %APPDATA%.

const HEAD = '# agent-status: written by the topbar-agent-status Claude mod (one s.* line per Claude session)\n'
export const STALE_S = 75
const BEAT_MS = 30_000
const QUIET = new Set(['idle', 'stopped', 'error'])

// This session's own state. Module variables start over on a reload; the next turn sets them again.
let main = 'idle' // what the main loop is doing
const agents = new Map<string, string>() // running subagents: id → what each is doing
let isShown = false // has this session written its line (its first turn has started)
let wanted = '' // the line this session wants in the file ('' = none)
let written: string | undefined // the line last written
let isRenewing = false // write even when the line is unchanged: a heartbeat
let flushing: Promise<void> | undefined
let beat: Timer | undefined

function short(tool: string) {
  const name = tool.startsWith('mcp__') ? tool.split('__').pop() ?? tool : tool
  return name.slice(0, 20)
}

/** This session's state as one short word or two. */
function mine() {
  const n = agents.size
  if (n === 0) return main
  const isWaitingOnAgents = QUIET.has(main) || main === 'Agent' || main === 'Task'
  if (!isWaitingOnAgents) return `${main} +${n} agent${n === 1 ? '' : 's'}`
  return n === 1 ? `agent: ${[...agents.values()][0] ?? 'working'}` : `${n} agents`
}

/** The text on the bar, from every session's line. */
export function summary(states: string[]) {
  if (states.length === 0) return ''
  if (states.length === 1) return `Claude · ${states[0]}`
  const busy = states.filter(s => !QUIET.has(s))
  const what = busy.length === 0 ? 'idle' : busy.length === 1 ? busy[0] : `${busy.length} working`
  return `Claude ×${states.length} · ${what}`
}

/** Local time as WinRust's `now()` gives it, `2026-12-14 23:41:39`, so the two compare as text. */
export function localTime(unixSeconds: number) {
  const d = new Date(unixSeconds * 1000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** Parses the file's `key = value` lines into entries (comments and blanks skipped). */
export function parse(text: string) {
  const kv = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim()
    if (t === '' || t.startsWith('#') || t.startsWith(';')) continue
    const at = t.indexOf('=')
    if (at > 0) kv.set(t.slice(0, at).trim(), t.slice(at + 1).trim())
  }
  return kv
}

/** The new file: this session's line set (or removed), stale lines dropped, `status` and `until` worked out. */
export function merge(text: string, key: string, state: string | undefined, now: number) {
  const sessions = new Map<string, { state: string; at: number }>()
  for (const [k, v] of parse(text)) {
    if (!k.startsWith('s.')) continue
    const [s = '', at = '0'] = v.split('|')
    if (now - Number(at) < STALE_S) sessions.set(k, { state: s, at: Number(at) })
  }
  if (state === undefined) sessions.delete(key)
  else sessions.set(key, { state, at: now })
  const keys = [...sessions.keys()].sort()
  const newest = Math.max(0, ...[...sessions.values()].map(s => s.at))
  let body = `status = ${summary(keys.map(k => sessions.get(k)?.state ?? ''))}\n`
  body += `until = ${keys.length === 0 ? '' : localTime(newest + STALE_S)}\n`
  for (const k of keys) body += `${k} = ${sessions.get(k)?.state}|${sessions.get(k)?.at}\n`
  return HEAD + body
}

async function write($: EngineInterface, state: string | undefined) {
  const appData = await $.env.get('APPDATA')
  if (appData === undefined) return
  const file = `${appData}\\WinRust\\mods\\settings\\agent-status.ini`
  const key = `s.${(await $.session.id()).slice(0, 8)}`
  for (let tries = 0; tries < 4; tries++) {
    const { version } = await $.fs.stat(file) // rejects while the WinRust mod has not made the file yet
    const text = await $.fs.read(file)
    const next = merge(text, key, state, Math.floor(Date.now() / 1000))
    if (version === undefined) return void (await $.fs.write(file, next))
    const { isSet } = await $.fs.write(file, next, { ifVersion: version })
    if (isSet) return
  }
}

/** Asks for `line` in the file; writes one at a time, always the latest ask. */
function request($: EngineInterface, line: string, isRenewal = false) {
  wanted = line
  if (isRenewal) isRenewing = true
  if (line === written && !isRenewing) return flushing
  flushing ??= (async () => {
    while (wanted !== written || isRenewing) {
      const doing = wanted
      isRenewing = false
      await write($, doing === '' ? undefined : doing).catch(() => {})
      written = doing
    }
    flushing = undefined
  })()
  return flushing
}

function show($: EngineInterface) {
  if (isShown) void request($, mine())
}

export const register: Register = on => {
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) main = 'thinking'
    else agents.set(e.agentId, 'thinking')
    if (!isShown) {
      isShown = true
      beat?.cancel()
      beat = $.clock.every(BEAT_MS, () => void request($, mine(), true))
    }
    show($)
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const set = (s: string) => (e.agentId === undefined ? (main = s) : agents.set(e.agentId, s))
    set(short(e.tool))
    show($)
    const result = await next(e)
    set('thinking')
    show($)
    return result
  }).catch(($, e, next) => next(e)) // a status mod never stands in a tool's way

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) agents.delete(e.agentId)
    else main = e.reason === 'error' ? 'error' : e.reason === 'aborted' ? 'stopped' : 'idle'
    show($)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    beat?.cancel()
    beat = undefined
    if (isShown && e.reason !== 'unload') await request($, '', true) // a clean end takes the line out at once
    isShown = false
    return next(e)
  })
}
