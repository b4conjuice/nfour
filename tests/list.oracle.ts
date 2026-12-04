/**
 * This oracle owns the list tab's selection behavior: which rows are checked
 * after a toggle, and the order after moving the selected rows to the start
 * or the end. It owns the helpers that read, toggle, partition, and move a
 * selection in `src/components/list.tsx`, checked through the `List`
 * component's public props.
 *
 * <List items={['a','a','b']} /> // toggle row 2 → only row 2 checked
 * <List items={['a','a','b']} /> // row 2 selected, move end → setItems(['a','b','a'])
 * <List items={['a','b','c','d']} /> // row 3 selected, move start → setItems(['c','a','b','d'])
 * <List items={['a','b']} /> // move end → setItems(['a','b']), no row checked
 *
 * Why does selecting the second `a` in `['a','a','b']` check both rows? The
 * obvious implementation stores the selected text and asks whether the list
 * contains it, so equal text is one selection. The checkbox sits on a row,
 * and the move buttons move rows, so a selection is a set of row positions.
 *
 * Mechanism: a selection is the set of row positions currently checked.
 * Toggling adds or removes exactly that position. A move splits the rows into
 * selected and unselected, joins the two groups in the chosen order, and
 * clears the selection. Equal text is ordinary text; it never joins two rows.
 *
 * For every list and every row, toggling that row checks exactly that row and
 * no other, even when other rows have the same text. Decision by Daniel
 * Lopez (GitHub b4conjuice), 2026-12-03.
 *
 * For every list and every selection, moving the selected rows to the start
 * or the end returns every row exactly once. Decision by Daniel Lopez
 * (GitHub b4conjuice), 2026-12-03.
 *
 * For every list and every selection, a move puts the selected rows at the
 * chosen end, keeps the selected rows' relative order, and keeps the
 * unselected rows' relative order. Decision by Daniel Lopez (GitHub
 * b4conjuice), 2026-12-03.
 *
 * For every list, after a move no row is checked. Decision by Daniel Lopez
 * (GitHub b4conjuice), 2026-12-03.
 *
 * The model replays the plan on a set of row positions. The generated
 * histories vary the items, the toggled positions, and the move direction;
 * the constructed histories reach a duplicate-valued selection and a move
 * with a selected row. The driver renders `List`, enters select mode, clicks
 * checkboxes and move buttons, and records the parent's items and the checked
 * boxes after each action. The check compares the recorded states with the
 * model at the matching checkpoint.
 *
 * Limits: drag mode, the parent's handling of the new order (the note text
 * round-trip), and changes to `items` from outside the component are out of
 * scope. The oracle observes checked boxes and the parent's items, not the
 * rendered text or styles. A move with no selection calls the parent with the
 * same rows; this oracle only requires that the rows and selection stay
 * correct.
 */
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import React from 'react'
import * as fc from 'fast-check'
import { differs, oracleProperty, pass, violation } from '@tanstack/oracles'
import type { Observation, Verdict } from '@tanstack/oracles'

import List from '@/components/list'

type MoveDirection = 'start' | 'end'

type HistoryAction = {
  kind: 'toggle' | 'move'
  row: number
  direction: MoveDirection
}

type History = {
  items: string[]
  actions: HistoryAction[]
}

type Action =
  | { kind: 'toggle'; row: number }
  | { kind: 'move'; direction: MoveDirection }
  | { kind: 'none' }

type Plan = {
  items: string[]
  actions: Action[]
}

type Observed = {
  items: string[]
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
    Array.isArray(record.items) &&
    record.items.every(item => typeof item === 'string') &&
    Array.isArray(record.checked) &&
    record.checked.every(checked => typeof checked === 'boolean')
  )
}

const historyArbitrary: fc.Arbitrary<History> = fc.record({
  items: fc.array(fc.constantFrom('a', 'b', 'c', 'd'), { maxLength: 6 }),
  actions: fc.array(
    fc.record({
      kind: fc.constantFrom('toggle' as const, 'move' as const),
      row: fc.nat({ max: 20 }),
      direction: fc.constantFrom('start' as const, 'end' as const),
    }),
    { maxLength: 6 }
  ),
})

