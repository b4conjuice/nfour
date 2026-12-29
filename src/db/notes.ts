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
    where: model => eq(model.id, id),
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

export async function createNote(note: NewNote) {
  const newNotes = await db.insert(notes).values(note).returning()
  const newNote = newNotes.at(0)
  if (!newNote) {
    throw new Error('something went wrong')
  }
  return newNote
}

export async function updateNoteText({
  id,
  userId,
  fields,
}: {
  id: number
  userId: string
  fields: Pick<Note, 'text' | 'title' | 'body' | 'list' | 'markdown'>
}) {
  const updated = await db
    .update(notes)
    .set(fields)
    .where(and(eq(notes.id, id), eq(notes.author, userId)))
    .returning()
  return updated.at(0) ?? null
}

export type UpdateNoteTextResult =
  | { status: 'updated'; note: Note }
  | { status: 'not_found' }
  | { status: 'conflict' }

export async function updateNoteTextVersioned({
  id,
  userId,
  fields,
  expectedUpdatedAt,
}: {
  id: number
  userId: string
  fields: Pick<Note, 'text' | 'title' | 'body' | 'list' | 'markdown'>
  expectedUpdatedAt: Date | null
}): Promise<UpdateNoteTextResult> {
  return await db.transaction(async tx => {
    const existing = await tx
      .select()
      .from(notes)
      .where(and(eq(notes.id, id), eq(notes.author, userId)))
      .for('update')
    const current = existing.at(0)
    if (!current) return { status: 'not_found' }
    const currentUpdatedAt = current.updatedAt?.getTime() ?? null
    const expectedUpdatedAtMs = expectedUpdatedAt?.getTime() ?? null
    if (currentUpdatedAt !== expectedUpdatedAtMs) {
      return { status: 'conflict' }
    }

    const updated = await tx
      .update(notes)
      .set({
        ...fields,
        updatedAt: new Date(Math.max(Date.now(), (currentUpdatedAt ?? 0) + 1)),
      })
      .where(and(eq(notes.id, id), eq(notes.author, userId)))
      .returning()
    const note = updated.at(0)
    if (!note) return { status: 'not_found' }
    return { status: 'updated', note }
  })
}

export async function updateNoteTags({
  id,
  userId,
  tags,
}: {
  id: number
  userId: string
  tags: string[]
}) {
  const updated = await db
    .update(notes)
    .set({ tags })
    .where(and(eq(notes.id, id), eq(notes.author, userId)))
    .returning()
  return updated.at(0) ?? null
}
