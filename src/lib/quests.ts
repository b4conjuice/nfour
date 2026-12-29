const LIST_PREFIX = '= '

export type QuestLine = {
  text: string
  checked: boolean
}

export type QuestItem = QuestLine & {
  lineIndex: number
}

export type ParsedQuestNote = {
  title: string
  hasBody: boolean
  bodyLines: string[]
  items: QuestItem[]
}

export function isListTitle(title: string): boolean {
  return title.startsWith(LIST_PREFIX)
}

export function isQuestNote(text: string): boolean {
  const [title = ''] = text.split('\n\n')
  return isListTitle(title)
}

const CHECKED_MARKERS = new Set(['x', 'X', '[x]', '[X]'])

export function parseQuestLine(line: string): QuestLine {
  const tabIndex = line.lastIndexOf('\t')
  if (tabIndex === -1) {
    return { text: line, checked: false }
  }
  const marker = line.slice(tabIndex + 1)
  if (!CHECKED_MARKERS.has(marker)) {
    return { text: line, checked: false }
  }
  return {
    text: line.slice(0, tabIndex),
    checked: true,
  }
}

export function formatQuestLine({ text, checked }: QuestLine): string {
  return checked ? `${text}\tx` : text
}

export function parseQuestNote(text: string): ParsedQuestNote {
  const parts = text.split('\n\n')
  const title = parts[0] ?? ''
  const hasBody = parts.length > 1
  const body = parts.slice(1).join('\n\n')
  const bodyLines = hasBody ? body.split('\n') : []
  const items = bodyLines.flatMap((line, lineIndex) =>
    line.trim() === '' ? [] : [{ ...parseQuestLine(line), lineIndex }]
  )
  return { title, hasBody, bodyLines, items }
}

export function setQuestItemChecked(
  text: string,
  lineIndex: number,
  checked: boolean
): string {
  const { title, hasBody, bodyLines } = parseQuestNote(text)
  if (
    !isListTitle(title) ||
    !hasBody ||
    lineIndex < 0 ||
    lineIndex >= bodyLines.length
  ) {
    return text
  }
  const line = bodyLines[lineIndex]
  if (line.trim() === '') {
    return text
  }
  const parsed = parseQuestLine(line)
  const nextLine = formatQuestLine({
    text: parsed.text,
    checked,
  })
  if (nextLine === line) {
    return text
  }
  const nextBodyLines = [...bodyLines]
  nextBodyLines[lineIndex] = nextLine
  return `${title}\n\n${nextBodyLines.join('\n')}`
}