const fixedDuplicateToggle: History = {
  items: ['a', 'a', 'b'],
  actions: [{ kind: 'toggle', row: 1, direction: 'start' }],
}

const fixedMoveSelected: History = {
  items: ['a', 'b', 'c', 'd'],
  actions: [
    { kind: 'toggle', row: 2, direction: 'start' },
    { kind: 'move', row: 0, direction: 'start' },
  ],
}

const makeHistories = () => ({
  arbitrary: historyArbitrary,
  runs: 25,
  fixedSeeds: [1],
  bases: 1,
  drawnBases: 0,
  states: ['duplicate-selected', 'move-with-selection'],
  constructed: [
    {
      name: 'duplicate row toggle (constructed)',
      enters: ['duplicate-selected'],
      build: (): History => fixedDuplicateToggle,
    },
    {
      name: 'move with a selected row (constructed)',
      enters: ['move-with-selection'],
      build: (): History => fixedMoveSelected,
    },
  ],
  fixed: [
    {
      name: 'duplicate row toggle',
      history: fixedDuplicateToggle,
      enters: ['duplicate-selected'],
    },
    {
      name: 'move with a selected row',
      history: fixedMoveSelected,
      enters: ['move-with-selection'],
    },
  ],
})

const resolve = (history: History): Plan => {
  const length = history.items.length
  return {
    items: [...history.items],
    actions: history.actions.map((action): Action => {
      if (action.kind === 'move')
        return { kind: 'move', direction: action.direction }
      if (length === 0) return { kind: 'none' }
      return { kind: 'toggle', row: action.row % length }
    }),
  }
}

const model = (plan: Plan, _trace: ReadonlyArray<Observation>): Expected => {
  let items = [...plan.items]
  const selected = new Set<number>()
  const steps: Step[] = [
    {
      checkpoint: 'setup',
      state: { items: [...items], checked: items.map(() => false) },
    },
  ]

  plan.actions.forEach((action, index) => {
    if (action.kind === 'toggle') {
      if (selected.has(action.row)) selected.delete(action.row)
      else selected.add(action.row)
    } else if (action.kind === 'move') {
      const chosen = items.filter((_, row) => selected.has(row))
      const rest = items.filter((_, row) => !selected.has(row))
      items =
        action.direction === 'start'
          ? [...chosen, ...rest]
          : [...rest, ...chosen]
      selected.clear()
    }

    steps.push({
      checkpoint: `action-${index}`,
      state: {
        items: [...items],
        checked: items.map((_, row) => selected.has(row)),
      },
    })
  })

  return { steps }
}

