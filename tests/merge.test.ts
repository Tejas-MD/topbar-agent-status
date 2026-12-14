import { expect, test } from 'claude-code/testing'
import { merge, parse, summary } from '../hooks/register'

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

test('an ending session takes its line out; the last one hides the pill', () => {
  const both = merge(merge('', 's.aaaaaaaa', 'idle', NOW), 's.bbbbbbbb', 'Bash', NOW)
  const one = merge(both, 's.bbbbbbbb', undefined, NOW)
  expect(parse(one).get('status')).toBe('Claude · idle')
  expect(parse(merge(one, 's.aaaaaaaa', undefined, NOW)).get('status')).toBe('')
})

test('a session silent for over 2 hours is dropped', () => {
  const old = merge('', 's.aaaaaaaa', 'Bash', NOW - 3 * 60 * 60)
  expect(parse(merge(old, 's.bbbbbbbb', 'idle', NOW)).get('status')).toBe('Claude · idle')
})
