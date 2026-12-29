const NOTE_SYNC_CHANNEL = 'nfour-note-sync'

export type NoteSyncMessage = {
  sourceId: string
  noteId: number
  text: string
  updatedAt: Date
}

function isNoteSyncMessage(value: unknown): value is NoteSyncMessage {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.sourceId === 'string' &&
    typeof record.noteId === 'number' &&
    typeof record.text === 'string' &&
    record.updatedAt instanceof Date
  )
}

export function createNoteSyncSourceId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function publishNoteUpdate(message: NoteSyncMessage) {
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(NOTE_SYNC_CHANNEL)
  channel.postMessage(message)
  channel.close()
}

export function subscribeNoteUpdates(
  handler: (message: NoteSyncMessage) => void
): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {}
  const channel = new BroadcastChannel(NOTE_SYNC_CHANNEL)
  channel.onmessage = event => {
    if (isNoteSyncMessage(event.data)) {
      handler(event.data)
    }
  }
  return () => {
    channel.onmessage = null
    channel.close()
  }
}
