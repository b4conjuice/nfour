import { describe, expect, it } from 'vitest'

import {
  formatQuestLine,
  isListTitle,
  isQuestNote,
  parseQuestLine,
  parseQuestNote,
  setQuestItemChecked,
} from '@/lib/quests'

describe('quest parsing', () => {
  it('recognizes list notes by the "= " title prefix', () => {
    expect(isListTitle('= quests')).toBe(true)
    expect(isListTitle('quests')).toBe(false)
    expect(isListTitle('=quests')).toBe(false)
    expect(isQuestNote('= quests\n\na')).toBe(true)
    expect(isQuestNote('= quests')).toBe(true)
    expect(isQuestNote('quests\n\na')).toBe(false)
  })

  it('treats a title-only note as an empty quest list', () => {
    const parsed = parseQuestNote('= quests')
    expect(parsed.title).toBe('= quests')
    expect(parsed.hasBody).toBe(false)
    expect(parsed.bodyLines).toEqual([])
    expect(parsed.items).toEqual([])
  })

  it('parses body lines with raw line indices including blank lines', () => {
    const parsed = parseQuestNote('= quests\n\na\n\nb\tx\n\n')
    expect(parsed.hasBody).toBe(true)
    expect(parsed.bodyLines).toEqual(['a', '', 'b\tx', '', ''])
    expect(parsed.items).toEqual([
      { text: 'a', checked: false, lineIndex: 0 },
      { text: 'b', checked: true, lineIndex: 2 },
    ])
  })

  it('parses checked markers from the last tab and preserves tabs in item text', () => {
    expect(parseQuestLine('a\tx')).toEqual({ text: 'a', checked: true })
    expect(parseQuestLine('a\tX')).toEqual({ text: 'a', checked: true })
    expect(parseQuestLine('a\t[x]')).toEqual({ text: 'a', checked: true })
    expect(parseQuestLine('a\t[X]')).toEqual({ text: 'a', checked: true })
    expect(parseQuestLine('a\txextra')).toEqual({
      text: 'a\txextra',
      checked: false,
    })
    expect(parseQuestLine('a\t')).toEqual({ text: 'a\t', checked: false })
    expect(parseQuestLine('a\tfoo')).toEqual({
      text: 'a\tfoo',
      checked: false,
    })
    expect(parseQuestLine('a')).toEqual({ text: 'a', checked: false })
    expect(parseQuestLine('a\tb')).toEqual({
      text: 'a\tb',
      checked: false,
    })
    expect(parseQuestLine('a\tb\tx')).toEqual({
      text: 'a\tb',
      checked: true,
    })
  })

  it('ignores whitespace-only body lines as quests while preserving them in bodyLines', () => {
    const parsed = parseQuestNote('= quests\n\n  \n\t\nreal')
    expect(parsed.bodyLines).toEqual(['  ', '\t', 'real'])
    expect(parsed.items).toEqual([
      { text: 'real', checked: false, lineIndex: 2 },
    ])

    const text = '= quests\n\n  \nreal'
    expect(setQuestItemChecked(text, 0, true)).toBe(text)
  })

  it('formats lines canonically', () => {
    expect(formatQuestLine({ text: 'a', checked: true })).toBe('a\tx')
    expect(formatQuestLine({ text: 'a', checked: false })).toBe('a')
  })
})

describe('setQuestItemChecked', () => {
  it('toggles only the target line and preserves blank lines and trailing newlines', () => {
    const original = '= quests\n\na\n\nb\tx\n\n'
    const checked = setQuestItemChecked(original, 0, true)
    expect(checked).toBe('= quests\n\na\tx\n\nb\tx\n\n')
    expect(setQuestItemChecked(checked, 2, false)).toBe(
      '= quests\n\na\tx\n\nb\n\n'
    )
  })

  it('updates the checked line in place and preserves tabs in item text', () => {
    expect(setQuestItemChecked('= quests\n\na\tfoo', 0, true)).toBe(
      '= quests\n\na\tfoo\tx'
    )
    expect(setQuestItemChecked('= quests\n\na\tfoo\tx', 0, false)).toBe(
      '= quests\n\na\tfoo'
    )
    expect(setQuestItemChecked('= quests\n\na\t[x]', 0, true)).toBe(
      '= quests\n\na\tx'
    )
    expect(setQuestItemChecked('= quests\n\na\t[x]', 0, false)).toBe(
      '= quests\n\na'
    )
    expect(setQuestItemChecked('= quests\n\na\tx', 0, false)).toBe(
      '= quests\n\na'
    )

    const text = '= quests\n\na\tb'
    const checked = setQuestItemChecked(text, 0, true)
    expect(checked).toBe('= quests\n\na\tb\tx')
    expect(parseQuestNote(checked).items).toEqual([
      { text: 'a\tb', checked: true, lineIndex: 0 },
    ])
    expect(setQuestItemChecked(checked, 0, false)).toBe(text)
  })

  it('leaves the text unchanged when the target is invalid, blank, or not part of a list note', () => {
    const text = '= quests\n\na\n\nb'
    expect(setQuestItemChecked(text, -1, true)).toBe(text)
    expect(setQuestItemChecked(text, 1, true)).toBe(text)
    expect(setQuestItemChecked(text, 3, true)).toBe(text)
    expect(setQuestItemChecked(text, 4, true)).toBe(text)
    expect(setQuestItemChecked('= quests', 0, true)).toBe('= quests')
    expect(setQuestItemChecked('not a list\n\na', 0, true)).toBe(
      'not a list\n\na'
    )
  })

  it('keeps no trailing newline when the note had none', () => {
    expect(setQuestItemChecked('= quests\n\na', 0, true)).toBe(
      '= quests\n\na\tx'
    )
  })

  it('keeps a checked empty-text line as a blank line when unchecked', () => {
    const text = '= quests\n\n\tx\nb'
    expect(parseQuestNote(text).items[0]).toEqual({
      text: '',
      checked: true,
      lineIndex: 0,
    })
    const next = setQuestItemChecked(text, 0, false)
    expect(next).toBe('= quests\n\n\nb')
    expect(parseQuestNote(next).items).toEqual([
      { text: 'b', checked: false, lineIndex: 1 },
    ])
  })
})
