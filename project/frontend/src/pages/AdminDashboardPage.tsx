import React, { useCallback, useEffect, useState } from 'react';
import {
  Database,
  HardDrive,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { TeacherDeadline } from '../components/TeacherDeadline';
import { api, ApiError } from '../api/client';
import type { AdminHealth, AdminUserItem, UserRole } from '../types/api';

const ROLE_LABELS: Record<UserRole, string> = {
  STUDENT: 'Студент',
  EMPLOYEE: 'Сотрудник',
  ADMIN: 'Администратор',
};

interface UserFormState {
  login: string;
  password: string;
  role: UserRole;
  is_teacher: boolean;
  is_active: boolean;
  full_name: string;
  email: string;
  group_name: string;
  course: string;
  programme: string;
  department: string;
}

const EMPTY_FORM: UserFormState = {
  login: '',
  password: '',
  role: 'STUDENT',
  is_teacher: false,
  is_active: true,
  full_name: '',
  email: '',
  group_name: '',
  course: '',
  programme: '',
  department: '',
};

export const AdminDashboardPage: React.FC = () => {
  const [health, setHealth] = useState<AdminHealth | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('');

  // Модальное окно добавления / редактирования пользователя
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserItem | null>(null);
  const [form, setForm] = useState<UserFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getAdminHealth()
      .then((res) => {
        if (active) setHealth(res);
      })
      .catch(() => {
        if (active) setHealthError('Не удалось получить состояние сервиса.');
      });
    return () => {
      active = false;
    };
  }, []);

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    setUsersError(null);
    try {
      const res = await api.getAdminUsers({
        q: searchQuery.trim() || undefined,
        role: roleFilter || undefined,
        page: 1,
        page_size: 100,
      });
      setUsers(res.items);
    } catch (err) {
      setUsersError(
        err instanceof ApiError ? err.message : 'Не удалось загрузить список пользователей.'
      );
    } finally {
      setUsersLoading(false);
    }
  }, [searchQuery, roleFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadUsers();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  const openCreateModal = () => {
    setEditingUser(null);
    setForm(EMPTY_FORM);
    setModalError(null);
    setModalOpen(true);
  };

  const openEditModal = (u: AdminUserItem) => {
    setEditingUser(u);
    setForm({
      login: u.login,
      password: '',
      role: u.role,
      is_teacher: u.is_teacher,
      is_active: u.is_active,
      full_name: u.full_name ?? '',
      email: u.email ?? '',
      group_name: u.student_profile?.group_name ?? '',
      course: u.student_profile?.course ? String(u.student_profile.course) : '',
      programme: u.student_profile?.programme ?? '',
      department: u.student_profile?.department ?? '',
    });
    setModalError(null);
    setModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setModalError(null);
    setActionMessage(null);

    try {
      if (editingUser) {
        await api.updateAdminUser(editingUser.id, {
          login: form.login.trim(),
          ...(form.password.trim() ? { password: form.password } : {}),
          role: form.role,
          is_teacher: form.role === 'EMPLOYEE' ? form.is_teacher : false,
          is_active: form.is_active,
          full_name: form.full_name.trim() || null,
          email: form.email.trim() || null,
          ...(form.role === 'STUDENT'
            ? {
                group_name: form.group_name.trim() || null,
                course: form.course ? Number(form.course) : null,
                programme: form.programme.trim() || null,
                department: form.department.trim() || null,
              }
            : {}),
        });
        setActionMessage(`Пользователь «${form.login.trim()}» обновлён.`);
      } else {
        await api.createAdminUser({
          login: form.login.trim(),
          password: form.password,
          role: form.role,
          is_teacher: form.role === 'EMPLOYEE' ? form.is_teacher : false,
          is_active: form.is_active,
          full_name: form.full_name.trim() || null,
          email: form.email.trim() || null,
          ...(form.role === 'STUDENT'
            ? {
                group_name: form.group_name.trim() || null,
                course: form.course ? Number(form.course) : null,
                programme: form.programme.trim() || null,
                department: form.department.trim() || null,
              }
            : {}),
        });
        setActionMessage(`Пользователь «${form.login.trim()}» успешно создан.`);
      }
      setModalOpen(false);
      await loadUsers();
    } catch (err) {
      setModalError(
        err instanceof ApiError ? err.message : 'Не удалось сохранить данные пользователя.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (u: AdminUserItem) => {
    setActionMessage(null);
    setUsersError(null);
    try {
      await api.updateAdminUser(u.id, { is_active: !u.is_active });
      setActionMessage(
        u.is_active
          ? `Учётная запись «${u.login}» заблокирована.`
          : `Учётная запись «${u.login}» разблокирована.`
      );
      await loadUsers();
    } catch (err) {
      setUsersError(err instanceof ApiError ? err.message : 'Не удалось изменить статус.');
    }
  };

  const handleDeleteUser = async (u: AdminUserItem) => {
    if (!window.confirm(`Удалить пользователя «${u.login}»?`)) return;
    setActionMessage(null);
    setUsersError(null);
    try {
      await api.deleteAdminUser(u.id);
      setActionMessage(`Пользователь «${u.login}» удалён.`);
      await loadUsers();
    } catch (err) {
      setUsersError(err instanceof ApiError ? err.message : 'Не удалось удалить пользователя.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Панель администратора</h1>
        <p className="mt-1 text-sm text-slate-500">
          Мониторинг состояния сервиса и управление учётными записями пользователей.
        </p>
      </div>

      <TeacherDeadline />

      {healthError && (
        <div className="rounded-2xl bg-red-50 border border-red-200 p-5 text-sm text-red-700">
          {healthError}
        </div>
      )}

      {/* Состояние сервиса */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Общий статус</span>
            <ShieldCheck className="h-4 w-4 text-primary-700" />
          </div>
          <div className="mt-2 text-lg font-semibold text-slate-900 uppercase">
            {health ? health.status : 'Проверка...'}
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>PostgreSQL</span>
            <Database className="h-4 w-4 text-primary-700" />
          </div>
          <div className="mt-2 text-lg font-semibold text-slate-900 uppercase">
            {health ? health.database : 'Проверка...'}
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Файловое хранилище</span>
            <HardDrive className="h-4 w-4 text-primary-700" />
          </div>
          <div className="mt-2 text-lg font-semibold text-slate-900 uppercase">
            {health ? health.storage : 'Проверка...'}
          </div>
        </div>
      </div>

      {/* Управление пользователями */}
      <section className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary-700" />
            <h2 className="text-lg font-semibold text-slate-900">Управление пользователями</h2>
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary-700 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-800 transition-colors"
          >
            <Plus className="h-4 w-4" />
            Добавить пользователя
          </button>
        </div>

        {actionMessage && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
            {actionMessage}
          </div>
        )}
        {usersError && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
            {usersError}
          </div>
        )}

        {/* Поиск и фильтр */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по логину, ФИО или email..."
              className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-primary-600 focus:outline-none"
            />
          </div>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
          >
            <option value="">Все роли</option>
            <option value="STUDENT">Студенты</option>
            <option value="EMPLOYEE">Сотрудники</option>
            <option value="ADMIN">Администраторы</option>
          </select>
        </div>

        {/* Таблица пользователей */}
        {usersLoading ? (
          <p className="py-8 text-center text-sm text-slate-500">Загрузка пользователей...</p>
        ) : users.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">Пользователи не найдены.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-semibold">Логин / ФИО</th>
                  <th className="py-2.5 pr-4 font-semibold">Роль</th>
                  <th className="py-2.5 pr-4 font-semibold">Группа / Email</th>
                  <th className="py-2.5 pr-4 font-semibold">Статус</th>
                  <th className="py-2.5 text-right font-semibold">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4">
                      <div className="font-medium text-slate-900">{u.full_name || '—'}</div>
                      <div className="text-xs font-mono text-slate-500">{u.login}</div>
                    </td>
                    <td className="py-3 pr-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {ROLE_LABELS[u.role]}
                        </span>
                        {u.is_teacher && (
                          <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-700">
                            Преподаватель
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-600">
                      {u.role === 'STUDENT' && u.student_profile?.group_name && (
                        <div className="font-medium text-slate-800">
                          Группа: {u.student_profile.group_name}
                        </div>
                      )}
                      <div>{u.email || '—'}</div>
                    </td>
                    <td className="py-3 pr-4">
                      {u.is_active ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                          Активен
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 text-xs font-medium text-red-700">
                          Заблокирован
                        </span>
                      )}
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(u)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          title="Редактировать"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Изменить
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleActive(u)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          title={u.is_active ? 'Заблокировать' : 'Разблокировать'}
                        >
                          {u.is_active ? (
                            <UserX className="h-3.5 w-3.5 text-amber-600" />
                          ) : (
                            <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteUser(u)}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                          title="Удалить"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Модальное окно создания/редактирования пользователя */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-semibold text-slate-900">
                {editingUser
                  ? `Редактирование пользователя: ${editingUser.login}`
                  : 'Добавление нового пользователя'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {modalError && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-2.5 text-xs text-red-700">
                {modalError}
              </div>
            )}

            <form onSubmit={handleSaveUser} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Логин *</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={form.login}
                    onChange={(e) => setForm({ ...form, login: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {editingUser ? 'Новый пароль (если нужно сменить)' : 'Пароль * (от 8 символов)'}
                  </label>
                  <input
                    type="password"
                    required={!editingUser}
                    minLength={editingUser ? undefined : 8}
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder={editingUser ? 'Оставьте пустым' : 'Минимум 8 символов'}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">ФИО</label>
                <input
                  type="text"
                  value={form.full_name}
                  onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                  placeholder="Иванов Иван Иванович"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="user@university.edu"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Роль *</label>
                  <select
                    value={form.role}
                    onChange={(e) => {
                      const role = e.target.value as UserRole;
                      setForm({
                        ...form,
                        role,
                        is_teacher: role === 'EMPLOYEE' ? form.is_teacher : false,
                      });
                    }}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="STUDENT">Студент</option>
                    <option value="EMPLOYEE">Сотрудник</option>
                    <option value="ADMIN">Администратор</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.is_active}
                    onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 text-primary-700"
                  />
                  Учётная запись активна
                </label>

                {form.role === 'EMPLOYEE' && (
                  <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.is_teacher}
                      onChange={(e) => setForm({ ...form, is_teacher: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-300 text-primary-700"
                    />
                    Является преподавателем
                  </label>
                )}
              </div>

              {form.role === 'STUDENT' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-slate-50 border border-slate-200 p-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Учебная группа
                    </label>
                    <input
                      type="text"
                      value={form.group_name}
                      onChange={(e) => setForm({ ...form, group_name: e.target.value })}
                      placeholder="ИВТ-21-1"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Курс</label>
                    <input
                      type="number"
                      min={1}
                      max={6}
                      value={form.course}
                      onChange={(e) => setForm({ ...form, course: e.target.value })}
                      placeholder="3"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Направление подготовки
                    </label>
                    <input
                      type="text"
                      value={form.programme}
                      onChange={(e) => setForm({ ...form, programme: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Кафедра / подразделение
                    </label>
                    <input
                      type="text"
                      value={form.department}
                      onChange={(e) => setForm({ ...form, department: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-primary-700 px-5 py-2 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-50"
                >
                  {saving ? 'Сохранение...' : editingUser ? 'Сохранить изменения' : 'Создать'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
