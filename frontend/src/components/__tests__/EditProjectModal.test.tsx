import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { EditProjectModal } from '../EditProjectModal'
import * as projectsService from '@/services/projects'
import type { Project } from '@/types'

vi.mock('@/services/projects')
const mockApi = vi.mocked(projectsService.projectsApi)

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
}

const project: Project = {
  system_id: 'proj-1',
  name: 'My Project',
  description: 'Desc',
  azure_devops_url: null,
  work_item_path_template: null,
  effort_unit: 'pts',
  created_at: '2026-01-01T00:00:00Z',
  modified_at: '2026-01-01T00:00:00Z',
}

describe('EditProjectModal — Azure DevOps URL', () => {
  const onClose = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('sends a valid https URL on save', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={project} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/azure devops url/i), 'https://dev.azure.com/org/proj')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.update).toHaveBeenCalledWith('proj-1', {
      name: 'My Project',
      description: 'Desc',
      azure_devops_url: 'https://dev.azure.com/org/proj',
      work_item_path_template: null,
      effort_unit: 'pts',
      sprints_per_increment: 5,
      sprint_length_weeks: null,
      increment_term: null,
      increment_term_plural: null,
    })
  })

  it('rejects a javascript: URL and does not call the API', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={project} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.type(screen.getByLabelText(/azure devops url/i), 'javascript:alert(1)')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(screen.getByText(/must be an http\(s\):\/\/ url/i)).toBeInTheDocument())
    expect(mockApi.update).not.toHaveBeenCalled()
  })

  it('sends null when the URL field is cleared', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    const withUrl = { ...project, azure_devops_url: 'https://dev.azure.com/org/proj' }
    render(<EditProjectModal open project={withUrl} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.clear(screen.getByLabelText(/azure devops url/i))
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.update).toHaveBeenCalledWith('proj-1', {
      name: 'My Project',
      description: 'Desc',
      azure_devops_url: null,
      work_item_path_template: null,
      effort_unit: 'pts',
      sprints_per_increment: 5,
      sprint_length_weeks: null,
      increment_term: null,
      increment_term_plural: null,
    })
  })
})

describe('EditProjectModal — effort unit', () => {
  const onClose = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows the current effort unit in the input', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    const withUnit = { ...project, effort_unit: 'sp' }
    render(<EditProjectModal open project={withUnit} onClose={onClose} />, { wrapper: makeWrapper() })
    await waitFor(() => expect(screen.getByLabelText('Effort unit')).toHaveValue('sp'))
  })

  it('sends the changed effort unit on save', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={project} onClose={onClose} />, { wrapper: makeWrapper() })
    const input = screen.getByLabelText('Effort unit')
    await waitFor(() => expect(input).toHaveValue('pts'))
    await userEvent.clear(input)
    await userEvent.type(input, 'sp')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.update).toHaveBeenCalledWith('proj-1', expect.objectContaining({ effort_unit: 'sp' }))
  })

  it('falls back to pts when the effort unit is cleared', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    const withUnit = { ...project, effort_unit: 'sp' }
    render(<EditProjectModal open project={withUnit} onClose={onClose} />, { wrapper: makeWrapper() })
    const input = screen.getByLabelText('Effort unit')
    await waitFor(() => expect(input).toHaveValue('sp'))
    await userEvent.clear(input)
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.update).toHaveBeenCalledWith('proj-1', expect.objectContaining({ effort_unit: 'pts' }))
  })
})

describe('EditProjectModal — work-item links', () => {
  const onClose = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('sends the Azure DevOps template when that preset is selected', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={project} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.selectOptions(screen.getByLabelText(/work-item links/i), 'azure_devops')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.update).toHaveBeenCalledWith(
      'proj-1',
      expect.objectContaining({ work_item_path_template: '_workitems/edit/{id}' }),
    )
  })

  it('sends the Jira template when that preset is selected', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={project} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.selectOptions(screen.getByLabelText(/work-item links/i), 'jira')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.update).toHaveBeenCalledWith(
      'proj-1',
      expect.objectContaining({ work_item_path_template: 'browse/{id}' }),
    )
  })

  it('preselects the matching preset from the stored template', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    const withTemplate = { ...project, work_item_path_template: 'browse/{id}' }
    render(<EditProjectModal open project={withTemplate} onClose={onClose} />, { wrapper: makeWrapper() })
    expect(screen.getByLabelText(/work-item links/i)).toHaveValue('jira')
  })

  it('rejects a custom template without {id}', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={project} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.selectOptions(screen.getByLabelText(/work-item links/i), 'custom')
    await userEvent.type(screen.getByPlaceholderText('_workitems/edit/{id}'), '_workitems/edit/1')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(screen.getByText(/must contain the \{id\} placeholder/i)).toBeInTheDocument())
    expect(mockApi.update).not.toHaveBeenCalled()
  })
})

