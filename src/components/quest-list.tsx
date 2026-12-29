import classNames from 'classnames'

export type QuestListItem = {
  lineIndex: number
  text: string
  checked: boolean
}

export default function QuestList({
  items,
  onToggle,
  readOnly = false,
  disabled = false,
}: {
  items: QuestListItem[]
  onToggle: (lineIndex: number) => void
  readOnly?: boolean
  disabled?: boolean
}) {
  const isDisabled = readOnly || disabled
  return (
    <ul className='grow space-y-3 px-2'>
      {items.map((item, index) => {
        const position = index + 1
        const trimmedText = item.text.trim()
        const label =
          trimmedText === ''
            ? `quest ${position}`
            : `quest ${position}: ${item.text}`
        return (
          <li key={item.lineIndex}>
            <label
              className={classNames(
                'border-cobalt bg-cobalt flex min-h-11 items-center gap-3 rounded-lg border p-3',
                isDisabled ? 'cursor-default' : 'cursor-pointer'
              )}
            >
              <input
                type='checkbox'
                className='text-cb-yellow focus-visible:outline-cb-yellow h-5 w-5 shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2'
                checked={item.checked}
                disabled={isDisabled}
                aria-label={label}
                onChange={() => {
                  if (isDisabled) return
                  onToggle(item.lineIndex)
                }}
              />
              <span
                className={classNames(
                  'min-w-0 grow break-words',
                  item.checked && 'text-cb-light-blue line-through'
                )}
              >
                {position}. {item.text}
              </span>
            </label>
          </li>
        )
      })}
    </ul>
  )
}
