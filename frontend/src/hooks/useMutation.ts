import { useCallback } from 'react'
import {
  useMutation as useQueryMutation,
  useQueryClient,
  type MutationCache,
  type QueryClient,
} from '@tanstack/react-query'
import { markCallerReports } from '@/services/queryClient'

/**
 * `useMutation` from React Query, plus who reports a failure (UX backlog #3).
 *
 * The app-wide error toast (`reportMutationError`) speaks for a run only when its
 * caller can't: a plain `mutate(vars)`. A `mutateAsync` caller awaits the result
 * and has to catch the rejection, and a `mutate(vars, { onError })` caller says
 * what went wrong itself — both are marked here, so the user never hears twice.
 *
 * Import this, not React Query's: ESLint refuses the direct import.
 */
export const useMutation: typeof useQueryMutation = (options, queryClient) => {
  const client = useQueryClient(queryClient)
  const result = useQueryMutation(options, queryClient)
  const { mutate: rawMutate, mutateAsync: rawMutateAsync } = result

  const mutate = useCallback<typeof rawMutate>(
    (variables, mutateOptions) => {
      rawMutate(variables, mutateOptions)
      if (mutateOptions?.onError) markNewest(client)
    },
    [rawMutate, client],
  )
  const mutateAsync = useCallback<typeof rawMutateAsync>(
    (variables, mutateOptions) => {
      const promise = rawMutateAsync(variables, mutateOptions)
      markNewest(client)
      return promise
    },
    [rawMutateAsync, client],
  )
  return { ...result, mutate, mutateAsync }
}

/**
 * The run just started is the cache's newest mutation: React Query builds it
 * synchronously inside `mutate`, and its error handlers run only after the
 * request has failed — long after this mark.
 */
function markNewest(client: QueryClient): void {
  let newest: ReturnType<MutationCache['getAll']>[number] | undefined
  for (const m of client.getMutationCache().getAll()) {
    if (newest === undefined || m.mutationId > newest.mutationId) newest = m
  }
  if (newest) markCallerReports(newest)
}
