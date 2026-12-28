import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Inbox,
  Save,
  SlidersHorizontal,
  Star,
  UserCheck,
} from 'lucide-react';
import { api } from '../api/client';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import type {
  ApplicationListItem,
  ApplicationStatusCode,
  TemplateDeadlineItem,
} from '../types/api';

const STATUS_OPTIONS = [
  { value: '', label: 'Все статусы' },
  { value: 'SUBMITTED', label: 'Подано' },
  { value: 'IN_PROGRESS', label: 'В работе' },
  { value: 'UNDER_REVIEW', label: 'На рассмотрении' },
  { value: 'AT_RESPONSIBLE', label: 'У ответственного' },
  { value: 'AT_TEACHER', label: 'У преподавателя' },
  { value: 'IN_SYSTEM_UPDATE', label: 'В системе изменения' },
  { value: 'ACCEPTED', label: 'Принято' },
  { value: 'REJECTED', label: 'Отклонено' },
];

const TYPE_OPTIONS = [
  { value: '', label: 'Все типы обращений' },
  { value: 'ABSENCE', label: 'Пропуск занятий' },
  { value: 'DEBT', label: 'Задолженности' },
  { value: 'GRADE_MISMATCH', label: 'Несоответствие оценок' },
  { value: 'THESIS_SUPERVISOR', label: 'Руководитель ВКР' },
  { value: 'INFRASTRUCTURE', label: 'Жалоба на инфраструктуру' },
  { value: 'DOCUMENT_REQUEST', label: 'Запрос документов' },
];

const PROCESSING_STATUSES: ApplicationStatusCode[] = [
  'IN_PROGRESS',
  'UNDER_REVIEW',
  'AT_RESPONSIBLE',
  'AT_TEACHER',
  'IN_SYSTEM_UPDATE',
];

function isOverdue(app: ApplicationListItem): boolean {
  if (!app.due_at || app.status === 'ACCEPTED' || app.status === 'REJECTED') return false;
  return new Date(app.due_at).getTime() < Date.now();
}

