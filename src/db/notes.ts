import { auth } from '@clerk/tanstack-react-start/server'
import {
  and,
  arrayContains,
  desc as orderByDesc,
  eq,
  ilike,
  or,
  sql,
} from 'drizzle-orm'

import { db } from '@/db'
import type { NewNote, Note } from '@/lib/types'
import { notes } from './schema'

const LIMIT = 100

export async function getNotes({
  offset,
  q,
  tags,
}: { offset?: number; q?: string; tags?: string[] } = {}) {
  const user = await auth()

  if (!user.userId) throw new Error('unauthorized')

  return await db.query.notes.findMany({
    where: and(
      eq(notes.author, user.userId),
      q
        ? or(ilike(notes.title, `%${q}%`), ilike(notes.body, `%${q}%`))
        : undefined,
      tags && tags.length > 0 ? arrayContains(notes.tags, tags) : undefined
    ),
    orderBy: (model, { desc }) => [desc(model.updatedAt), desc(model.id)],
    limit: LIMIT,
    offset,
  })
}

export async function getTags() {
  const user = await auth()

  if (!user.userId) throw new Error('unauthorized')

  const rows = await db
    .select({ tag: sql<string>`t.tag`.as('tag') })
    .from(notes)
    .crossJoin(sql`unnest(${notes.tags}) WITH ORDINALITY as t(tag, ord)`)
    .where(eq(notes.author, user.userId))
    .orderBy(orderByDesc(notes.updatedAt), orderByDesc(notes.id), sql`t.ord`)

  return [...new Set(rows.map(row => row.tag))]
}

export async function getNote(id: number) {
  const note = await db.query.notes.findFirst({
    where: (model, { eq }) => and(eq(model.id, id)),
  })

  return note ?? null
}

export async function deleteNote(id: number) {
  const user = await auth()

  if (!user.userId) throw new Error('unauthorized')

  const deleted = await db
    .delete(notes)
    .where(and(eq(notes.id, id), eq(notes.author, user.userId)))
    .returning({ id: notes.id })

  return deleted.length > 0
}

export async function saveNote(note: Note | NewNote) {
  const newNotes = await db
    .insert(notes)
    .values(note)
    .onConflictDoUpdate({
      target: notes.id,
      set: note,
    })
    .returning()
  if (newNotes.length < 0) {
    throw new Error('something went wrong')
  }
  const newNote = newNotes[0]
  return newNote
}
