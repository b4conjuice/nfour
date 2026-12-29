import { useEffect, useRef, useState } from 'react'

import { parseQuestNote, setQuestItemChecked } from '@/lib/quests'

export type QuestSaveStatus = 'idle' | 'saving' | 'error' | 'missing'

export type QuestSaveState = {
  status: QuestSaveStatus
  confirmedText: string
}

export type QuestSaveQueueOptions = {
  initialText: string
  save: (text: string) => Promise<unknown>
  isNotFoundError?: (error: unknown) => boolean
  onStateChange?: (state: QuestSaveState) => void
}

export type QuestSaveQueue = {
  getState: () => QuestSaveState & { desiredText: string }
  enqueue: (text: string) => void
  flush: () => Promise<boolean>
  retry: () => Promise<boolean>
  reconcile: (text: string) => void
  markMissing: () => void
  cancel: () => void
}

export function isNotFoundError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const record = error as {
    data?: { code?: unknown }
    shape?: { data?: { code?: unknown } }
  }
  return (
    record.data?.code === 'NOT_FOUND' ||
    record.shape?.data?.code === 'NOT_FOUND'
  )
}

export function createQuestSaveQueue({
  initialText,
  save,
  isNotFoundError: checkNotFound = isNotFoundError,
  onStateChange,
}: QuestSaveQueueOptions): QuestSaveQueue {
  let confirmedText = initialText
  let desiredText = initialText
  let status: QuestSaveStatus = 'idle'
  let generation = 0
  let running: Promise<boolean> | null = null

  const emit = () => {
    onStateChange?.({ status, confirmedText })
  }

  const setStatus = (next: QuestSaveStatus) => {
    if (status === next) return
    status = next
    emit()
  }

  const drain = (): Promise<boolean> => {
    if (running) return running
    const currentGeneration = generation
    const promise = (async () => {
      if (desiredText === confirmedText) {
        setStatus('idle')
        return true
      }
      setStatus('saving')
      while (desiredText !== confirmedText) {
        if (currentGeneration !== generation) return false
        const snapshot = desiredText
        try {
          await save(snapshot)
        } catch (error) {
          if (currentGeneration !== generation) return false
          setStatus(checkNotFound(error) ? 'missing' : 'error')
          return false
        }
        if (currentGeneration !== generation) return false
        confirmedText = snapshot
        emit()
      }
      if (currentGeneration === generation) {
        setStatus('idle')
      }
      return currentGeneration === generation
    })()
    running = promise
    void promise.then(
      () => {
        if (running === promise) running = null
      },
      () => {
        if (running === promise) running = null
      }
    )
    return promise
  }

  const start = (): Promise<boolean> => {
    if (status === 'error' || status === 'missing') {
      return Promise.resolve(false)
    }
    if (running) return running
    if (desiredText === confirmedText) {
      setStatus('idle')
      return Promise.resolve(true)
    }
    return drain()
  }

  return {
    getState: () => ({ status, confirmedText, desiredText }),
    enqueue: text => {
      if (status === 'error' || status === 'missing') return
      desiredText = text
      void start()
    },
    flush: () => start(),
    retry: () => {
      if (status !== 'error') {
        return Promise.resolve(
          status === 'idle' && desiredText === confirmedText
        )
      }
      status = 'idle'
      emit()
      return start()
    },
    reconcile: text => {
      generation += 1
      running = null
      confirmedText = text
      desiredText = text
      status = 'idle'
      emit()
    },
    markMissing: () => {
      generation += 1
      running = null
      status = 'missing'
      emit()
    },
    cancel: () => {
      generation += 1
      running = null
      desiredText = confirmedText
      status = 'idle'
      emit()
    },
  }
}

const QUEST_IDLE_TIMEOUT_MS = 10_000

export function flushWithTimeout(
  flush: () => Promise<boolean>,
  timeoutMs = QUEST_IDLE_TIMEOUT_MS
): Promise<'saved' | 'failed' | 'timeout'> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>(resolve => {
    timeoutId = setTimeout(() => resolve('timeout'), timeoutMs)
  })
  const result = flush().then((ok): 'saved' | 'failed' =>
    ok ? 'saved' : 'failed'
  )
  return Promise.race<'saved' | 'failed' | 'timeout'>([
    result,
    timeout,
  ]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId)
  })
}

export default function useQuestSave({
  initialText,
  save,
  onIdle,
}: {
  initialText: string
  save: (text: string) => Promise<unknown>
  onIdle?: () => void
}) {
  const saveRef = useRef(save)
  saveRef.current = save
  const onIdleRef = useRef(onIdle)
  onIdleRef.current = onIdle

  const [text, setText] = useState(initialText)
  const [status, setStatus] = useState<QuestSaveStatus>('idle')
  const [confirmedText, setConfirmedText] = useState(initialText)
  const textRef = useRef(initialText)
  const confirmedRef = useRef(initialText)
  const statusRef = useRef<QuestSaveStatus>('idle')
  const queueRef = useRef<QuestSaveQueue | null>(null)

  if (!queueRef.current) {
    queueRef.current = createQuestSaveQueue({
      initialText,
      save: nextText => saveRef.current(nextText),
      onStateChange: state => {
        if (statusRef.current === 'saving' && state.status === 'idle') {
          onIdleRef.current?.()
        }
        statusRef.current = state.status
        confirmedRef.current = state.confirmedText
        setStatus(state.status)
        setConfirmedText(state.confirmedText)
      },
    })
  }
  const queue = queueRef.current

  useEffect(() => {
    return () => {
      queue.cancel()
    }
  }, [queue])

  const toggle = (lineIndex: number) => {
    if (statusRef.current === 'error' || statusRef.current === 'missing') return
    const current = textRef.current
    const item = parseQuestNote(current).items.find(
      candidate => candidate.lineIndex === lineIndex
    )
    if (!item) return
    const next = setQuestItemChecked(current, lineIndex, !item.checked)
    if (next === current) return
    textRef.current = next
    setText(next)
    queue.enqueue(next)
  }

  const reconcile = (serverText: string) => {
    textRef.current = serverText
    confirmedRef.current = serverText
    setText(serverText)
    setConfirmedText(serverText)
    queue.reconcile(serverText)
  }

  const discard = () => {
    queue.cancel()
    const confirmed = confirmedRef.current
    textRef.current = confirmed
    setText(confirmed)
  }

  const markMissing = () => {
    queue.markMissing()
  }

  const hasPending =
    status !== 'missing' && (status !== 'idle' || text !== confirmedText)

  return {
    text,
    status,
    confirmedText,
    hasPending,
    toggle,
    retry: () => queue.retry(),
    flush: () => queue.flush(),
    reconcile,
    discard,
    markMissing,
  }
}