const driver = (
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void
): void => {
  let items = [...plan.items]
  const setItems = (next: string[]) => {
    items = [...next]
  }

  const view = render(React.createElement(List, { items, setItems }))
  const root = within(view.container)
  const readSafely = (error?: string): Observed => {
    try {
      return {
        items: [...items],
        checked: root
          .queryAllByRole('checkbox')
          .map(box => (box as HTMLInputElement).checked),
        ...(error ? { error } : {}),
      }
    } catch (cause) {
      return {
        items: [...items],
        checked: [],
        error:
          error ?? (cause instanceof Error ? cause.message : String(cause)),
      }
    }
  }
  const attempt = (run: () => void): string | undefined => {
    try {
      run()
      return undefined
    } catch (cause) {
      return cause instanceof Error ? cause.message : String(cause)
    }
  }
  const buttons = () => root.getAllByRole('button')

  try {
    fireEvent.click(buttons()[buttons().length - 1])
    observe('setup', readSafely())

    const selected = new Set<number>()
    let stopped = false
    plan.actions.forEach((action, index) => {
      if (stopped) return
      let error: string | undefined

      if (action.kind === 'toggle') {
        error = attempt(() => {
          const boxes = root.queryAllByRole('checkbox')
          fireEvent.click(boxes[action.row])
        })
        if (!error) {
          if (selected.has(action.row)) selected.delete(action.row)
          else selected.add(action.row)
          if (
            selected.has(action.row) &&
            plan.items.filter(item => item === plan.items[action.row]).length >
              1
          ) {
            observe('reach', 'duplicate-selected')
          }
        }
      } else if (action.kind === 'move') {
        const hadSelection = selected.size > 0
        error = attempt(() => {
          fireEvent.click(buttons()[action.direction === 'start' ? 0 : 1])
        })
        if (!error) {
          selected.clear()
          if (hadSelection) observe('reach', 'move-with-selection')
        }
      }

      if (!error) {
        error = attempt(() =>
          view.rerender(React.createElement(List, { items, setItems }))
        )
      }

      observe(`action-${index}`, readSafely(error))
      if (error) stopped = true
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

const checkSelection = (
  plan: Plan,
  observations: ReadonlyArray<Observation>,
  expected: Expected
): Verdict => {
  for (let index = 0; index < plan.actions.length; index++) {
    if (plan.actions[index]?.kind !== 'toggle') continue
    const checkpoint = `action-${index}`
    const actual = stateAt(observations, checkpoint)
    const owed = expected.steps.find(step => step.checkpoint === checkpoint)
    if (!actual || !owed) continue
    if (actual.error) {
      return violation(
        checkpoint,
        `the toggle threw: ${actual.error}`,
        'per-row selection',
        { actual: actual.error, expected: null }
      )
    }
    const verdict = differs(
      checkpoint,
      'per-row selection',
      actual.checked,
      owed.state.checked,
      'the checked rows differ from the owed checked rows'
    )
    if (verdict) return verdict
  }
  return pass
}

const checkRows = (
  plan: Plan,
  observations: ReadonlyArray<Observation>,
  expected: Expected
): Verdict => {
  for (let index = 0; index < plan.actions.length; index++) {
    if (plan.actions[index]?.kind !== 'move') continue
    const checkpoint = `action-${index}`
    const actual = stateAt(observations, checkpoint)
    const owed = expected.steps.find(step => step.checkpoint === checkpoint)
    if (!actual || !owed) continue
    const verdict = differs(
      checkpoint,
      'move keeps every row',
      [...actual.items].sort(),
      [...owed.state.items].sort(),
      'the moved rows are not the same rows'
    )
    if (verdict) return verdict
  }
  return pass
}

const checkOrder = (
  plan: Plan,
  observations: ReadonlyArray<Observation>,
  expected: Expected
): Verdict => {
  for (let index = 0; index < plan.actions.length; index++) {
    if (plan.actions[index]?.kind !== 'move') continue
    const checkpoint = `action-${index}`
    const actual = stateAt(observations, checkpoint)
    const owed = expected.steps.find(step => step.checkpoint === checkpoint)
    if (!actual || !owed) continue
    const verdict = differs(
      checkpoint,
      'move places and orders the groups',
      actual.items,
      owed.state.items,
      'the moved rows are not in the owed order'
    )
    if (verdict) return verdict
  }
  return pass
}

const checkCleared = (
  plan: Plan,
  observations: ReadonlyArray<Observation>,
  expected: Expected
): Verdict => {
  for (let index = 0; index < plan.actions.length; index++) {
    if (plan.actions[index]?.kind !== 'move') continue
    const checkpoint = `action-${index}`
    const actual = stateAt(observations, checkpoint)
    const owed = expected.steps.find(step => step.checkpoint === checkpoint)
    if (!actual || !owed) continue
    if (actual.error) {
      return violation(
        checkpoint,
        `the move threw: ${actual.error}`,
        'a move clears the selection',
        { actual: actual.error, expected: null }
      )
    }
    const verdict = differs(
      checkpoint,
      'a move clears the selection',
      actual.checked,
      owed.state.checked,
      'a row stayed checked after the move'
    )
    if (verdict) return verdict
  }
  return pass
}

const corruptCheckedAt =
  (checkpoint: string, checked: boolean[]) =>
  (trace: ReadonlyArray<Observation>): ReadonlyArray<Observation> =>
    trace.map(observation =>
      observation.checkpoint === checkpoint && isObserved(observation.value)
        ? { ...observation, value: { ...observation.value, checked } }
        : observation
    )

const corruptItemsAt =
  (checkpoint: string, items: string[]) =>
  (trace: ReadonlyArray<Observation>): ReadonlyArray<Observation> =>
    trace.map(observation =>
      observation.checkpoint === checkpoint && isObserved(observation.value)
        ? { ...observation, value: { ...observation.value, items } }
        : observation
    )

oracleProperty<History, Expected, Plan>({
  id: 'list-tab-selection-per-row',
  law: {
    statement:
      'For every list and every row, toggling that row checks exactly that row and no other, even when other rows have the same text.',
    authority:
      'Decision by Daniel Lopez (GitHub b4conjuice), 2026-12-03: duplicate rows are selected independently.',
    limits:
      'Does not cover drag mode, rendered text or styles, or items changed outside the component.',
  },
  owns: [
    'src/components/list.tsx#rowIsSelected',
    'src/components/list.tsx#toggleSelection',
  ],
  histories: makeHistories(),
  resolve,
  model,
  driver,
  check: checkSelection,
  calibrations: [
    {
      name: 'checks both duplicate rows',
      law: 'per-row selection',
      history: { fixed: 'duplicate row toggle' },
      corrupt: corruptCheckedAt('action-0', [true, true, false]),
    },
  ],
})

oracleProperty<History, Expected, Plan>({
  id: 'list-tab-move-rows',
  law: {
    statement:
      'For every list and every selection, moving the selected rows to the start or the end returns every row exactly once.',
    authority:
      'Decision by Daniel Lopez (GitHub b4conjuice), 2026-12-03: a move reorders rows and does not add or drop one.',
    limits:
      'Does not cover drag mode, the parent handling of the new order, or items changed outside the component.',
  },
  owns: [
    'src/components/list.tsx#partitionBySelection',
    'src/components/list.tsx#moveSelection',
    'src/components/list.tsx#moveSelected',
  ],
  histories: makeHistories(),
  resolve,
  model,
  driver,
  check: checkRows,
  calibrations: [
    {
      name: 'drops a row on a move',
      law: 'move keeps every row',
      history: { fixed: 'move with a selected row' },
      corrupt: corruptItemsAt('action-1', ['a', 'b', 'c']),
    },
  ],
})

oracleProperty<History, Expected, Plan>({
  id: 'list-tab-move-order',
  law: {
    statement:
      "For every list and every selection, a move puts the selected rows at the chosen end, keeps the selected rows' relative order, and keeps the unselected rows' relative order.",
    authority:
      'Decision by Daniel Lopez (GitHub b4conjuice), 2026-12-03: the move is a stable partition.',
    limits:
      'Does not cover drag mode, the parent handling of the new order, or items changed outside the component.',
  },
  owns: [
    'src/components/list.tsx#partitionBySelection',
    'src/components/list.tsx#moveSelection',
    'src/components/list.tsx#moveSelected',
  ],
  histories: makeHistories(),
  resolve,
  model,
  driver,
  check: checkOrder,
  calibrations: [
    {
      name: 'reverses the moved order',
      law: 'move places and orders the groups',
      history: { fixed: 'move with a selected row' },
      corrupt: corruptItemsAt('action-1', ['d', 'c', 'b', 'a']),
    },
  ],
})

oracleProperty<History, Expected, Plan>({
  id: 'list-tab-move-clears-selection',
  law: {
    statement: 'For every list, after a move no row is checked.',
    authority:
      'Decision by Daniel Lopez (GitHub b4conjuice), 2026-12-03: a move clears the selection.',
    limits:
      'Does not cover the other actions after a move; each is checked at its own checkpoint.',
  },
  owns: [
    'src/components/list.tsx#moveSelection',
    'src/components/list.tsx#moveSelected',
  ],
  histories: makeHistories(),
  resolve,
  model,
  driver,
  check: checkCleared,
  calibrations: [
    {
      name: 'leaves a row checked',
      law: 'a move clears the selection',
      history: { fixed: 'move with a selected row' },
      corrupt: corruptCheckedAt('action-1', [true, false, false, false]),
    },
  ],
})
