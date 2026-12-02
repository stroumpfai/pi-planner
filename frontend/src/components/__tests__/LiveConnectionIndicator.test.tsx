import { act, render, screen } from '@testing-library/react'
import { LiveConnectionIndicator } from '../LiveConnectionIndicator'
import { useLiveConnectionStore } from '@/stores/liveConnectionStore'

beforeEach(() => useLiveConnectionStore.setState({ down: {} }))

describe('LiveConnectionIndicator', () => {
  it('says nothing while every stream is up', () => {
    render(<LiveConnectionIndicator />)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('says Reconnecting while any stream is down, and goes when the last one is back', () => {
    render(<LiveConnectionIndicator />)
    act(() => {
      useLiveConnectionStore.getState().setDown('/a', true)
      useLiveConnectionStore.getState().setDown('/b', true)
    })
    expect(screen.getByRole('status')).toHaveTextContent('Reconnecting…')

    act(() => useLiveConnectionStore.getState().setDown('/a', false))
    expect(screen.getByRole('status')).toHaveTextContent('Reconnecting…')
    act(() => useLiveConnectionStore.getState().setDown('/b', false))
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })
})
