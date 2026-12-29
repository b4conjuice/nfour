import { transformTextToNote } from '@bacondotbuild/n4'

import type { NoteOptions } from '../types'

export function transformNoteText(text: string) {
  const { title, body, list, markdown } = transformTextToNote(text)
  return {
    text,
    title,
    body,
    list,
    markdown,
  }
}

export function transformNoteFields(noteOptions: NoteOptions) {
  const { text, tags } = noteOptions
  return {
    ...transformNoteText(text),
    tags,
  }
}
