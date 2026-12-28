import type {
  AdminHealth,
  AdminUserCreate,
  AdminUserItem,
  AdminUserUpdate,
  ApplicationDetail,
  ApplicationFile,
  ApplicationListItem,
  GradeChangeFormUpdate,
  LoginRequest,
  LoginResponse,
  NotificationItem,
  NotificationListResponse,
  NotificationSettings,
  NotificationSettingsUpdate,
  PaginatedResponse,
  RegisterRequest,
  RegisterResponse,
  TeacherContact,
  TeacherContactCreate,
  TeacherListItem,
  TemplateDeadlineItem,
  TemplateDetail,
  TemplateListItem,
  UserMe,
  UserMeUpdate,
} from '../types/api';

const API_BASE = import.meta.env.VITE_API_URL || '/api/v1';
const TOKEN_STORAGE_KEY = 'reception_access_token';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

function errorMessage(data: unknown, fallback: string): string {
  if (!data || typeof data !== 'object' || !('detail' in data)) return fallback;
  const { detail } = data;
  if (typeof detail === 'string') return detail || fallback;
  // FastAPI присылает ошибки валидации списком. Не выводим содержимое полей.
  if (Array.isArray(detail)) {
    const loc = detail[0]?.loc;
    const field = Array.isArray(loc) ? loc[loc.length - 1] : undefined;
    if (field === 'password') return 'Проверьте длину и формат пароля.';
    if (field === 'login') return 'Проверьте длину и формат логина.';
    return 'Проверьте правильность заполнения полей.';
  }
  return fallback;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : null;

  if (!response.ok) {
    const detail = errorMessage(data, 'Произошла ошибка при обращении к серверу');
    throw new ApiError(response.status, detail);
  }

  return data as T;
}

async function requestBlob(path: string): Promise<Blob> {
  const token = getStoredToken();
  const headers = new Headers();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(`${API_BASE}${path}`, { headers });
  if (!response.ok) {
    let message = 'Не удалось загрузить файл';
    try {
      message = errorMessage(await response.json(), message);
    } catch {
      // ответ без JSON
    }
    throw new ApiError(response.status, message);
  }
  return response.blob();
}

