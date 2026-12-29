import { z } from 'zod'
import { auth } from '@clerk/tanstack-react-start/server'
import { TRPCError } from '@trpc/server'
import type { TRPCRouterRecord } from '@trpc/server'

import { publicProcedure } from '../init'

import {
  createNote,
  deleteNote,
  getNote,
  getNotes,
  getTags,
  updateNoteTags,
  updateNoteTextVersioned,
} from '@/db/notes'
import { transformNoteFields, transformNoteText } from '@/lib/transforms/notes'
import { NoteOptionsSchema } from '@/lib/types'

export const notesRouter = {
  getById: publicProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const noteId = input.id

      return await getNote(noteId)
    }),
  getAll: publicProcedure
    .input(
      z
        .object({
          offset: z.number().optional(),
          q: z.string().optional(),
          tags: z.array(z.string()).optional(),
        })
        .optional()
    )
    .query(async ({ input }) => {
      return await getNotes(input)
    }),
  getTags: publicProcedure.query(async () => {
    return await getTags()
  }),
  deleteNote: publicProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input }) => {
      const user = await auth()

      if (!user.userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'unauthorized - you must be signed in',
        })
      }

      const deleted = await deleteNote(input.id)

      if (!deleted) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'note not found',
        })
      }
    }),
  createNote: publicProcedure
    .input(z.object({ noteOptions: NoteOptionsSchema }))
    .mutation(async ({ input }) => {
      const user = await auth()

      if (!user.userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'unauthorized - you must be signed in',
        })
      }

      const note = {
        ...transformNoteFields(input.noteOptions),
        author: user.userId,
      }

      const { id: noteId } = await createNote(note)

      return noteId
    }),
  saveNoteText: publicProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        text: z.string(),
        expectedUpdatedAt: z.date().nullable(),
      })
    )
    .mutation(async ({ input }) => {
      const user = await auth()

      if (!user.userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'unauthorized - you must be signed in',
        })
      }

      const result = await updateNoteTextVersioned({
        id: input.id,
        userId: user.userId,
        fields: transformNoteText(input.text),
        expectedUpdatedAt: input.expectedUpdatedAt,
      })

      if (result.status === 'not_found') {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'note not found',
        })
      }

      if (result.status === 'conflict') {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'note changed since it was loaded',
        })
      }

      return result.note
    }),
  saveNoteTags: publicProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        tags: z.array(z.string()),
      })
    )
    .mutation(async ({ input }) => {
      const user = await auth()

      if (!user.userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'unauthorized - you must be signed in',
        })
      }

      const note = await updateNoteTags({
        id: input.id,
        userId: user.userId,
        tags: input.tags,
      })

      if (!note) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'note not found',
        })
      }

      return note
    }),
} satisfies TRPCRouterRecord
