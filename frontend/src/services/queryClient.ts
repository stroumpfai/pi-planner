import { MutationCache, QueryClient, type Mutation } from '@tanstack/react-query'
import { failureMessage, isAnnounced } from '@/services/api'
import { toast } from '@/stores/toastStore'

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /**
       * This mutation reports its own failures (an inline form error, a toast of
       * its own), so the default "not saved" toast stays quiet.
       */
      silentError?: boolean
    }
  }
}

/**
 * The mutations whose caller took on reporting the failure for this one run: a
 * `mutateAsync` (the caller awaits and catches) or a `mutate` with its own
 * `onError`. Marked by `useMutation` (`src/hooks/useMutation.ts`).
 */
const callerReports = new WeakSet<object>()

export function markCallerReports(mutation: object): void {
  callerReports.add(mutation)
}

/**
 * Every failed write is told to the user exactly once (UX backlog #3). The rule:
 *
 * - the interceptor already toasted it (5xx, lock conflict, 401) → nothing more;
 * - the caller reports it (see `callerReports`), or the mutation says it does
 *   (`meta.silentError`) → nothing more;
 * - otherwise — a fire-and-forget `mutate()`, which nobody else is listening
 *   to — this toast, which stays until dismissed.
 */
export function reportMutationError(err: unknown, mutation: Mutation<unknown, unknown, unknown, unknown>): void {
  if (mutation.meta?.silentError || callerReports.has(mutation) || isAnnounced(err)) return
  toast.error(failureMessage(err, 'Something went wrong — your change was not saved.'))
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    mutationCache: new MutationCache({
      onError: (err, _variables, _context, mutation) => reportMutationError(err, mutation),
    }),
    defaultOptions: {
      queries: {
        staleTime: 5 * 60 * 1000,
        retry: 1,
      },
    },
  })
}
