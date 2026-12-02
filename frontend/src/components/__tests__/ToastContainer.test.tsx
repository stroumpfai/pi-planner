import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach } from 'vitest'
import { ToastContainer } from '../ToastContainer'
import { useToastStore } from '@/stores/toastStore'
import type { Toast } from '@/stores/toastStore'

beforeEach(() => useToastStore.setState({ toasts: [] }))

const makeToast = (overrides: Partial<Toast> = {}): Toast => ({
  id: 't-1',
  message: 'Something happened',
  variant: 'info',
  ...overrides,
})

describe('ToastContainer', () => {
  it('keeps an empty live region in the page, so the first toast is announced', () => {
    render(<ToastContainer />)
    const region = screen.getByRole('status')
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toBeEmptyDOMElement()
  })

  it('announces an error at once, and success or info politely', () => {
    useToastStore.setState({
      toasts: [
        makeToast({ id: 't-1', message: 'Not saved', variant: 'error' }),
        makeToast({ id: 't-2', message: 'Saved', variant: 'success' }),
      ],
    })
    render(<ToastContainer />)
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved')
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('renders the toast message when one toast is present', () => {
    useToastStore.setState({ toasts: [makeToast({ message: 'Saved!' })] })
    render(<ToastContainer />)
    expect(screen.getByText('Saved!')).toBeInTheDocument()
  })

  it('renders all toasts when multiple are present', () => {
    useToastStore.setState({
      toasts: [
        makeToast({ id: 't-1', message: 'First' }),
        makeToast({ id: 't-2', message: 'Second' }),
      ],
    })
    render(<ToastContainer />)
    expect(screen.getByText('First')).toBeInTheDocument()
    expect(screen.getByText('Second')).toBeInTheDocument()
  })

  it('calls dismiss when the dismiss button is clicked', async () => {
    const dismiss = vi.fn()
    useToastStore.setState({ toasts: [makeToast()], dismiss })
    render(<ToastContainer />)
    await userEvent.click(screen.getByRole('button', { name: /dismiss/i }))
    expect(dismiss).toHaveBeenCalledWith('t-1')
  })
})
