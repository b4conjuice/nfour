import { useEffect, useRef, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useBlocker } from '@tanstack/react-router'
import {
  Show,
  SignInButton,
  UserButton,
  useUser,
} from '@clerk/tanstack-react-start'
import {
  ArrowLeftIcon,
  ArrowRightStartOnRectangleIcon,
} from '@heroicons/react/20/solid'

import Modal from '@/components/modal'
import QuestList from '@/components/quest-list'
import { useTRPC } from '@/integrations/trpc/react'
import { isQuestNote, parseQuestNote } from '@/lib/quests'
import {
  createNoteSyncSourceId,
  publishNoteUpdate,
  subscribeNoteUpdates,
} from '@/lib/noteSync'
import type { NoteSyncMessage } from '@/lib/noteSync'
import useBeforeUnload from '@/lib/useBeforeUnload'
import useQuestSave, { flushWithTimeout } from '@/lib/useQuestSave'
import type { Note } from '@/lib/types'
import { DEFAULT_TITLE } from '@/routes/__root'
import { getNoteTitle } from '@/server/notes'

export const Route = createFileRoute('/quests/$noteId')({
  component: RouteComponent,
  loader: async ({ params }) => {
    const title = await getNoteTitle({ data: Number(params.noteId) })
    return { title }
  },
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? DEFAULT_TITLE }],
  }),
})

function QuestHeader({ title, noteId }: { title: string; noteId: string }) {
  const { user } = useUser()
  const username = user?.username
  return (
    <header className='mb-4 flex w-full items-center gap-3 px-4 pt-4'>
      <Link
        to='/notes/$noteId'
        params={{ noteId }}
        className='text-cb-yellow hover:text-cb-yellow/75 shrink-0'
        aria-label='back to note'
      >
        <ArrowLeftIcon className='h-6 w-6' />
      </Link>
      <h1 className='min-w-0 grow truncate font-bold'>{title}</h1>
      <div className='flex shrink-0 justify-end'>
        <Show when='signed-out'>
          <SignInButton>
            <ArrowRightStartOnRectangleIcon className='text-cb-white h-6 w-6 hover:cursor-pointer' />
          </SignInButton>
        </Show>
        <Show when='signed-in'>
          <div className='text-cb-white flex space-x-2'>
            {username && <span>{username}</span>}
            <UserButton />
          </div>
        </Show>
      </div>
    </header>
  )
}

function QuestStatus({
  title,
  noteId,
  message,
}: {
  title: string
  noteId: string
  message: string
}) {
  return (
    <>
      <QuestHeader title={title} noteId={noteId} />
      <main className='flex grow flex-col items-center justify-center gap-4 p-4 text-center'>
        <p>{message}</p>
        <Link
          className='text-cb-yellow hover:text-cb-yellow/75'
          to='/'
          search={{ q: undefined }}
        >
          back to notes
        </Link>
      </main>
    </>
  )
}

