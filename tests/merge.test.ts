import { expect, test } from 'claude-code/testing'
import { STALE_S, localTime, merge, parse, summary } from '../hooks/register'

const NOW = 1_800_000_000

test('one session shows its own state', () => {
  expect(summary(['Bash'])).toBe('Claude · Bash')
  expect(summary([])).toBe('')
})

test('several sessions: one busy, more busy, none busy', () => {
  expect(summary(['idle', 'Bash', 'idle'])).toBe('Claude ×3 · Bash')
  expect(summary(['thinking', 'Bash', 'idle'])).toBe('Claude ×3 · 2 working')
  expect(summary(['idle', 'stopped'])).toBe('Claude ×2 · idle')
})

test('a session adds its line beside the others and the WinRust mod keeps reading status', () => {
  const first = merge('status = \n', 's.aaaaaaaa', 'thinking', NOW)
  const both = merge(first, 's.bbbbbbbb', 'Edit', NOW)
  const kv = parse(both)
  expect(kv.get('status')).toBe('Claude ×2 · 2 working')
  expect(kv.get('s.aaaaaaaa')).toBe(`thinking|${NOW}`)
})

test('a clean end takes the line out; the last one hides the pill', () => {
  const both = merge(merge('', 's.aaaaaaaa', 'idle', NOW), 's.bbbbbbbb', 'Bash', NOW)
  const one = merge(both, 's.bbbbbbbb', undefined, NOW)
  expect(parse(one).get('status')).toBe('Claude · idle')
  const none = parse(merge(one, 's.aaaaaaaa', undefined, NOW))
  expect(none.get('status')).toBe('')
  expect(none.get('until')).toBe('')
})

test('a closed session that stopped renewing is dropped after 75 seconds', () => {
  const closed = merge('', 's.aaaaaaaa', 'idle', NOW - STALE_S)
  const renewedJustNow = merge(closed, 's.bbbbbbbb', 'Bash', NOW)
  expect(parse(renewedJustNow).get('status')).toBe('Claude · Bash')
  const stillFresh = merge('', 's.aaaaaaaa', 'idle', NOW - STALE_S + 30)
  expect(parse(merge(stillFresh, 's.bbbbbbbb', 'Bash', NOW)).get('status')).toBe('Claude ×2 · Bash')
})

test('until is the newest renewal + 75 s, in the local time format WinRust compares against', () => {
  const kv = parse(merge(merge('', 's.aaaaaaaa', 'idle', NOW - 20), 's.bbbbbbbb', 'Bash', NOW))
  expect(kv.get('until')).toBe(localTime(NOW + STALE_S))
  expect(localTime(NOW)).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/)
  expect(localTime(NOW) < localTime(NOW + STALE_S)).toBe(true)
})
