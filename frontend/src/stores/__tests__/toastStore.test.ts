import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { TOAST_MS, toast, useToastStore } from '../toastStore'

const shown = () => useToastStore.getState().toasts.map((t) => `${t.variant}: ${t.message}`)

beforeEach(() => {
  vi.useFakeTimers()
  useToastStore.setState({ toasts: [] })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('toastStore', () => {
  it('lets success and info go after a few seconds', () => {
    toast.success('Saved')
    toast.info('Heads up')
    vi.advanceTimersByTime(TOAST_MS)
    expect(shown()).toEqual([])
  })

  it('keeps an error until it is dismissed', () => {
    toast.error('Not saved')
    vi.advanceTimersByTime(10 * 60_000)
    expect(shown()).toEqual(['error: Not saved'])

    useToastStore.getState().dismiss(useToastStore.getState().toasts[0].id)
    expect(shown()).toEqual([])
  })

  it('shows the same message once while it is on screen', () => {
    toast.error('Not saved')
    toast.error('Not saved')
    toast.info('Not saved')
    expect(shown()).toEqual(['error: Not saved', 'info: Not saved'])
  })
})
