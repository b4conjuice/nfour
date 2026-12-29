// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import QuestList from '@/components/quest-list'

afterEach(() => {
  cleanup()
})

describe('QuestList', () => {
  const items = [
    { lineIndex: 0, text: 'milk', checked: false },
    { lineIndex: 2, text: 'milk', checked: true },
    { lineIndex: 4, text: '   ', checked: false },
  ]

  it('labels checkboxes by quest position and keeps duplicate text distinct', () => {
    render(<QuestList items={items} onToggle={() => {}} />)
    const first = screen.getByRole('checkbox', { name: 'quest 1: milk' })
    const second = screen.getByRole('checkbox', { name: 'quest 2: milk' })
    const third = screen.getByRole('checkbox', { name: 'quest 3' })
    expect((first as HTMLInputElement).checked).toBe(false)
    expect((second as HTMLInputElement).checked).toBe(true)
    expect((third as HTMLInputElement).checked).toBe(false)
  })

  it('reports the raw body line index on toggle', () => {
    const onToggle = vi.fn()
    render(<QuestList items={items} onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('checkbox', { name: 'quest 2: milk' }))
    expect(onToggle).toHaveBeenCalledWith(2)
  })

  it('disables checkboxes and ignores toggles when read-only or disabled', () => {
    const onToggle = vi.fn()
    const { rerender } = render(
      <QuestList items={items} onToggle={onToggle} readOnly />
    )
    for (const box of screen.getAllByRole('checkbox')) {
      expect((box as HTMLInputElement).disabled).toBe(true)
    }
    fireEvent.click(screen.getByRole('checkbox', { name: 'quest 1: milk' }))
    expect(onToggle).not.toHaveBeenCalled()

    rerender(<QuestList items={items} onToggle={onToggle} disabled />)
    for (const box of screen.getAllByRole('checkbox')) {
      expect((box as HTMLInputElement).disabled).toBe(true)
    }
  })
})
