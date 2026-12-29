import { describe, expect, it, vi } from 'vitest'

import {
  createQuestSaveQueue,
  flushWithTimeout,
  isConflictError,
  isNotFoundError,
} from '@/lib/useQuestSave'
import type { QuestSaveState } from '@/lib/useQuestSave'

const deferred = () => {
  let resolve: () => void = () => {}
  const promise = new Promise<void>(res => {
    resolve = res
  })
  return { promise, resolve }
}

describe('isNotFoundError', () => {
  it('recognizes NOT_FOUND in data and shape.data', () => {
    expect(isNotFoundError({ data: { code: 'NOT_FOUND' } })).toBe(true)
    expect(isNotFoundError({ shape: { data: { code: 'NOT_FOUND' } } })).toBe(
      true
    )
    expect(isNotFoundError({ data: { code: 'INTERNAL_SERVER_ERROR' } })).toBe(
      false
    )
    expect(isNotFoundError(new Error('boom'))).toBe(false)
    expect(isNotFoundError(null)).toBe(false)
  })
})

describe('isConflictError', () => {
  it('recognizes CONFLICT in data and shape.data', () => {
    expect(isConflictError({ data: { code: 'CONFLICT' } })).toBe(true)
    expect(isConflictError({ shape: { data: { code: 'CONFLICT' } } })).toBe(
      true
    )
    expect(isConflictError({ data: { code: 'NOT_FOUND' } })).toBe(false)
    expect(isConflictError(new Error('boom'))).toBe(false)
    expect(isConflictError(null)).toBe(false)
  })
})

describe('createQuestSaveQueue', () => {
  it('coalesces rapid changes and saves the latest text after the active write', async () => {
    const first = deferred()
    const calls: string[] = []
    const save = vi.fn((text: string) => {
      calls.push(text)
      return calls.length === 1 ? first.promise : Promise.resolve()
    })
    const states: QuestSaveState[] = []
    const queue = createQuestSaveQueue({
      initialText: 'init',
      save,
      onStateChange: state => states.push(state),
    })

    queue.enqueue('a')
    expect(queue.getState().status).toBe('saving')
    queue.enqueue('b')
    expect(calls).toEqual(['a'])

    first.resolve()
    const ok = await queue.flush()
    expect(ok).toBe(true)
    expect(calls).toEqual(['a', 'b'])
    expect(queue.getState()).toEqual({
      status: 'idle',
      confirmedText: 'b',
      desiredText: 'b',
    })
    expect(states.map(state => state.status)).toEqual([
      'saving',
      'saving',
      'saving',
      'idle',
    ])
  })

  it('pauses on a generic failure and retries the latest desired text', async () => {
    let shouldFail = true
    const save = vi.fn(async (text: string) => {
      if (shouldFail) throw new Error('network')
      return text
    })
    const queue = createQuestSaveQueue({ initialText: 'init', save })

    queue.enqueue('a')
    expect(await queue.flush()).toBe(false)
    expect(queue.getState()).toEqual({
      status: 'error',
      confirmedText: 'init',
      desiredText: 'a',
    })

    queue.enqueue('b')
    expect(queue.getState().desiredText).toBe('a')
    expect(save).toHaveBeenCalledTimes(1)

    shouldFail = false
    expect(await queue.retry()).toBe(true)
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith('a')
    expect(queue.getState()).toEqual({
      status: 'idle',
      confirmedText: 'a',
      desiredText: 'a',
    })
  })

  it('treats NOT_FOUND as terminal missing until reconciled', async () => {
    const save = vi.fn(async () => {
      throw { data: { code: 'NOT_FOUND' } }
    })
    const queue = createQuestSaveQueue({ initialText: 'init', save })

    queue.enqueue('a')
    expect(await queue.flush()).toBe(false)
    expect(queue.getState()).toEqual({
      status: 'missing',
      confirmedText: 'init',
      desiredText: 'a',
    })

    queue.enqueue('b')
    expect(await queue.flush()).toBe(false)
    expect(await queue.retry()).toBe(false)
    expect(save).toHaveBeenCalledTimes(1)
    expect(queue.getState().desiredText).toBe('a')

    queue.reconcile('server')
    expect(queue.getState()).toEqual({
      status: 'idle',
      confirmedText: 'server',
      desiredText: 'server',
    })
  })

  it('pauses on a conflict until reconciled', async () => {
    const save = vi.fn(async () => {
      throw { data: { code: 'CONFLICT' } }
    })
    const queue = createQuestSaveQueue({ initialText: 'init', save })

    queue.enqueue('a')
    expect(await queue.flush()).toBe(false)
    expect(queue.getState()).toEqual({
      status: 'conflict',
      confirmedText: 'init',
      desiredText: 'a',
    })

    queue.enqueue('b')
    expect(save).toHaveBeenCalledTimes(1)
    expect(await queue.retry()).toBe(false)
    expect(queue.getState().status).toBe('conflict')

    queue.reconcile('server')
    expect(queue.getState()).toEqual({
      status: 'idle',
      confirmedText: 'server',
      desiredText: 'server',
    })
  })

  it('reports confirmed server results for current saves only', async () => {
    const instant = vi.fn(async (text: string) => ({ text }))
    const onConfirmed = vi.fn()
    const queue = createQuestSaveQueue({
      initialText: 'init',
      save: instant,
      onConfirmed,
    })
    queue.enqueue('a')
    expect(await queue.flush()).toBe(true)
    expect(onConfirmed).toHaveBeenCalledWith({ text: 'a' }, 'a')

    const pending = deferred()
    const lateConfirmed = vi.fn()
    const lateQueue = createQuestSaveQueue({
      initialText: 'init',
      save: () => pending.promise,
      onConfirmed: lateConfirmed,
    })
    lateQueue.enqueue('a')
    lateQueue.reconcile('server')
    pending.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(lateConfirmed).not.toHaveBeenCalled()
  })

  it('ignores a late save response after reconciling', async () => {
    const pending = deferred()
    const save = vi.fn(() => pending.promise)
    const queue = createQuestSaveQueue({ initialText: 'init', save })

    queue.enqueue('a')
    expect(queue.getState().status).toBe('saving')
    queue.reconcile('server')
    expect(queue.getState()).toEqual({
      status: 'idle',
      confirmedText: 'server',
      desiredText: 'server',
    })

    pending.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(queue.getState()).toEqual({
      status: 'idle',
      confirmedText: 'server',
      desiredText: 'server',
    })
  })

  it('cancels pending work without letting an in-flight response update state', async () => {
    const pending = deferred()
    const queue = createQuestSaveQueue({
      initialText: 'init',
      save: () => pending.promise,
    })

    queue.enqueue('a')
    queue.cancel()
    expect(queue.getState()).toEqual({
      status: 'idle',
      confirmedText: 'init',
      desiredText: 'init',
    })
    pending.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(queue.getState()).toEqual({
      status: 'idle',
      confirmedText: 'init',
      desiredText: 'init',
    })
  })
})

describe('flushWithTimeout', () => {
  it('returns saved for a completed flush', async () => {
    expect(await flushWithTimeout(async () => true, 50)).toBe('saved')
  })

  it('returns failed for a failed flush', async () => {
    expect(await flushWithTimeout(async () => false, 50)).toBe('failed')
  })

  it('returns timeout when the flush does not finish in time', async () => {
    expect(
      await flushWithTimeout(() => new Promise<boolean>(() => {}), 5)
    ).toBe('timeout')
  })
})
