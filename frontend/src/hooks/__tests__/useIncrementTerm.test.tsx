import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AxiosError, AxiosHeaders } from 'axios'
import { useIncrementTerm } from '../useIncrementTerm'
import { useProject } from '../useProjects'
import { projectsApi } from '@/services/projects'
import { isNotFoundError } from '@/pages/NotFoundPage'

vi.mock('@/services/projects', () => ({ projectsApi: { get: vi.fn() } }))

function wrapperWith(qc: QueryClient) {
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}

describe('useIncrementTerm', () => {
  it('reads the project from the cache', () => {
    const qc = new QueryClient()
    qc.setQueryData(['projects', 'p-1'], { system_id: 'p-1', increment_term: 'Quarter', increment_term_plural: 'Quarters' })
    const { result } = renderHook(() => useIncrementTerm('p-1'), { wrapper: wrapperWith(qc) })
    expect(result.current.One).toBe('Quarter')
  })

  it('says PI without the project in the cache, and never fetches it', () => {
    const { result } = renderHook(() => useIncrementTerm('p-1'), { wrapper: wrapperWith(new QueryClient()) })
    expect(result.current.One).toBe('PI')
  })

  it('says PI without a project', () => {
    const { result } = renderHook(() => useIncrementTerm(undefined), { wrapper: wrapperWith(new QueryClient()) })
    expect(result.current.many).toBe('PIs')
  })

  // A retry reads the query's options as they are then, and every render of an
  // observer sets them. Were this hook's observer without the project's queryFn,
  // a render between the first attempt and the retry would fail the retry with
  // "No queryFn", and a deleted project would no longer read as not found.
  it('leaves the project query able to retry, so a deleted project still reads 404', async () => {
    const notFound = new AxiosError('Not Found', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 404, statusText: 'Not Found', data: {}, headers: {}, config: { headers: new AxiosHeaders() },
    })
    vi.mocked(projectsApi.get).mockRejectedValue(notFound)
    const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 20 } } })
    const { result, rerender } = renderHook(
      () => ({ project: useProject('p-1'), term: useIncrementTerm('p-1') }),
      { wrapper: wrapperWith(qc) },
    )
    await waitFor(() => expect(projectsApi.get).toHaveBeenCalledTimes(1))
    rerender()
    await waitFor(() => expect(result.current.project.isError).toBe(true))
    expect(projectsApi.get).toHaveBeenCalledTimes(2)
    expect(isNotFoundError(result.current.project.error)).toBe(true)
  })
})