function QuestNoteEditor({
  note,
  canEdit,
  authLoaded,
  isSignedIn,
}: {
  note: Note
  canEdit: boolean
  authLoaded: boolean
  isSignedIn: boolean
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const [isReloading, setIsReloading] = useState(false)
  const [isResolvingNavigation, setIsResolvingNavigation] = useState(false)
  const [reloadError, setReloadError] = useState<string | null>(null)
  const [remoteUpdate, setRemoteUpdate] = useState<NoteSyncMessage | null>(null)
  const syncSourceIdRef = useRef(createNoteSyncSourceId())
  const versionRef = useRef<Date | null>(note.updatedAt)

  const { mutateAsync: saveNoteText } = useMutation(
    trpc.notes.saveNoteText.mutationOptions()
  )

  const {
    text,
    status,
    hasPending,
    toggle,
    retry,
    flush,
    reconcile,
    discard,
    markMissing,
  } = useQuestSave({
    initialText: note.text,
    save: async nextText => {
      return await saveNoteText({
        id: note.id,
        text: nextText,
        expectedUpdatedAt: versionRef.current,
      })
    },
    onConfirmed: updated => {
      versionRef.current = updated.updatedAt
      setRemoteUpdate(null)
      queryClient.setQueryData(
        trpc.notes.getById.queryKey({ id: note.id }),
        updated
      )
      if (updated.updatedAt) {
        publishNoteUpdate({
          sourceId: syncSourceIdRef.current,
          noteId: note.id,
          text: updated.text,
          updatedAt: updated.updatedAt,
        })
      }
    },
    onIdle: () => {
      void Promise.all([
        queryClient.invalidateQueries(
          trpc.notes.getById.queryFilter({ id: note.id })
        ),
        queryClient.invalidateQueries(trpc.notes.getAll.pathFilter()),
      ])
    },
  })

  const stateRef = useRef({ hasPending, status })
  stateRef.current = { hasPending, status }
  const textRef = useRef(text)
  textRef.current = text
  const reconcileRef = useRef(reconcile)
  reconcileRef.current = reconcile

  useEffect(() => {
    return subscribeNoteUpdates(message => {
      if (message.noteId !== note.id) return
      if (message.sourceId === syncSourceIdRef.current) return
      const current = stateRef.current
      if (current.hasPending || current.status !== 'idle') {
        setRemoteUpdate(message)
        return
      }
      if (message.text === textRef.current) return
      versionRef.current = message.updatedAt
      queryClient.setQueryData(
        trpc.notes.getById.queryKey({ id: note.id }),
        old =>
          old
            ? {
                ...old,
                text: message.text,
                updatedAt: message.updatedAt,
              }
            : old
      )
      reconcileRef.current(message.text)
      setRemoteUpdate(null)
      void queryClient.invalidateQueries(trpc.notes.getAll.pathFilter())
    })
  }, [note.id, queryClient, trpc.notes])

  useBeforeUnload(hasPending)

  const blocker = useBlocker({
    shouldBlockFn: async () => {
      const current = stateRef.current
      if (!current.hasPending || current.status === 'missing') return false
      if (current.status === 'error' || current.status === 'conflict') {
        return true
      }
      const result = await flushWithTimeout(flush)
      return result !== 'saved'
    },
    withResolver: true,
  })

  const reloadFromServer = async (): Promise<'ok' | 'missing' | 'error'> => {
    if (isReloading) return 'error'
    setIsReloading(true)
    setReloadError(null)
    try {
      const updated = await queryClient.fetchQuery(
        trpc.notes.getById.queryOptions({ id: note.id })
      )
      if (!updated) {
        markMissing()
        return 'missing'
      }
      versionRef.current = updated.updatedAt
      reconcile(updated.text)
      setRemoteUpdate(null)
      return 'ok'
    } catch {
      setReloadError(
        'could not reload the latest version. check your connection and try again.'
      )
      return 'error'
    } finally {
      setIsReloading(false)
    }
  }

  const setBlockedOpen: Dispatch<SetStateAction<boolean>> = open => {
    const next =
      typeof open === 'function' ? open(blocker.status === 'blocked') : open
    if (!next && blocker.status === 'blocked') blocker.reset()
  }

  const retryNavigation = async () => {
    if (blocker.status !== 'blocked') return
    setIsResolvingNavigation(true)
    try {
      if (status === 'error') {
        const ok = await retry()
        if (ok) blocker.proceed()
        return
      }
      const result = await flushWithTimeout(flush)
      if (result === 'saved') blocker.proceed()
    } finally {
      setIsResolvingNavigation(false)
    }
  }

  const reloadNavigation = async () => {
    if (blocker.status !== 'blocked') return
    setIsResolvingNavigation(true)
    try {
      const result = await reloadFromServer()
      if (result !== 'error') blocker.proceed()
    } finally {
      setIsResolvingNavigation(false)
    }
  }

  const leaveNavigation = () => {
    if (blocker.status !== 'blocked') return
    discard()
    blocker.proceed()
  }

  const { items } = parseQuestNote(text)
  const isMissing = status === 'missing'
  const isError = status === 'error'
  const isConflict = status === 'conflict'
  const hasSaveProblem = isError || isConflict
  const isSaving = status === 'saving'
  const isEmpty = items.length === 0
  const blockerOpen = blocker.status === 'blocked'

  return (
    <>
      <main className='flex grow flex-col gap-2 p-2'>
        {authLoaded && !canEdit && !isMissing && (
          <p className='px-2 text-sm'>
            {isSignedIn
              ? 'read-only — only the note owner can edit quests.'
              : 'sign in as the note owner to edit quests.'}
          </p>
        )}
        {isSaving && (
          <p aria-live='polite' className='text-cb-light-blue px-2 text-xs'>
            saving...
          </p>
        )}
        {isError && (
          <div
            role='alert'
            className='border-cb-orange mx-2 space-y-2 rounded-lg border p-3 text-sm'
          >
            <p>could not save your quest changes.</p>
            {reloadError && (
              <p role='alert' className='text-cb-orange'>
                {reloadError}
              </p>
            )}
            <div className='flex flex-wrap gap-3'>
              <button
                type='button'
                className='text-cb-yellow hover:text-cb-yellow/75 underline'
                onClick={() => {
                  void retry()
                }}
              >
                retry save
              </button>
              <button
                type='button'
                className='text-cb-yellow hover:text-cb-yellow/75 underline disabled:pointer-events-none disabled:opacity-50'
                disabled={isReloading || isResolvingNavigation}
                onClick={() => {
                  void reloadFromServer()
                }}
              >
                reload from server
              </button>
            </div>
          </div>
        )}
        {isConflict && (
          <div
            role='alert'
            className='border-cb-orange mx-2 space-y-2 rounded-lg border p-3 text-sm'
          >
            <p>
              this quest changed in another tab or device. reload to get the
              latest version before saving.
            </p>
            {reloadError && (
              <p role='alert' className='text-cb-orange'>
                {reloadError}
              </p>
            )}
            <button
              type='button'
              className='text-cb-yellow hover:text-cb-yellow/75 underline disabled:pointer-events-none disabled:opacity-50'
              disabled={isReloading || isResolvingNavigation}
              onClick={() => {
                void reloadFromServer()
              }}
            >
              reload from server
            </button>
          </div>
        )}
        {remoteUpdate && !hasSaveProblem && !isMissing && (
          <div
            role='status'
            className='border-cb-orange mx-2 space-y-2 rounded-lg border p-3 text-sm'
          >
            <p>this quest was updated in another tab.</p>
            <button
              type='button'
              className='text-cb-yellow hover:text-cb-yellow/75 underline disabled:pointer-events-none disabled:opacity-50'
              disabled={isReloading || isResolvingNavigation}
              onClick={() => {
                void reloadFromServer()
              }}
            >
              reload latest
            </button>
          </div>
        )}
        {isMissing && (
          <div
            role='alert'
            className='border-cb-orange mx-2 space-y-2 rounded-lg border p-3 text-sm'
          >
            <p>this note no longer exists or cannot be edited.</p>
            <Link
              className='text-cb-yellow hover:text-cb-yellow/75 underline'
              to='/'
              search={{ q: undefined }}
            >
              back to notes
            </Link>
          </div>
        )}
        {!isMissing &&
          (isEmpty ? (
            <div className='flex grow flex-col items-center justify-center gap-4 p-4 text-center'>
              <p>no quests yet — add items in the note editor.</p>
              <Link
                className='text-cb-yellow hover:text-cb-yellow/75'
                to='/notes/$noteId'
                params={{ noteId: String(note.id) }}
              >
                open note editor
              </Link>
            </div>
          ) : (
            <QuestList
              items={items}
              readOnly={!canEdit}
              disabled={hasSaveProblem}
              onToggle={toggle}
            />
          ))}
      </main>

      <Modal
        isOpen={blockerOpen}
        setIsOpen={setBlockedOpen}
        title={
          isConflict
            ? 'quest changed elsewhere'
            : isError
              ? 'could not save quest changes'
              : isSaving
                ? 'still saving quest changes'
                : 'unsaved quest changes'
        }
      >
        <p className='text-sm'>
          {isConflict
            ? 'this quest changed in another tab or device. reload the latest version before leaving.'
            : isError
              ? 'your latest quest changes have not been saved.'
              : isSaving
                ? 'saving is taking longer than expected.'
                : 'your quest changes are still pending.'}
        </p>
        {reloadError && (
          <p role='alert' className='text-cb-orange text-sm'>
            {reloadError}
          </p>
        )}
        <div className='flex flex-col gap-3'>
          {!isConflict && (
            <button
              type='button'
              className='bg-cb-yellow text-cobalt rounded px-3 py-2 font-bold'
              disabled={isReloading || isResolvingNavigation}
              onClick={() => {
                void retryNavigation()
              }}
            >
              {isError ? 'retry save and leave' : 'keep waiting and leave'}
            </button>
          )}
          <button
            type='button'
            className='border-cb-yellow text-cb-yellow rounded border px-3 py-2 disabled:pointer-events-none disabled:opacity-50'
            disabled={isReloading || isResolvingNavigation}
            onClick={() => {
              void reloadNavigation()
            }}
          >
            {isConflict
              ? 'reload latest and leave'
              : 'reload from server and leave'}
          </button>
          <button
            type='button'
            className='text-cb-orange hover:text-cb-orange/75 rounded px-3 py-2'
            disabled={isReloading || isResolvingNavigation}
            onClick={leaveNavigation}
          >
            leave and discard changes
          </button>
          <button
            type='button'
            className='text-cb-white hover:text-cb-white/75 rounded px-3 py-2 disabled:pointer-events-none disabled:opacity-50'
            disabled={isReloading || isResolvingNavigation}
            onClick={() => {
              if (blocker.status === 'blocked') blocker.reset()
            }}
          >
            stay here
          </button>
        </div>
      </Modal>
    </>
  )
}

function RouteComponent() {
  const { noteId } = Route.useParams()
  const { title: loaderTitle } = Route.useLoaderData()
  const trpc = useTRPC()
  const { isLoaded, isSignedIn, user } = useUser()
  const {
    data: note,
    isPending,
    isError,
  } = useQuery(
    trpc.notes.getById.queryOptions({
      id: Number(noteId),
    })
  )

  const rawTitle = note?.title ?? loaderTitle ?? DEFAULT_TITLE
  const displayTitle = rawTitle.replace(/^= /, '')
  const canEdit =
    isLoaded &&
    Boolean(isSignedIn) &&
    Boolean(user?.id) &&
    user?.id === note?.author

  if (isPending) {
    return (
      <>
        <QuestHeader title={displayTitle} noteId={noteId} />
        <main className='flex grow flex-col gap-3 p-4'>
          <div className='bg-cobalt h-14 animate-pulse rounded-lg' />
          <div className='bg-cobalt h-14 animate-pulse rounded-lg' />
          <div className='bg-cobalt h-14 animate-pulse rounded-lg' />
        </main>
      </>
    )
  }

  if (isError) {
    return (
      <QuestStatus
        title={displayTitle}
        noteId={noteId}
        message='could not load this quest.'
      />
    )
  }

  if (!note) {
    return (
      <QuestStatus
        title={displayTitle}
        noteId={noteId}
        message='this note could not be found.'
      />
    )
  }

  if (!isQuestNote(note.text)) {
    return (
      <>
        <QuestHeader title={displayTitle} noteId={noteId} />
        <main className='flex grow flex-col items-center justify-center gap-4 p-4 text-center'>
          <p>
            this note isn&apos;t a quest. prepend <code>= </code> to its title
            to turn it into a quest list.
          </p>
          <Link
            className='text-cb-yellow hover:text-cb-yellow/75'
            to='/notes/$noteId'
            params={{ noteId: String(note.id) }}
          >
            open note editor
          </Link>
        </main>
      </>
    )
  }

  return (
    <>
      <QuestHeader title={displayTitle} noteId={noteId} />
      <QuestNoteEditor
        key={note.id}
        note={note}
        canEdit={canEdit}
        authLoaded={isLoaded}
        isSignedIn={Boolean(isSignedIn)}
      />
    </>
  )
}