export const api = {
  register: (payload: RegisterRequest) =>
    request<RegisterResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: LoginRequest) =>
    request<LoginResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: () =>
    request<void>('/auth/logout', {
      method: 'POST',
    }),

  getMe: () => request<UserMe>('/users/me'),

  updateMe: (payload: UserMeUpdate) =>
    request<UserMe>('/users/me', { method: 'PATCH', body: JSON.stringify(payload) }),

  requestEmailVerification: () =>
    request<{ message: string }>('/auth/email/verification/request', { method: 'POST' }),

  // Уведомления
  getNotifications: (limit = 30) =>
    request<NotificationListResponse>(`/notifications?limit=${limit}`),

  createTelegramLink: () =>
    request<{ url: string; expires_at: string }>('/notifications/telegram/link', { method: 'POST' }),

  disconnectTelegram: () => request<void>('/notifications/telegram', { method: 'DELETE' }),

  getNotificationSettings: () => request<NotificationSettings>('/notifications/settings'),

  updateNotificationSettings: (payload: NotificationSettingsUpdate) =>
    request<NotificationSettings>('/notifications/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  markNotificationRead: (id: string) =>
    request<NotificationItem>(`/notifications/${id}/read`, { method: 'PATCH' }),

  markAllNotificationsRead: () =>
    request<{ updated: number }>('/notifications/read-all', { method: 'POST' }),

  sendTestNotification: () =>
    request<NotificationItem>('/notifications/test', { method: 'POST' }),

  // Справочники и сроки
  getTemplates: (page = 1, pageSize = 20) =>
    request<PaginatedResponse<TemplateListItem>>(
      `/templates?page=${page}&page_size=${pageSize}`
    ),

  getTemplate: (id: string) => request<TemplateDetail>(`/templates/${id}`),

  getTemplateByVersion: async (versionId: string) => {
    const templates = await request<PaginatedResponse<TemplateListItem>>(
      '/templates?page=1&page_size=100'
    );
    for (const item of templates.items) {
      if (item.current_version_id === versionId) {
        return request<TemplateDetail>(`/templates/${item.id}?version_id=${versionId}`);
      }
    }
    throw new Error('Шаблон формы не найден');
  },

  getTeachers: async (q?: string) => {
    const qs = q ? `?q=${encodeURIComponent(q)}&page_size=100` : '?page_size=100';
    const first = await request<PaginatedResponse<TeacherListItem>>(`/teachers${qs}`);
    const items = [...first.items];
    for (let page = 2; page <= Math.ceil(first.total / first.page_size); page++) {
      const next = await request<PaginatedResponse<TeacherListItem>>(`/teachers${qs}&page=${page}`);
      items.push(...next.items);
    }
    return { ...first, items };
  },

  getTeacherDeadline: () => request<{ deadline_days: number }>('/admin/teacher-deadline'),

  setTeacherDeadline: (days: number) =>
    request<{ deadline_days: number }>('/admin/teacher-deadline', {
      method: 'PUT',
      body: JSON.stringify({ deadline_days: days }),
    }),

  replyToTeacherReview: (id: string, reviewId: string, result: string) =>
    request<ApplicationDetail>(`/applications/${id}/teacher-reviews/${reviewId}/reply`, {
      method: 'POST',
      body: JSON.stringify({ result }),
    }),

  getDeadlines: () => request<TemplateDeadlineItem[]>('/deadlines'),

  updateDeadline: (templateId: string, deadlineDays: number) =>
    request<TemplateDeadlineItem>(`/deadlines/${templateId}`, {
      method: 'PATCH',
      body: JSON.stringify({ deadline_days: deadlineDays }),
    }),

  // Заявки
  getApplications: (params?: {
    status?: string;
    type?: string;
    assigned_to_me?: boolean;
    page?: number;
    page_size?: number;
  }) => {
    const search = new URLSearchParams();
    if (params?.status) search.set('status', params.status);
    if (params?.type) search.set('type', params.type);
    if (params?.assigned_to_me) search.set('assigned_to_me', 'true');
    if (params?.page) search.set('page', String(params.page));
    if (params?.page_size) search.set('page_size', String(params.page_size));
    const qs = search.toString();
    return request<PaginatedResponse<ApplicationListItem>>(
      `/applications${qs ? `?${qs}` : ''}`
    );
  },

  getApplication: (id: string) => request<ApplicationDetail>(`/applications/${id}`),

  downloadGradeMismatchPdf: (id: string) => requestBlob(`/applications/${id}/grade-mismatch/pdf`),

  updateGradeChangeForm: (id: string, payload: GradeChangeFormUpdate) =>
    request<ApplicationDetail>(`/applications/${id}/grade-change-form`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  uploadSignedScan: (id: string, file: File) => {
    const body = new FormData();
    body.append('upload', file);
    return request<ApplicationDetail>(`/applications/${id}/signed-scan`, {
      method: 'POST',
      body,
    });
  },

  confirmSignedScan: (id: string) =>
    request<ApplicationDetail>(`/applications/${id}/signed-scan/confirm`, {
      method: 'POST',
    }),

  createApplication: (payload: {
    template_version_id: string;
    form_data: Record<string, unknown>;
    submit: boolean;
    pep_confirmed: boolean;
    is_scholarship_holder?: boolean;
  }) =>
    request<ApplicationDetail>('/applications', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateApplication: (
    id: string,
    payload: {
      form_data?: Record<string, unknown>;
      submit?: boolean;
      pep_confirmed?: boolean;
      status?: string;
      decision_text?: string;
      teacher_id?: string;
      teacher_name?: string;
      clear_decision?: boolean;
      due_at?: string | null;
      is_scholarship_holder?: boolean;
    }
  ) =>
    request<ApplicationDetail>(`/applications/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteApplication: (id: string) =>
    request<void>(`/applications/${id}`, { method: 'DELETE' }),

  // Связь с преподавателем
  addTeacherContact: (applicationId: string, payload: TeacherContactCreate) =>
    request<TeacherContact>(`/applications/${applicationId}/teacher-contacts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteTeacherContact: (applicationId: string, contactId: string) =>
    request<void>(`/applications/${applicationId}/teacher-contacts/${contactId}`, {
      method: 'DELETE',
    }),

  // Файлы
  uploadFile: (id: string, file: File) => {
    const body = new FormData();
    body.append('upload', file);
    return request<ApplicationFile>(`/applications/${id}/files`, { method: 'POST', body });
  },

  deleteFile: (id: string, fileId: string) =>
    request<void>(`/applications/${id}/files/${fileId}`, { method: 'DELETE' }),

  getFileBlob: (id: string, fileId: string) =>
    requestBlob(`/applications/${id}/files/${fileId}/content`),

  // Администратор
  getAdminHealth: () => request<AdminHealth>('/admin/health'),

  getAdminUsers: (params?: { q?: string; role?: string; page?: number; page_size?: number }) => {
    const search = new URLSearchParams();
    if (params?.q) search.set('q', params.q);
    if (params?.role) search.set('role', params.role);
    if (params?.page) search.set('page', String(params.page));
    if (params?.page_size) search.set('page_size', String(params.page_size));
    const qs = search.toString();
    return request<PaginatedResponse<AdminUserItem>>(`/admin/users${qs ? `?${qs}` : ''}`);
  },

  createAdminUser: (payload: AdminUserCreate) =>
    request<AdminUserItem>('/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAdminUser: (userId: string, payload: AdminUserUpdate) =>
    request<AdminUserItem>(`/admin/users/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteAdminUser: (userId: string) =>
    request<void>(`/admin/users/${userId}`, { method: 'DELETE' }),
};
