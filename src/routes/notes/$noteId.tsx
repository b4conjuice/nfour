import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useHotkey } from '@tanstack/react-hotkeys'
import { Show, useClerk, useUser } from '@clerk/tanstack-react-start'
import {
  ArrowDownOnSquareIcon,
  ArrowTopRightOnSquareIcon,
  Bars2Icon,
  CheckIcon,
  ClipboardDocumentCheckIcon,
  DocumentDuplicateIcon,
  DocumentTextIcon,
  ListBulletIcon,
  PencilSquareIcon,
  ShareIcon,
  TrashIcon,
  WrenchScrewdriverIcon,
} from '@heroicons/react/20/solid'
import { useCopyToClipboard } from '@uidotdev/usehooks'
import classNames from 'classnames'

import TopNav from '@/components/top-nav'
import Modal from '@/components/modal'
import List from '@/components/list'
import { EditTags } from '@/components/tags'
import { useTRPC } from '@/integrations/trpc/react'
import NavigateCommandPalette from '@/components/navigate-command-palette'
import { editNoteUrl, markdownNoteUrl } from '@/lib/constants'
import useTextarea from '@/lib/useTextarea'
import useBeforeUnload from '@/lib/useBeforeUnload'
import { isQuestNote } from '@/lib/quests'
import { createNoteSyncSourceId, publishNoteUpdate } from '@/lib/noteSync'
import { isConflictError } from '@/lib/useQuestSave'
import Textarea from '@/components/textarea'
import { DEFAULT_TITLE } from '@/routes/__root'
import { getNoteTitle } from '@/server/notes'

const TABS = ['default', 'list', 'share', 'tools'] as const
type Tab = (typeof TABS)[number]

const isTab = (value: unknown): value is Tab => TABS.includes(value as Tab)

export const Route = createFileRoute('/notes/$noteId')({
  component: RouteComponent,
  validateSearch: (search: Record<string, string>): { tab?: Tab } => {
    return {
      tab: isTab(search.tab) ? search.tab : undefined,
    }
  },
  loader: async ({ params }) => {
    const title = await getNoteTitle({ data: Number(params.noteId) })
    return { title }
  },
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.title ?? DEFAULT_TITLE }],
  }),
})

function NoteSkeleton() {
  return (
    <textarea className='border-cobalt bg-cobalt caret-cb-yellow focus:border-cb-light-blue text-cb-white h-full w-full grow focus:ring-0' />
  )
}

