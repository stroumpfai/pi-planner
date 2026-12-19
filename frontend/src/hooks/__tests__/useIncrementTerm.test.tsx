import { renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useIncrementTerm } from '../useIncrementTerm'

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
})
