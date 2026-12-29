import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { transformNoteText } from '@/lib/transforms/notes'

const hasDatabase = Boolean(process.env.DATABASE_URL)

describe.skipIf(!hasDatabase)('note ownership writes (integration)', () => {
  it('updates text and tags only for the note owner', async () => {
    const { db } = await import('@/db')
    const { createNote, updateNoteTags, updateNoteText } =
      await import('@/db/notes')
    const { notes } = await import('@/db/schema')

    const created = await createNote({
      ...transformNoteText('= quests\n\na'),
      author: 'owner-test-user',
      tags: ['initial'],
    })

    try {
      const otherText = await updateNoteText({
        id: created.id,
        userId: 'someone-else',
        fields: transformNoteText('= quests\n\nb'),
      })
      expect(otherText).toBeNull()

      const otherTags = await updateNoteTags({
        id: created.id,
        userId: 'someone-else',
        tags: ['hacked'],
      })
      expect(otherTags).toBeNull()

      const ownerText = await updateNoteText({
        id: created.id,
        userId: 'owner-test-user',
        fields: transformNoteText('= quests\n\na\tx'),
      })
      expect(ownerText?.text).toBe('= quests\n\na\tx')
      expect(ownerText?.list).toEqual(['a\tx'])

      const ownerTags = await updateNoteTags({
        id: created.id,
        userId: 'owner-test-user',
        tags: ['updated'],
      })
      expect(ownerTags?.tags).toEqual(['updated'])

      const missingText = await updateNoteText({
        id: created.id + 1_000_000,
        userId: 'owner-test-user',
        fields: transformNoteText('= missing'),
      })
      expect(missingText).toBeNull()
    } finally {
      await db.delete(notes).where(eq(notes.id, created.id))
    }
  })
})
