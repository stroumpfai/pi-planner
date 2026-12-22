import { api } from './api'
import type { ChangePassword, PasswordIssued, User, UserCreate, UserCreated, UserUpdate } from '@/types'

export const usersApi = {
  list: () =>
    api.get<User[]>('/users/').then((r) => r.data),

  create: (body: UserCreate) =>
    api.post<UserCreated>('/users/', body).then((r) => r.data),

  update: (username: string, body: UserUpdate) =>
    api.put<User>(`/users/${username}`, body).then((r) => r.data),

  delete: (username: string) =>
    api.delete(`/users/${username}`),

  // The server generates the new password and returns it once.
  resetPassword: (username: string) =>
    api.post<PasswordIssued>(`/users/${username}/reset-password`).then((r) => r.data),

  changePassword: (body: ChangePassword) =>
    api.post('/auth/change-password', body),
}
