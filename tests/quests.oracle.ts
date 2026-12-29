/**
 * This oracle owns quest toggling through the `QuestList` component and
 * `setQuestItemChecked`: toggling a rendered quest changes only that quest's
 * line, formats it canonically, and preserves every other line (including
 * blank lines and trailing newlines).
 *
 * `= quests\n\na\n\nb\tx\n` // toggle quest 1 -> `= quests\n\na\tx\n\nb\tx\n`
 * `= quests\n\n\tx\nb` // toggle quest 1 (checked empty text) -> `= quests\n\n\nb`
 *
 * Mechanism: a quest note is `= title\n\n` followed by raw body lines. Items
 * are the non-blank lines; whitespace-only lines stay in place. Checked
 * items end with a tab followed by `x`, `X`, `[x]`, or `[X]`; tabs earlier in
 * the line are part of the item text. Toggling formats only the target line as
 * `<text>\tx` (checked) or `<text>` (unchecked), so unchecking an empty-text
 * `\tx` line leaves a blank line behind. The model keeps the raw line array,
 * updates the item's line, and predicts the rendered checkboxes. The driver
 * renders `QuestList`, clicks the chosen checkbox, updates the note text
 * through `setQuestItemChecked`, and rerenders. The check compares the text
 * and checkbox states at each checkpoint.
 *
 * Limits: adding, removing, and reordering lines; CRLF; and direct edits to
 * the note page are out of scope. The check observes text and checkbox states,
 * not styles or accessibility names.
 */
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import React from 'react'
import * as fc from 'fast-check'
import { differs, oracleProperty, pass, violation } from '@tanstack/oracles'
import type { Observation, Verdict } from '@tanstack/oracles'

import QuestList from '@/components/quest-list'
import { parseQuestNote, setQuestItemChecked } from '@/lib/quests'

type History = {
  lines: string[]
  hasBody: boolean
  trailingNewline: boolean
  actions: number[]
}

type Observed = {
  text: string
  checked: boolean[]
  error?: string
}

type Step = {
  checkpoint: string
  state: Observed
}

type Expected = {
  steps: Step[]
}

const isObserved = (value: unknown): value is Observed => {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.text === 'string' &&
    Array.isArray(record.checked) &&
    record.checked.every(item => typeof item === 'boolean')
  )
}

const historyArbitrary: fc.Arbitrary<History> = fc.record({
  lines: fc.array(
    fc.constantFrom(
      'a',
      'b',
      'c\tx',
      'd\tfoo',
      'a\tx',
      'a\tX',
      'a\t[x]',
      'a\tb',
      'a\tb\tx',
      '\tx',
      '',
      ' '
    ),
    { maxLength: 6 }
  ),
  hasBody: fc.boolean(),
  trailingNewline: fc.boolean(),
  actions: fc.array(fc.nat({ max: 50 }), { maxLength: 6 }),
})

const fixedToggle: History = {
  lines: ['a', '', 'c\tx', ''],
  hasBody: true,
  trailingNewline: true,
  actions: [0, 2],
}

const makeHistories = () => ({
  arbitrary: historyArbitrary,
  runs: 20,
  fixedSeeds: [1],
  bases: 1,
  drawnBases: 0,
  fixed: [
    {
      name: 'preserve blank lines and trailing newline',
      history: fixedToggle,
    },
  ],
})

const model = (plan: History, _trace: ReadonlyArray<Observation>): Expected => {
  let lines = plan.hasBody ? [...plan.lines] : []
  const steps: Step[] = []

  const buildText = () => {
    if (!plan.hasBody) return '= quests'
    const base = `= quests\n\n${lines.join('\n')}`
    return plan.trailingNewline ? `${base}\n` : base
  }

  const currentItems = () => {
    if (!plan.hasBody) return []
    return lines.flatMap((line, lineIndex) => {
      if (line.trim() === '') return []
      const tabIndex = line.lastIndexOf('\t')
      const marker = tabIndex === -1 ? null : line.slice(tabIndex + 1)
      const checked =
        marker === 'x' || marker === 'X' || marker === '[x]' || marker === '[X]'
      const text = checked ? line.slice(0, tabIndex) : line
      return [{ text, checked, lineIndex }]
    })
  }

  const observe = (checkpoint: string) => {
    steps.push({
      checkpoint,
      state: {
        text: buildText(),
        checked: currentItems().map(item => item.checked),
      },
    })
  }

  observe('setup')
  plan.actions.forEach((rawAction, index) => {
    const items = currentItems()
    if (items.length > 0) {
      const item = items[rawAction % items.length]
      const nextChecked = !item.checked
      const nextLine = nextChecked ? `${item.text}\tx` : item.text
      lines = lines.map((line, lineIndex) =>
        lineIndex === item.lineIndex ? nextLine : line
      )
    }
    observe(`action-${index}`)
  })

  return { steps }
}

