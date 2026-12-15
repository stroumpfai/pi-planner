import { vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { DateInput } from '../DateInput'

const onChange = vi.fn()

const defaultProps = { id: 'test-date', value: '', onChange }

/** DateInput is controlled by ISO but edited as dd.mm.yyyy; this mirrors a real parent. */
function ControlledHost({ initial }: { initial: string }) {
  const [iso, setIso] = useState(initial)
  return (
    <>
      <DateInput id="host-date" value={iso} onChange={(v) => { setIso(v); onChange(v) }} />
      <output>{iso || 'empty'}</output>
    </>
  )
}

const field = () => screen.getByRole('textbox')

beforeEach(() => {
  vi.clearAllMocks()
})

describe('DateInput', () => {
  it('renders an ISO value as dd.mm.yyyy', () => {
    render(<DateInput {...defaultProps} value="2026-03-05" />)
    expect(field()).toHaveValue('05.03.2026')
  })

  it('renders empty for an empty value and shows the format as a placeholder', () => {
    render(<DateInput {...defaultProps} />)
    expect(field()).toHaveValue('')
    expect(field()).toHaveAttribute('placeholder', 'dd.mm.yyyy')
  })

  it('does not emit while the user is still typing', async () => {
    render(<DateInput {...defaultProps} />)
    await userEvent.type(field(), '05.03.2026')
    expect(field()).toHaveValue('05.03.2026')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('emits an ISO date on blur-sm', async () => {
    render(<DateInput {...defaultProps} />)
    await userEvent.type(field(), '05.03.2026')
    await userEvent.tab()
    expect(onChange).toHaveBeenCalledWith('2026-03-05')
  })

  it('normalises the display to dd.mm.yyyy after a valid blur-sm', async () => {
    render(<ControlledHost initial="" />)
    await userEvent.type(field(), ' 05.03.2026 ')
    await userEvent.tab()
    expect(onChange).toHaveBeenCalledWith('2026-03-05')
    expect(field()).toHaveValue('05.03.2026')
  })

  it('emits an empty string when the field is cleared and blurred', async () => {
    render(<DateInput {...defaultProps} value="2026-03-05" />)
    await userEvent.clear(field())
    await userEvent.tab()
    expect(onChange).toHaveBeenCalledWith('')
  })

  it('accepts the short dd.mm.yy form and normalises it', async () => {
    render(<ControlledHost initial="" />)
    await userEvent.type(field(), '5.3.26')
    await userEvent.tab()
    expect(onChange).toHaveBeenCalledWith('2026-03-05')
    expect(field()).toHaveValue('05.03.2026')
  })

  it('keeps unreadable text, shows why, and emits nothing', async () => {
    render(<DateInput {...defaultProps} value="2026-03-05" />)
    await userEvent.clear(field())
    await userEvent.type(field(), 'not a date')
    await userEvent.tab()
    expect(onChange).not.toHaveBeenCalled()
    expect(field()).toHaveValue('not a date')
    expect(field()).toHaveAttribute('aria-invalid', 'true')
    expect(field()).toHaveAccessibleDescription('Use dd.mm.yy or dd.mm.yyyy, e.g. 5.3.26')
    expect((field() as HTMLInputElement).validity.valid).toBe(false)
  })

  it('names an impossible date as such', async () => {
    render(<DateInput {...defaultProps} />)
    await userEvent.type(field(), '31.02.2026')
    await userEvent.tab()
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText('31.02.2026 is not a real date')).toBeInTheDocument()
  })

  it('clears the error once the text is fixed', async () => {
    render(<ControlledHost initial="" />)
    await userEvent.type(field(), '31.02.2026')
    await userEvent.tab()
    await userEvent.clear(field())
    await userEvent.type(field(), '28.02.2026')
    await userEvent.tab()
    expect(screen.queryByText(/not a real date/)).not.toBeInTheDocument()
    expect(field()).not.toHaveAttribute('aria-invalid')
    expect((field() as HTMLInputElement).validity.valid).toBe(true)
    expect(screen.getByText('2026-02-28')).toBeInTheDocument()
  })

  it('blocks a native form submit while the text is invalid', async () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <DateInput {...defaultProps} />
        <button type="submit">Save</button>
      </form>,
    )
    await userEvent.type(field(), '31.02.2026')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('does not emit when a blur-sm leaves the value unchanged', async () => {
    render(<DateInput {...defaultProps} value="2026-03-05" />)
    await userEvent.click(field())
    await userEvent.tab()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('re-syncs the display when the parent changes the value', () => {
    const { rerender } = render(<DateInput {...defaultProps} value="2026-03-05" />)
    expect(field()).toHaveValue('05.03.2026')
    rerender(<DateInput {...defaultProps} value="2026-12-31" />)
    expect(field()).toHaveValue('31.12.2026')
  })

  it('round-trips through a controlled parent', async () => {
    render(<ControlledHost initial="2026-01-15" />)
    expect(field()).toHaveValue('15.01.2026')

    await userEvent.clear(field())
    await userEvent.type(field(), '28.02.2026')
    await userEvent.tab()

    expect(screen.getByText('2026-02-28')).toBeInTheDocument()
    expect(field()).toHaveValue('28.02.2026')
  })

  it('applies the id and className it is given, with margins moved to the wrapper', () => {
    render(<DateInput {...defaultProps} className="mt-1 w-full custom-class" />)
    expect(field()).toHaveAttribute('id', 'test-date')
    expect(field()).toHaveClass('custom-class', 'w-full')
    expect(field()).not.toHaveClass('mt-1')
    expect(field().closest('.mt-1')).not.toBeNull()
  })

  describe('calendar', () => {
    const openCalendar = () => userEvent.click(screen.getByRole('button', { name: 'Open calendar' }))

    it('opens on the selected date\'s month and emits the day picked', async () => {
      render(<ControlledHost initial="2026-03-05" />)
      await openCalendar()
      expect(screen.getByText('March 2026')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: /March 18th, 2026/ }))
      expect(onChange).toHaveBeenCalledWith('2026-03-18')
      expect(field()).toHaveValue('18.03.2026')
      expect(screen.queryByText('March 2026')).not.toBeInTheDocument()
    })

    it('starts the week on Monday', async () => {
      render(<DateInput {...defaultProps} value="2026-03-05" />)
      await openCalendar()
      const headers = screen.getAllByRole('columnheader', { hidden: true }).map((h) => h.textContent)
      expect(headers[0]).toMatch(/^Mo/)
    })

    it('opens on the highlighted range\'s first month when empty and today is outside it', async () => {
      render(
        <DateInput {...defaultProps} highlight={{ from: '2031-10-05', to: '2031-12-20', label: 'PI 31.4' }} />,
      )
      await openCalendar()
      expect(screen.getByText('October 2031')).toBeInTheDocument()
      expect(screen.getByText('PI 31.4')).toBeInTheDocument()
    })

    it('opens on a valid date that was typed but not yet blurred', async () => {
      render(<DateInput {...defaultProps} />)
      await userEvent.type(field(), '1.7.27')
      await openCalendar()
      expect(screen.getByText('July 2027')).toBeInTheDocument()
    })

    it('clears an error when a day is picked', async () => {
      render(<ControlledHost initial="" />)
      await userEvent.type(field(), '31.02.2026')
      await userEvent.tab()
      await openCalendar()
      await userEvent.click(screen.getAllByRole('button', { name: /15th/ })[0])
      expect(screen.queryByText(/not a real date/)).not.toBeInTheDocument()
    })
  })
})