describe('EditProjectModal — 409s', () => {
  const onClose = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does not call a lock conflict a taken name, and stays open', async () => {
    mockApi.update = vi.fn().mockRejectedValue({
      response: { status: 409, data: { detail: { message: 'Project is being edited by bob', locked_by: 'bob' } } },
    })
    render(<EditProjectModal open project={project} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(mockApi.update).toHaveBeenCalled())
    expect(screen.queryByText(/already exists/i)).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('still reports a taken name on the name field', async () => {
    mockApi.update = vi.fn().mockRejectedValue({
      response: { status: 409, data: { detail: { error: 'NAME_TAKEN', message: "A project named 'X' already exists" } } },
    })
    render(<EditProjectModal open project={project} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(screen.getByText('A project with this name already exists')).toBeInTheDocument())
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('EditProjectModal — sprints per PI', () => {
  const onClose = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows the project’s setting and saves a new one', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={{ ...project, sprints_per_increment: 6 }} onClose={onClose} />, { wrapper: makeWrapper() })
    const field = screen.getByLabelText(/sprints per pi/i)
    expect(field).toHaveValue(6)
    expect(screen.getByText(/existing ones keep their sprints/i)).toBeInTheDocument()

    await userEvent.clear(field)
    await userEvent.type(field, '13')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.update).toHaveBeenCalledWith('proj-1', expect.objectContaining({ sprints_per_increment: 13 }))
  })

  it('refuses a count outside 1 to 26', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={project} onClose={onClose} />, { wrapper: makeWrapper() })
    const field = screen.getByLabelText(/sprints per pi/i)
    await userEvent.clear(field)
    await userEvent.type(field, '27')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(await screen.findByText('1 to 26 sprints')).toBeInTheDocument()
    expect(mockApi.update).not.toHaveBeenCalled()
  })
})

describe('EditProjectModal — sprint length', () => {
  const onClose = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows the project’s length and saves a new one', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={{ ...project, sprint_length_weeks: 2 }} onClose={onClose} />, { wrapper: makeWrapper() })
    const field = screen.getByLabelText(/sprint length/i)
    expect(field).toHaveValue('2')
    expect(screen.getByText(/dates already set are never changed/i)).toBeInTheDocument()

    await userEvent.selectOptions(field, '3 weeks')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.update).toHaveBeenCalledWith('proj-1', expect.objectContaining({ sprint_length_weeks: 3 }))
  })

  it('clears it with “No automatic dates”', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={{ ...project, sprint_length_weeks: 2 }} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.selectOptions(screen.getByLabelText(/sprint length/i), 'No automatic dates')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockApi.update).toHaveBeenCalledWith('proj-1', expect.objectContaining({ sprint_length_weeks: null }))
  })
})

describe('EditProjectModal — what increments are called', () => {
  const onClose = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const save = async () => {
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  }

  it('starts on PI and saves a preset with both forms', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={project} onClose={onClose} />, { wrapper: makeWrapper() })
    const field = screen.getByLabelText(/increments are called/i)
    expect(field).toHaveValue('PI')
    await userEvent.selectOptions(field, 'Quarter / Quarters')
    await save()
    expect(mockApi.update).toHaveBeenCalledWith('proj-1', expect.objectContaining({
      increment_term: 'Quarter', increment_term_plural: 'Quarters',
    }))
  })

  it('shows a custom term in its own fields and needs both', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    const custom = { ...project, increment_term: 'Release Train', increment_term_plural: 'Release Trains' }
    render(<EditProjectModal open project={custom} onClose={onClose} />, { wrapper: makeWrapper() })
    expect(screen.getByLabelText(/increments are called/i)).toHaveValue('custom')
    expect(screen.getByLabelText('Singular')).toHaveValue('Release Train')

    await userEvent.clear(screen.getByLabelText('Plural'))
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(await screen.findByText('Give the plural')).toBeInTheDocument()
    expect(mockApi.update).not.toHaveBeenCalled()
  })

  it('goes back to PI by storing no term', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    const semester = { ...project, increment_term: 'Semester', increment_term_plural: 'Semesters' }
    render(<EditProjectModal open project={semester} onClose={onClose} />, { wrapper: makeWrapper() })
    expect(screen.getByLabelText(/increments are called/i)).toHaveValue('Semester')
    await userEvent.selectOptions(screen.getByLabelText(/increments are called/i), 'PI / PIs')
    await save()
    expect(mockApi.update).toHaveBeenCalledWith('proj-1', expect.objectContaining({
      increment_term: null, increment_term_plural: null,
    }))
  })
})

describe('EditProjectModal — cadence in the project’s own word (plan-test-cadence.md F2)', () => {
  const onClose = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('says the count applies to new quarters only, in the project’s word', () => {
    const quarterly = { ...project, increment_term: 'Quarter', increment_term_plural: 'Quarters', sprints_per_increment: 6 }
    render(<EditProjectModal open project={quarterly} onClose={onClose} />, { wrapper: makeWrapper() })
    expect(screen.getByLabelText('Sprints per Quarter')).toHaveValue(6)
    expect(screen.getByText(/applies to new quarters; existing ones keep their sprints/i)).toBeInTheDocument()
  })

  it('refuses a custom term over 20 characters, in the form', async () => {
    mockApi.update = vi.fn().mockResolvedValue(project)
    render(<EditProjectModal open project={project} onClose={onClose} />, { wrapper: makeWrapper() })
    await userEvent.selectOptions(screen.getByLabelText(/increments are called/i), 'Custom…')
    await userEvent.type(screen.getByLabelText('Singular'), 'Program Increment Train')  // 23 characters
    await userEvent.type(screen.getByLabelText('Plural'), 'Trains')
    await userEvent.click(screen.getByRole('button', { name: /save/i }))
    expect(await screen.findByText('At most 20 characters')).toBeInTheDocument()
    expect(mockApi.update).not.toHaveBeenCalled()
  })
})