const driver = (
  plan: History,
  observe: (checkpoint: string, value: unknown) => void
): void => {
  const buildText = (lines: string[]) => {
    if (!plan.hasBody) return '= quests'
    const base = `= quests\n\n${lines.join('\n')}`
    return plan.trailingNewline ? `${base}\n` : base
  }
  let text = buildText(plan.lines)
  const onToggle = (lineIndex: number) => {
    const item = parseQuestNote(text).items.find(
      candidate => candidate.lineIndex === lineIndex
    )
    if (!item) return
    text = setQuestItemChecked(text, lineIndex, !item.checked)
  }

  const view = render(
    React.createElement(QuestList, {
      items: parseQuestNote(text).items,
      onToggle,
    })
  )
  const root = within(view.container)

  const readSafely = (error?: string): Observed => {
    try {
      return {
        text,
        checked: root
          .queryAllByRole('checkbox')
          .map(box => (box as HTMLInputElement).checked),
        ...(error ? { error } : {}),
      }
    } catch (cause) {
      return {
        text,
        checked: [],
        error:
          error ?? (cause instanceof Error ? cause.message : String(cause)),
      }
    }
  }

  try {
    observe('setup', readSafely())
    plan.actions.forEach((rawAction, index) => {
      const boxes = root.queryAllByRole('checkbox')
      let error: string | undefined
      if (boxes.length > 0) {
        try {
          const box = boxes[rawAction % boxes.length]
          fireEvent.click(box)
        } catch (cause) {
          error = cause instanceof Error ? cause.message : String(cause)
        }
      }
      if (!error) {
        try {
          view.rerender(
            React.createElement(QuestList, {
              items: parseQuestNote(text).items,
              onToggle,
            })
          )
        } catch (cause) {
          error = cause instanceof Error ? cause.message : String(cause)
        }
      }
      observe(`action-${index}`, readSafely(error))
    })
  } finally {
    cleanup()
  }
}

const stateAt = (
  observations: ReadonlyArray<Observation>,
  checkpoint: string
): Observed | undefined => {
  const observation = observations.find(item => item.checkpoint === checkpoint)
  return observation && isObserved(observation.value)
    ? observation.value
    : undefined
}

const check = (
  _plan: History,
  observations: ReadonlyArray<Observation>,
  expected: Expected
): Verdict => {
  for (const owed of expected.steps) {
    const actual = stateAt(observations, owed.checkpoint)
    if (!actual) continue
    if (actual.error) {
      return violation(
        owed.checkpoint,
        `the toggle threw: ${actual.error}`,
        'toggle preserves every other line',
        { actual: actual.error, expected: null }
      )
    }
    const textVerdict = differs(
      owed.checkpoint,
      'toggle preserves every other line',
      actual.text,
      owed.state.text,
      'the quest text differs from the owed text'
    )
    if (textVerdict) return textVerdict
    const checkedVerdict = differs(
      owed.checkpoint,
      'toggle checks only the chosen quest',
      actual.checked,
      owed.state.checked,
      'the checked quests differ from the owed checked quests'
    )
    if (checkedVerdict) return checkedVerdict
  }
  return pass
}

const corruptTextAt =
  (checkpoint: string, text: string) =>
  (trace: ReadonlyArray<Observation>): ReadonlyArray<Observation> =>
    trace.map(observation =>
      observation.checkpoint === checkpoint && isObserved(observation.value)
        ? { ...observation, value: { ...observation.value, text } }
        : observation
    )

oracleProperty<History, Expected, History>({
  id: 'quest-toggle-preserves-lines',
  law: {
    statement:
      'For every quest note and every quest, toggling that quest changes only its own line to canonical checked or unchecked form and preserves every other line.',
    authority:
      'Approved quests plan: lineIndex is a raw body line index, blank lines and trailing newlines are preserved, and unchecked empty-text lines stay as blank lines.',
    limits:
      'Does not cover adding, removing, or reordering lines, CRLF, styles, or accessibility names.',
  },
  owns: [
    'src/lib/quests.ts#setQuestItemChecked',
    'src/lib/quests.ts#parseQuestNote',
    'src/components/quest-list.tsx#QuestList',
  ],
  histories: makeHistories(),
  resolve: history => history,
  model,
  driver,
  check,
  calibrations: [
    {
      name: 'drops the trailing newline',
      law: 'toggle preserves every other line',
      history: { fixed: 'preserve blank lines and trailing newline' },
      corrupt: corruptTextAt('action-1', '= quests\n\na\tx\n\nc'),
    },
  ],
})
