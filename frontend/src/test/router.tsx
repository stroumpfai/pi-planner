import { MemoryRouter, useLocation } from 'react-router'

/** Renders the current path, so a test can assert where a click navigated. */
export function LocationProbe() {
  const { pathname, search } = useLocation()
  return (
    <>
      <output data-testid="location">{pathname}</output>
      <output data-testid="location-search">{search}</output>
    </>
  )
}

/**
 * Wraps `children` in an in-memory router at `path`, with a LocationProbe beside
 * them. Compose with a test's own providers: `<QueryClientProvider>{withRouter(ui)}</…>`.
 */
export function withRouter(children: React.ReactNode, path = '/') {
  return (
    <MemoryRouter initialEntries={[path]}>
      {children}
      <LocationProbe />
    </MemoryRouter>
  )
}
