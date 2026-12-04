import { useState } from 'react'
import classNames from 'classnames'
import {
  ArrowDownIcon,
  ArrowsUpDownIcon,
  ArrowUpIcon,
  CheckCircleIcon,
} from '@heroicons/react/20/solid'

import DragDropList from '@/components/drag-drop-list'

const LIST_TYPES = ['reorder', 'select'] as const
type ListType = (typeof LIST_TYPES)[number]

const rowIsSelected = (selectedIndices: number[], index: number): boolean =>
  selectedIndices.includes(index)

const toggleSelection = (
  selectedIndices: number[],
  index: number
): number[] => {
  const newSelectedIndices = [...selectedIndices]
  const selectedIndex = newSelectedIndices.indexOf(index)
  if (selectedIndex === -1) {
    newSelectedIndices.push(index)
  } else {
    newSelectedIndices.splice(selectedIndex, 1)
  }
  return newSelectedIndices
}

const partitionBySelection = (
  items: string[],
  selectedIndices: number[]
): [selected: string[], notSelected: string[]] => {
  const selected: string[] = []
  const notSelected: string[] = []
  items.forEach((item, index) => {
    if (selectedIndices.includes(index)) {
      selected.push(item)
    } else {
      notSelected.push(item)
    }
  })
  return [selected, notSelected]
}

const moveSelection = (
  items: string[],
  selectedIndices: number[],
  direction: 'start' | 'end'
): { items: string[]; selectedIndices: number[] } => {
  const [selected, notSelected] = partitionBySelection(items, selectedIndices)
  return {
    items:
      direction === 'start'
        ? [...selected, ...notSelected]
        : [...notSelected, ...selected],
    selectedIndices: [],
  }
}

function ReorderList({
  items,
  setItems,
}: {
  items: string[]
  setItems: (items: string[]) => void
}) {
  return (
    <DragDropList
      items={items.map((item, index) => ({ id: `${item}-${index}`, item }))}
      renderItem={({ item }, index) => (
        <div className='border-cobalt bg-cobalt rounded-lg border p-3'>
          {index + 1}. {item}
        </div>
      )}
      setItems={newItems => {
        setItems(newItems.map(({ item }) => item))
      }}
      listContainerClassName='grow space-y-3 px-2'
    />
  )
}

function SelectList({
  items,
  selectedIndices,
  setSelectedIndices,
}: {
  items: string[]
  selectedIndices: number[]
  setSelectedIndices: (indices: number[]) => void
}) {
  return (
    <ul className='grow space-y-3 px-2'>
      {items.map((item, index) => {
        const isSelected = rowIsSelected(selectedIndices, index)
        return (
          <li key={index}>
            <label
              className={classNames(
                'border-cobalt bg-cobalt flex items-center rounded-lg border p-3',
                isSelected ? 'border-cb-light-blue' : 'border-cobalt'
              )}
            >
              <span className='grow'>
                {index + 1}. {item}
              </span>
              <input
                type='checkbox'
                onChange={() => {
                  setSelectedIndices(toggleSelection(selectedIndices, index))
                }}
                checked={isSelected}
              />
            </label>
          </li>
        )
      })}
    </ul>
  )
}

export default function List({
  items,
  setItems,
}: {
  items: string[]
  setItems: (items: string[]) => void
}) {
  const [listType, setListType] = useState<ListType>('reorder')
  const [selectedIndices, setSelectedIndices] = useState<number[]>([])

  const moveSelected = (direction: 'start' | 'end') => {
    const next = moveSelection(items, selectedIndices, direction)
    setItems(next.items)
    setSelectedIndices(next.selectedIndices)
  }

  return (
    <>
      {listType === 'select' ? (
        <SelectList
          items={items}
          selectedIndices={selectedIndices}
          setSelectedIndices={setSelectedIndices}
        />
      ) : (
        <ReorderList items={items} setItems={setItems} />
      )}
      {listType === 'select' && (
        <footer className='bg-cb-dusty-blue sticky bottom-0 flex items-center justify-center p-2'>
          <div className='flex space-x-4'>
            <button
              className='text-cb-yellow hover:text-cb-yellow/75 disabled:pointer-events-none'
              type='button'
              onClick={() => {
                moveSelected('start')
              }}
            >
              <ArrowUpIcon className='h-6 w-6' />
            </button>
            <button
              className='text-cb-yellow hover:text-cb-yellow/75 disabled:pointer-events-none'
              type='button'
              onClick={() => {
                moveSelected('end')
              }}
            >
              <ArrowDownIcon className='h-6 w-6' />
            </button>
          </div>
        </footer>
      )}
      <footer className='bg-cb-dusty-blue sticky bottom-0 flex items-center justify-center p-2'>
        <div className='flex space-x-4'>
          <button
            className='text-cb-yellow hover:text-cb-yellow/75 disabled:text-cb-light-blue disabled:pointer-events-none'
            type='button'
            onClick={() => {
              setListType('reorder')
            }}
            disabled={listType === 'reorder'}
          >
            <ArrowsUpDownIcon className='h-6 w-6' />
          </button>
          <button
            className='text-cb-yellow hover:text-cb-yellow/75 disabled:text-cb-light-blue disabled:pointer-events-none'
            type='button'
            onClick={() => {
              setListType('select')
            }}
            disabled={listType === 'select'}
          >
            <CheckCircleIcon className='h-6 w-6' />
          </button>
        </div>
      </footer>
    </>
  )
}