function NoteStatus({ title, message }: { title: string; message: string }) {
  return (
    <>
      <TopNav title={title} />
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

function RouteComponent() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const tabNavigate = Route.useNavigate()
  const { tab: tabParam } = Route.useSearch()
  const tab = tabParam ?? 'default'
  const setTab = (newTab: Tab) => {
    tabNavigate({
      search: { tab: newTab === 'default' ? undefined : newTab },
    })
  }
  const isDefaultView = tab === 'default'
  const isListView = tab === 'list'
  const isShareView = tab === 'share'
  const isToolsView = tab === 'tools'
  const [, copyToClipboard] = useCopyToClipboard()
  const [copied, setCopied] = useState<'text' | 'url' | null>(null)
  useEffect(() => {
    if (!copied) return
    const timeout = setTimeout(() => setCopied(null), 1500)
    return () => clearTimeout(timeout)
  }, [copied])
  const [shareUrl, setShareUrl] = useState('')
  useEffect(() => {
    setShareUrl(`${window.location.origin}${window.location.pathname}`)
  }, [])
  const { noteId } = Route.useParams()
  const trpc = useTRPC()
  const clerk = useClerk()
  const { isLoaded, isSignedIn, user } = useUser()
  const {
    data: note,
    isPending: isNotePending,
    isError: isNoteError,
  } = useQuery(
    trpc.notes.getById.queryOptions({
      id: Number(noteId),
    })
  )
  const canEdit =
    isLoaded && isSignedIn && Boolean(user.id) && user.id === note?.author
  const [saveError, setSaveError] = useState<string | null>(null)
  const syncSourceIdRef = useRef(createNoteSyncSourceId())
  const { mutateAsync: saveNoteText, isPending: isSavingNote } = useMutation(
    trpc.notes.saveNoteText.mutationOptions({
      onSuccess: async updatedNote => {
        setSaveError(null)
        queryClient.setQueryData(
          trpc.notes.getById.queryKey({ id: Number(noteId) }),
          updatedNote
        )
        if (updatedNote.updatedAt) {
          publishNoteUpdate({
            sourceId: syncSourceIdRef.current,
            noteId: updatedNote.id,
            text: updatedNote.text,
            updatedAt: updatedNote.updatedAt,
          })
        }
        await queryClient.invalidateQueries(trpc.notes.getAll.pathFilter())
      },
      onError: error => {
        setSaveError(
          isConflictError(error)
            ? 'this note changed in another tab or device. reload to get the latest version before saving.'
            : 'could not save this note. please try again.'
        )
      },
    })
  )
  const { mutateAsync: saveNoteTags } = useMutation(
    trpc.notes.saveNoteTags.mutationOptions({
      onSuccess: async updatedNote => {
        setSaveError(null)
        queryClient.setQueryData(
          trpc.notes.getById.queryKey({ id: Number(noteId) }),
          updatedNote
        )
        await Promise.all([
          queryClient.invalidateQueries(trpc.notes.getAll.pathFilter()),
          queryClient.invalidateQueries(trpc.notes.getTags.pathFilter()),
        ])
      },
      onError: () => {
        setSaveError('could not save tags. please try again.')
      },
    })
  )
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const { mutateAsync: deleteNote, isPending: isDeletingNote } = useMutation(
    trpc.notes.deleteNote.mutationOptions({
      onSuccess: async () => {
        queryClient.removeQueries(
          trpc.notes.getById.queryFilter({ id: Number(noteId) })
        )
        await Promise.all([
          queryClient.invalidateQueries(trpc.notes.getAll.pathFilter()),
          queryClient.invalidateQueries(trpc.notes.getTags.pathFilter()),
        ])
      },
      onError: () => {
        setDeleteError('could not delete this note. please try again.')
      },
    })
  )
  const openDeleteConfirm = () => {
    setDeleteError(null)
    setShowDeleteConfirm(true)
  }
  const deleteCurrentNote = async () => {
    if (!note || isDeletingNote) return
    try {
      await deleteNote({ id: note.id })
      setShowDeleteConfirm(false)
      navigate({ to: '/', search: { q: undefined } })
    } catch {
      // error is surfaced via the mutation's onError handler
    }
  }
  const { data: tagOptions } = useQuery({
    ...trpc.notes.getTags.queryOptions(),
    enabled: isToolsView,
    staleTime: 60_000,
  })
  const allTags = tagOptions ?? []
  const hasMarkdown = !!note?.markdown

  const textarea = useTextarea({ initialText: note?.text ?? '' })
  const { text } = textarea
  const copyNoteContent = async () => {
    await copyToClipboard(text)
    setCopied('text')
  }
  const [hasTextareaScroll, setHasTextareaScroll] = useState(false)
  useEffect(() => {
    const el = textarea.textAreaRef.current
    if (!el || canEdit) {
      setHasTextareaScroll(false)
      return
    }
    const update = () => setHasTextareaScroll(el.scrollHeight > el.clientHeight)
    update()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [textarea.textAreaRef, canEdit, text, isDefaultView, isNotePending])
  const hasChanges = text !== (note?.text ?? '')
  useBeforeUnload(hasChanges)
  const canSave = canEdit && Boolean(note) && hasChanges && text !== ''
  const save = async () => {
    if (!note || !canSave || isSavingNote) return
    try {
      await saveNoteText({
        id: note.id,
        text,
        expectedUpdatedAt: note.updatedAt,
      })
    } catch {
      // error is surfaced via the mutation's onError handler
    }
  }
  useHotkey('Mod+S', save, {
    preventDefault: true,
    enabled: canSave && !isSavingNote,
  })
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false)
  const [title, ...bodyParts] = text.split('\n\n')
  const body = bodyParts.join('\n\n')
  const bodyItems =
    body === '' ? [] : body.split('\n').filter(item => item !== '')
  return (
    <>
      <Show when='signed-out'>
        <TopNav />
      </Show>
      {isNotePending ? (
        <NoteSkeleton />
      ) : isNoteError ? (
        <NoteStatus
          title='something went wrong'
          message='could not load this note. please try again.'
        />
      ) : !note ? (
        <NoteStatus
          title='note not found'
          message='this note no longer exists. it may have been deleted.'
        />
      ) : isShareView ? (
        <main className='flex grow flex-col gap-2 p-2'>
          <button
            type='button'
            title='copy note'
            className='bg-cb-blue hover:bg-cb-off-blue relative w-full overflow-x-auto rounded-lg p-4 text-left'
            onClick={copyNoteContent}
          >
            <pre className='font-mono text-sm whitespace-pre'>
              <code>{text}</code>
            </pre>
            <span className='text-cb-yellow absolute top-2 right-2 flex items-center gap-1 text-xs'>
              {copied === 'text' ? (
                <>
                  <CheckIcon className='h-4 w-4' /> copied
                </>
              ) : (
                <>
                  <DocumentDuplicateIcon className='h-4 w-4' /> copy
                </>
              )}
            </span>
          </button>
          <h2 className='px-2'>url</h2>
          <button
            type='button'
            title='copy url'
            className='bg-cb-blue hover:bg-cb-off-blue text-cb-yellow flex w-full items-center justify-between rounded-lg px-2 py-3 text-left'
            onClick={async () => {
              await copyToClipboard(shareUrl)
              setCopied('url')
            }}
          >
            <span className='overflow-x-auto'>{shareUrl}</span>
            <span className='flex items-center gap-1 text-xs'>
              {copied === 'url' ? (
                <>
                  <CheckIcon className='h-4 w-4' /> copied
                </>
              ) : (
                <>
                  <DocumentDuplicateIcon className='h-4 w-4' /> copy
                </>
              )}
            </span>
          </button>
        </main>
      ) : isListView ? (
        <>
          {isSignedIn && <TopNav title={title} />}
          <main className='flex grow flex-col gap-2'>
            {!canEdit && isLoaded && (
              <p className='px-4 text-sm'>
                {isSignedIn
                  ? 'read-only — only the note owner can edit this note.'
                  : 'sign in as the note owner to edit this note.'}
              </p>
            )}
            {canEdit ? (
              <List
                items={bodyItems}
                setItems={newItems => {
                  const newBody = newItems.join('\n')
                  textarea.setText(
                    newBody === '' ? title : `${title}\n\n${newBody}`
                  )
                }}
              />
            ) : (
              <ul className='grow space-y-3 px-2'>
                {bodyItems.map((item, index) => (
                  <li
                    key={index}
                    className='border-cobalt bg-cobalt rounded-lg border p-3'
                  >
                    {index + 1}. {item}
                  </li>
                ))}
              </ul>
            )}
          </main>
        </>
      ) : isToolsView ? (
        <>
          <TopNav title={title} />
          <main className='flex grow flex-col gap-2 p-2'>
            {canEdit ? (
              <EditTags
                note={note}
                allTags={allTags}
                onSave={async tags => {
                  try {
                    await saveNoteTags({
                      id: note.id,
                      tags,
                    })
                  } catch {
                    // error is surfaced via the mutation's onError handler
                  }
                }}
              />
            ) : (
              <div className='space-y-2'>
                <p>{note.title}</p>
                <p>{note.tags.join(' ')}</p>
                {isLoaded && (
                  <p className='text-sm'>
                    {isSignedIn
                      ? 'read-only — only the note owner can edit this note.'
                      : 'sign in as the note owner to edit this note.'}
                  </p>
                )}
              </div>
            )}
            {canEdit && (
              <button
                type='button'
                title='delete note'
                className='flex w-full justify-center py-2'
                onClick={openDeleteConfirm}
              >
                <TrashIcon className='h-6 w-6 text-red-600' />
              </button>
            )}
          </main>
        </>
      ) : (
        <main className='relative flex grow flex-col'>
          {!canEdit && isLoaded && (
            <p className='px-4 pb-2 text-sm'>
              {isSignedIn
                ? 'read-only — only the note owner can edit this note.'
                : 'sign in as the note owner to edit this note.'}
            </p>
          )}
          {!canEdit && (
            <button
              type='button'
              title='copy note content'
              className={classNames(
                'text-cb-yellow hover:text-cb-yellow/75 bg-cobalt absolute top-2 z-10 flex items-center gap-1 rounded px-2 py-1 text-xs',
                hasTextareaScroll ? 'right-4' : 'right-2'
              )}
              onClick={copyNoteContent}
            >
              {copied === 'text' ? (
                <>
                  <CheckIcon className='h-4 w-4' /> copied
                </>
              ) : (
                <>
                  <DocumentDuplicateIcon className='h-4 w-4' /> copy
                </>
              )}
            </button>
          )}
          <Textarea
            {...textarea}
            hasChanges={hasChanges}
            textareaProps={{
              readOnly: !canEdit,
              onClick: canEdit
                ? undefined
                : () => {
                    void copyNoteContent()
                  },
            }}
          />
        </main>
      )}
      {/* <div className='flex grow flex-col p-4'>
        <pre className='whitespace-pre-wrap'>{note?.text}</pre>
      </div> */}
      {saveError && (
        <p role='alert' className='text-cb-orange px-4 pb-2 text-sm'>
          {saveError}
        </p>
      )}
      <Show when='signed-in'>
        <footer className='bg-cb-dusty-blue sticky bottom-0 flex items-center justify-between px-2 pt-2 pb-6'>
          <div className='flex space-x-6'>
            {hasChanges ? (
              <button
                className='text-cb-yellow hover:text-cb-yellow/75'
                type='button'
                onClick={() => setShowDiscardConfirm(true)}
              >
                <Bars2Icon className='h-6 w-6' />
              </button>
            ) : (
              <Link
                className='text-cb-yellow hover:text-cb-yellow/75 disabled:pointer-events-none disabled:opacity-25'
                to='/'
                search={{ q: undefined }}
              >
                <Bars2Icon className='h-6 w-6' />
              </Link>
            )}
          </div>
          <div className='flex space-x-6'>
            <a
              href={markdownNoteUrl(noteId)}
              className={classNames(
                'text-cb-yellow hover:text-cb-yellow/75',
                !hasMarkdown ? 'pointer-events-none opacity-25' : ''
              )}
              target='_blank'
            >
              <DocumentTextIcon className='h-6 w-6' />
            </a>
            <a
              href={editNoteUrl(noteId)}
              className='text-cb-yellow hover:text-cb-yellow/75'
              target='_blank'
            >
              <ArrowTopRightOnSquareIcon className='h-6 w-6' />
            </a>
            <button
              className='text-cb-yellow hover:text-cb-yellow/75 disabled:text-cb-light-blue disabled:pointer-events-none'
              type='button'
              onClick={() => {
                setTab('share')
              }}
              disabled={isShareView}
            >
              <ShareIcon className='h-6 w-6' />
            </button>
            <button
              className='text-cb-yellow hover:text-cb-yellow/75 disabled:text-cb-light-blue disabled:pointer-events-none'
              type='button'
              onClick={() => {
                setTab('list')
              }}
              disabled={isListView}
            >
              <ListBulletIcon className='h-6 w-6' />
            </button>
            <button
              className='text-cb-yellow hover:text-cb-yellow/75 disabled:text-cb-light-blue disabled:pointer-events-none'
              type='button'
              onClick={() => {
                setTab('tools')
              }}
              disabled={isToolsView}
            >
              <WrenchScrewdriverIcon className='h-6 w-6' />
            </button>
            <button
              className='text-cb-yellow hover:text-cb-yellow/75 disabled:text-cb-light-blue disabled:pointer-events-none'
              type='button'
              onClick={() => {
                setTab('default')
              }}
              disabled={isDefaultView}
            >
              <PencilSquareIcon className='h-6 w-6' />
            </button>
            {note && isQuestNote(text) && (
              <>
                {hasChanges ? (
                  <button
                    className='text-cb-yellow disabled:text-cb-light-blue disabled:pointer-events-none'
                    type='button'
                    title='save or discard changes first'
                    aria-label='open quests (save or discard changes first)'
                    disabled
                  >
                    <ClipboardDocumentCheckIcon className='h-6 w-6' />
                  </button>
                ) : (
                  <Link
                    className='text-cb-yellow hover:text-cb-yellow/75'
                    aria-label='open quests'
                    to='/quests/$noteId'
                    params={{ noteId: String(note.id) }}
                  >
                    <ClipboardDocumentCheckIcon className='h-6 w-6' />
                  </Link>
                )}
              </>
            )}
            {canEdit && (
              <button
                className={classNames(
                  'hover:text-cb-yellow/75 disabled:pointer-events-none disabled:opacity-25',
                  canSave ? 'text-cb-orange' : 'text-cb-yellow'
                )}
                type='button'
                title='save note'
                aria-label='save note'
                onClick={save}
                disabled={!canSave || isSavingNote}
              >
                <ArrowDownOnSquareIcon className='h-6 w-6' />
              </button>
            )}
          </div>
        </footer>
      </Show>
      <Modal
        title='unsaved changes'
        isOpen={showDiscardConfirm}
        setIsOpen={setShowDiscardConfirm}
      >
        <p>
          there are unsaved changes, are you sure you would like to discard them
          and go back to notes?
        </p>
        <div className='flex gap-4'>
          <button
            className='text-cb-yellow hover:text-cb-yellow/75'
            type='button'
            onClick={() => setShowDiscardConfirm(false)}
          >
            cancel
          </button>
          <button
            className='text-cb-orange hover:text-cb-orange/75'
            type='button'
            onClick={() => {
              setShowDiscardConfirm(false)
              navigate({ to: '/', search: { q: undefined } })
            }}
          >
            discard & go back
          </button>
        </div>
      </Modal>
      <Modal
        title='delete note?'
        isOpen={showDeleteConfirm}
        setIsOpen={setShowDeleteConfirm}
      >
        <p>are you sure you want to delete this note? this cannot be undone.</p>
        {deleteError && <p className='text-cb-orange'>{deleteError}</p>}
        <div className='flex gap-4'>
          <button
            className='text-cb-yellow hover:text-cb-yellow/75'
            type='button'
            onClick={() => setShowDeleteConfirm(false)}
          >
            cancel
          </button>
          <button
            className='text-cb-orange hover:text-cb-orange/75 disabled:pointer-events-none disabled:opacity-25'
            type='button'
            onClick={deleteCurrentNote}
            disabled={isDeletingNote}
          >
            delete
          </button>
        </div>
      </Modal>
      <NavigateCommandPalette
        commands={[
          ...(hasMarkdown
            ? [
                {
                  id: 'go-to-markdown',
                  title: 'go to markdown',
                  action: () => {
                    window.open(markdownNoteUrl(noteId), '_blank')
                  },
                },
              ]
            : []),
          ...TABS.filter(tabOption => tabOption !== tab).map(tabOption => ({
            id: `switch-tab-note-${tabOption}`,
            title: `switch to ${tabOption === 'default' ? 'edit' : tabOption} tab`,
            action: () => {
              setTab(tabOption)
            },
          })),
          ...(note && isQuestNote(text) && !hasChanges
            ? [
                {
                  id: 'open-quests',
                  title: 'open quests',
                  action: () => {
                    navigate({
                      to: '/quests/$noteId',
                      params: { noteId: String(note.id) },
                    })
                  },
                },
              ]
            : []),
          ...(canEdit
            ? [
                {
                  id: 'delete-note',
                  title: 'delete note',
                  action: () => {
                    openDeleteConfirm()
                  },
                },
              ]
            : isLoaded && !isSignedIn
              ? [
                  {
                    id: 'login',
                    title: 'login',
                    action: () => {
                      clerk.openSignIn()
                    },
                  },
                ]
              : []),
        ]}
      />
    </>
  )
}
