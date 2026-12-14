import type { EngineInterface, Register } from 'claude-code'

// Feeds the WinRust "Agent status" mod (agent-status.rhai): its widget shows `status` from its
// settings file, %APPDATA%\WinRust\mods\settings\agent-status.ini, as a pill on the topbar.
//
// Several Claude sessions share that file. Each keeps a line of its own in it,
// `s.<session> = <state>|<unix seconds>`, and whoever writes also works out `status`, the one
// line the bar shows, from all of them:
//   one session      Claude · Bash          Claude · thinking +2 agents
//   several          Claude ×3 · Bash       (one of them busy)
//                    Claude ×3 · 2 working  (more than one busy)
//                    Claude ×3 · idle       (none busy)
// The WinRust mod creates the file on its first run; this mod only rewrites a file that is already
// there, so it never makes a folder of its own under %APPDATA%.

const HEAD = '# agent-status: written by the topbar-agent-status Claude mod (one s.* line per Claude session)\n'
const STALE_S = 2 * 60 * 60 // a session that has not written for 2 hours has crashed or been left: dropped
const QUIET = new Set(['idle', 'stopped', 'error'])

// This session's own state. Module variables start over on a reload, which only shows `idle` early.
let main = 'idle' // what the main loop is doing
const agents = new Map<string, string>() // running subagents: id → what each is doing
let wanted: string | undefined // the line this session last asked for ('' = remove it)
let flushing: Promise<void> | undefined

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

/** The new file: this session's line set (or removed), stale lines dropped, `status` worked out. */
export function merge(text: string, key: string, state: string | undefined, now: number) {
  const kv = parse(text)
  const sessions = new Map<string, string>()
  for (const [k, v] of kv) {
    if (!k.startsWith('s.')) continue
    const [s = '', at = '0'] = v.split('|')
    if (now - Number(at) < STALE_S) sessions.set(k, `${s}|${at}`)
  }
  if (state === undefined) sessions.delete(key)
  else sessions.set(key, `${state}|${now}`)
  const states = [...sessions.keys()].sort().map(k => (sessions.get(k) ?? '').split('|')[0] ?? '')
  let body = `status = ${summary(states)}\n`
  for (const [k, v] of sessions) body += `${k} = ${v}\n`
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

/** Asks for this session's line; writes one at a time, always the latest ask. */
function show($: EngineInterface, isEnding = false) {
  const line = isEnding ? '' : mine()
  if (line === wanted) return flushing
  wanted = line
  flushing ??= (async () => {
    let done: string | undefined
    while (done !== wanted) {
      done = wanted
      await write($, done === '' ? undefined : done).catch(() => {})
    }
    flushing = undefined
  })()
  return flushing
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    void show($)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) main = 'thinking'
    else agents.set(e.agentId, 'thinking')
    void show($)
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const set = (s: string) => (e.agentId === undefined ? (main = s) : agents.set(e.agentId, s))
    set(short(e.tool))
    void show($)
    const result = await next(e)
    set('thinking')
    void show($)
    return result
  }).catch(($, e, next) => next(e)) // a status mod never stands in a tool's way

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) agents.delete(e.agentId)
    else main = e.reason === 'error' ? 'error' : e.reason === 'aborted' ? 'stopped' : 'idle'
    void show($)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (e.reason !== 'unload') await show($, true) // takes this session's line out
    return next(e)
  })
}
