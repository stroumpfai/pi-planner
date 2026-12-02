import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { AxiosError, type AxiosAdapter, type AxiosRequestConfig } from 'axios'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { api, failureMessage, isAnnounced } from '../api'
import { createQueryClient } from '../queryClient'
import { useMutation } from '@/hooks/useMutation'
import { useToastStore } from '@/stores/toastStore'

// The real axios instance, interceptor and toast store; only the adapter is swapped,
// so "the interceptor already said it" is tested against the interceptor itself.
const realAdapter = api.defaults.adapter

function respondWith(status: number, data: unknown = {}) {
  const adapter: AxiosAdapter = (config: AxiosRequestConfig) => {
    const response = { data, status, statusText: '', headers: {}, config: config as never }
    if (status >= 200 && status < 300) return Promise.resolve(response)
    return Promise.reject(new AxiosError('Request failed', 'ERR_BAD_REQUEST', config as never, {}, response))
  }
  api.defaults.adapter = adapter
}

const errors = () => useToastStore.getState().toasts.filter((t) => t.variant === 'error').map((t) => t.message)

let qc: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client: qc }, children)

/** A write the way the app's hooks make one. */
const useSave = (meta?: { silentError?: boolean }) =>
  useMutation({ mutationFn: () => api.post('/things', {}), meta })

/** Lets the failed request run through every error handler and any toast land. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)))

beforeEach(() => {
  qc = createQueryClient()
  useToastStore.setState({ toasts: [] })
})
afterEach(() => {
  api.defaults.adapter = realAdapter
  qc.clear()
})

describe('a failed write nobody else reports', () => {
  it('is told in a toast, in the server’s own words when it gives them', async () => {
    respondWith(422, { detail: { error: 'CLOSED_PI', message: 'This PI is closed' } })
    const { result } = renderHook(() => useSave(), { wrapper })
    act(() => result.current.mutate())
    await waitFor(() => expect(errors()).toEqual(['This PI is closed']))
  })

  it('says what a bare status means when the server gives no reason', async () => {
    respondWith(404)
    const { result } = renderHook(() => useSave(), { wrapper })
    act(() => result.current.mutate())
    await waitFor(() => expect(errors()).toEqual(['That item no longer exists — someone may have deleted it.']))
  })

  it('is said once, not again by the interceptor’s own toast', async () => {
    respondWith(500)
    const { result } = renderHook(() => useSave(), { wrapper })
    act(() => result.current.mutate())
    await settle()
    expect(errors()).toEqual(['Server error — please try again'])
  })

  it('leaves a lock conflict to the interceptor, which names the editor', async () => {
    respondWith(409, { detail: { locked_by: 'alice' } })
    const { result } = renderHook(() => useSave(), { wrapper })
    act(() => result.current.mutate())
    await settle()
    expect(errors()).toEqual(['alice is editing this project — your change was not saved'])
  })
})

describe('a failed write its caller reports', () => {
  it('stays quiet for mutateAsync — the caller awaits it and shows the error itself', async () => {
    respondWith(422, { detail: { error: 'X', message: 'Name taken' } })
    const { result } = renderHook(() => useSave(), { wrapper })
    await act(() => result.current.mutateAsync().catch(() => undefined))
    await settle()
    expect(errors()).toEqual([])
  })

  it('stays quiet for a mutate with its own onError', async () => {
    respondWith(422, { detail: { error: 'X', message: 'Name taken' } })
    const { result } = renderHook(() => useSave(), { wrapper })
    let told = ''
    act(() => result.current.mutate(undefined, { onError: (e) => { told = failureMessage(e, '') } }))
    await waitFor(() => expect(told).toBe('Name taken'))
    await settle()
    expect(errors()).toEqual([])
  })

  it('stays quiet for a mutation marked silentError', async () => {
    respondWith(422, { detail: { error: 'X', message: 'Name taken' } })
    const { result } = renderHook(() => useSave({ silentError: true }), { wrapper })
    act(() => result.current.mutate())
    await settle()
    expect(errors()).toEqual([])
  })

  it('marks only that run: a later plain mutate on the same hook is reported', async () => {
    respondWith(422, { detail: { error: 'X', message: 'Name taken' } })
    const { result } = renderHook(() => useSave(), { wrapper })
    await act(() => result.current.mutateAsync().catch(() => undefined))
    act(() => result.current.mutate())
    await waitFor(() => expect(errors()).toEqual(['Name taken']))
  })
})

describe('isAnnounced', () => {
  const http = (status: number, detail?: unknown) =>
    new AxiosError('x', 'ERR', undefined, {}, { status, data: { detail }, statusText: '', headers: {}, config: {} as never })

  it('is true for what the interceptor or the login page already handles', () => {
    expect(isAnnounced(http(500))).toBe(true)
    expect(isAnnounced(http(401))).toBe(true)
    expect(isAnnounced(http(409, { locked_by: 'alice' }))).toBe(true)
  })

  it('is false for business errors and for a request that never got an answer', () => {
    expect(isAnnounced(http(409, { error: 'ID_ALREADY_EXISTS', message: 'taken' }))).toBe(false)
    expect(isAnnounced(http(422))).toBe(false)
    expect(isAnnounced(new AxiosError('Network Error', 'ERR_NETWORK'))).toBe(false)
  })
})

describe('failureMessage', () => {
  it('says the connection failed, and that nothing was saved', () => {
    expect(failureMessage(new AxiosError('Network Error', 'ERR_NETWORK'), 'x')).toMatch(/could not reach the server.*not saved/i)
  })

  it('falls back for anything it has no better words for', () => {
    expect(failureMessage(new Error('boom'), 'fallback')).toBe('fallback')
  })
})