export const EmployeeDashboardPage: React.FC = () => {
  const { user } = useAuth();
  const [applications, setApplications] = useState<ApplicationListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [assignedToMe, setAssignedToMe] = useState(false);

  // Настройки сроков рассмотрения по шаблонам
  const [showDeadlines, setShowDeadlines] = useState(false);
  const [deadlines, setDeadlines] = useState<TemplateDeadlineItem[]>([]);
  const [deadlineDrafts, setDeadlineDrafts] = useState<Record<string, number>>({});
  const [savingDeadlineId, setSavingDeadlineId] = useState<string | null>(null);
  const [deadlineMessage, setDeadlineMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    const refresh = () => api
      .getApplications({
        status: statusFilter || undefined,
        type: typeFilter || undefined,
        assigned_to_me: assignedToMe,
        page: 1,
        page_size: 50,
      })
      .then((res) => {
        if (active) { setApplications(res.items); setError(null); }
      })
      .catch(() => {
        if (active) setError('Не удалось загрузить очередь заявок.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    void refresh();
    const timer = window.setInterval(refresh, 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [statusFilter, typeFilter, assignedToMe]);

  useEffect(() => {
    if (!showDeadlines || deadlines.length > 0) return;
    let active = true;
    api
      .getDeadlines()
      .then((items) => {
        if (!active) return;
        setDeadlines(items);
        const drafts: Record<string, number> = {};
        for (const item of items) drafts[item.id] = item.deadline_days;
        setDeadlineDrafts(drafts);
      })
      .catch(() => {
        if (active) setDeadlineMessage('Не удалось загрузить настройки сроков.');
      });
    return () => {
      active = false;
    };
  }, [showDeadlines, deadlines.length]);

  const handleSaveDeadline = async (templateId: string) => {
    const days = Number(deadlineDrafts[templateId]);
    if (!Number.isInteger(days) || days < 1 || days > 365) {
      setDeadlineMessage('Срок должен быть целым числом от 1 до 365 дней.');
      return;
    }
    setSavingDeadlineId(templateId);
    setDeadlineMessage(null);
    try {
      const updated = await api.updateDeadline(templateId, days);
      setDeadlines((prev) => prev.map((item) => (item.id === templateId ? updated : item)));
      setDeadlineMessage(`Срок для «${updated.name}» обновлён: ${updated.deadline_days} дн.`);
    } catch (err) {
      setDeadlineMessage(err instanceof Error ? err.message : 'Не удалось сохранить срок.');
    } finally {
      setSavingDeadlineId(null);
    }
  };

  const metrics = useMemo(() => {
    const submitted = applications.filter((a) => a.status === 'SUBMITTED').length;
    const inWork = applications.filter((a) => PROCESSING_STATUSES.includes(a.status)).length;
    const mine = applications.filter((a) => a.assigned_employee_id === user?.id).length;
    const closed = applications.filter(
      (a) => a.status === 'ACCEPTED' || a.status === 'REJECTED'
    ).length;
    return { submitted, inWork, mine, closed };
  }, [applications, user?.id]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Рабочий кабинет сотрудника</h1>
          <p className="mt-1 text-sm text-slate-500">
            Заявки из доступных вам очередей, регулирование сроков и назначенные обращения.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {user?.is_teacher && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-50 px-3 py-1 text-xs font-semibold text-primary-700">
              <UserCheck className="h-3.5 w-3.5" />
              Преподаватель
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowDeadlines((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <SlidersHorizontal className="h-4 w-4 text-primary-700" />
            {showDeadlines ? 'Скрыть настройки сроков' : 'Настройки сроков заявок'}
          </button>
        </div>
      </div>

      {/* Панель настройки сроков рассмотрения */}
      {showDeadlines && (
        <section className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Сроки рассмотрения по типам заявок (в днях)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Заданный срок автоматически рассчитывается при подаче новых заявлений. Срок
              конкретной заявки можно также изменить внутри её карточки.
            </p>
          </div>

          {deadlineMessage && (
            <div className="rounded-xl bg-primary-50 border border-primary-200 px-4 py-2.5 text-xs text-primary-900">
              {deadlineMessage}
            </div>
          )}

          <div className="divide-y divide-slate-100">
            {deadlines.map((item) => (
              <div
                key={item.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
              >
                <div className="text-sm font-medium text-slate-800">{item.name}</div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={deadlineDrafts[item.id] ?? item.deadline_days}
                    onChange={(e) =>
                      setDeadlineDrafts((prev) => ({
                        ...prev,
                        [item.id]: Number(e.target.value),
                      }))
                    }
                    className="w-20 rounded-xl border border-slate-300 px-3 py-1.5 text-sm text-center"
                  />
                  <span className="text-xs text-slate-500">дн.</span>
                  <button
                    type="button"
                    disabled={savingDeadlineId === item.id}
                    onClick={() => handleSaveDeadline(item.id)}
                    className="inline-flex items-center gap-1 rounded-xl bg-primary-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-800 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingDeadlineId === item.id ? 'Сохранение...' : 'Сохранить'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Статистика очереди */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Новые (Подано)</span>
            <Inbox className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{metrics.submitted}</div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>В работе / обработке</span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{metrics.inWork}</div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Назначены мне</span>
            <UserCheck className="h-4 w-4 text-primary-700" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{metrics.mine}</div>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Завершённые</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{metrics.closed}</div>
        </div>
      </div>

      {/* Фильтры */}
      <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-4 flex flex-col md:flex-row md:items-center gap-3">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-700 bg-white focus:border-primary-600 focus:outline-none"
        >
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-700 bg-white focus:border-primary-600 focus:outline-none"
        >
          {TYPE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <label className="inline-flex items-center gap-2 text-sm text-slate-700 cursor-pointer md:ml-auto">
          <input
            type="checkbox"
            checked={assignedToMe}
            onChange={(e) => setAssignedToMe(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-primary-700 focus:ring-primary-600"
          />
          Только назначенные мне
        </label>
      </div>

      {/* Список заявок */}
      {loading ? (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
          Загрузка очереди заявок...
        </div>
      ) : error ? (
        <div className="rounded-2xl bg-red-50 border border-red-200 p-5 text-sm text-red-700">
          {error}
        </div>
      ) : applications.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
          В доступных вам очередях пока нет заявок по выбранным фильтрам.
        </div>
      ) : (
        <div className="space-y-3">
          {applications.map((app) => {
            const overdue = isOverdue(app);
            return (
              <div
                key={app.id}
                className={`rounded-2xl bg-white border shadow-sm p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 ${
                  app.is_scholarship_holder
                    ? 'border-amber-300 ring-1 ring-amber-200'
                    : overdue
                      ? 'border-red-300'
                      : 'border-slate-200/80'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-xs font-mono text-slate-500">
                      {app.number || app.id.slice(0, 8)}
                    </span>
                    <h3 className="text-sm font-semibold text-slate-900">{app.type_name}</h3>
                    <StatusBadge status={app.status} label={app.status_name} />
                    {app.is_scholarship_holder && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                        <Star className="h-3.5 w-3.5" />
                        Стипендиат · приоритет
                      </span>
                    )}
                    {app.teacher_overdue && (
                      <span className="rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700">
                        Ответ преподавателя просрочен
                      </span>
                    )}
                    {overdue && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Срок истёк
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
                    {app.student_full_name && <span>Студент: {app.student_full_name}</span>}
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5" />
                      {app.submitted_at
                        ? new Date(app.submitted_at).toLocaleString('ru-RU')
                        : 'Не подано'}
                    </span>
                    {app.teacher_due_at && (
                      <span>Ответ преподавателя до {new Date(app.teacher_due_at).toLocaleString('ru-RU')}</span>
                    )}
                    {app.due_at && (
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          overdue ? 'text-red-700' : 'text-slate-600'
                        }`}
                      >
                        <Clock className="h-3.5 w-3.5" />
                        Срок до {new Date(app.due_at).toLocaleDateString('ru-RU')}
                      </span>
                    )}
                    <span>
                      {app.assigned_employee_id === user?.id
                        ? 'Ответственный: вы'
                        : app.assigned_employee_name
                          ? `Ответственный: ${app.assigned_employee_name}`
                          : 'Без исполнителя'}
                    </span>
                  </div>
                </div>

                <Link
                  to={`/employee/applications/${app.id}`}
                  className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-primary-50"
                >
                  Открыть и обработать
                </Link>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
