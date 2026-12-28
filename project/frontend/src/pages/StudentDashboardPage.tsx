import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  FolderOpen,
  Lock,
  Plus,
  Star,
} from 'lucide-react';
import { api } from '../api/client';
import { isProfileComplete } from '../components/ProtectedRoute';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import type { ApplicationListItem, ApplicationStatusCode } from '../types/api';

const QUICK_TZ_LINKS = [
  { code: 'ABSENCE', label: 'Пропуск занятий' },
  { code: 'DEBT', label: 'Академические задолженности' },
  { code: 'GRADE_MISMATCH', label: 'Несоответствие оценок' },
  { code: 'DOCUMENT_REQUEST', label: 'Запрос документов' },
];

const IN_WORK_STATUSES: ApplicationStatusCode[] = [
  'IN_PROGRESS',
  'UNDER_REVIEW',
  'AT_RESPONSIBLE',
  'AT_TEACHER',
  'IN_SYSTEM_UPDATE',
];

function formatDate(iso: string | null): string {
  if (!iso) return 'Черновик';
  const d = new Date(iso);
  return d.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export const StudentDashboardPage: React.FC = () => {
  const { user } = useAuth();
  const [applications, setApplications] = useState<ApplicationListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const profileComplete = user ? isProfileComplete(user) : false;

  useEffect(() => {
    if (!profileComplete) {
      setLoading(false);
      setApplications([]);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getApplications({ page: 1, page_size: 50 })
      .then((res) => {
        if (active) setApplications(res.items);
      })
      .catch(() => {
        if (active) setError('Не удалось загрузить список заявок.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [profileComplete]);

  const stats = useMemo(() => {
    const activeCount = applications.filter(
      (a) => a.status === 'SUBMITTED' || IN_WORK_STATUSES.includes(a.status)
    ).length;
    const reviewCount = applications.filter((a) => IN_WORK_STATUSES.includes(a.status)).length;
    const finishedCount = applications.filter(
      (a) => a.status === 'ACCEPTED' || a.status === 'REJECTED'
    ).length;
    return { activeCount, reviewCount, finishedCount };
  }, [applications]);

  const firstName = user?.full_name?.trim().split(/\s+/)[1] || user?.full_name || user?.login || '';

  return (
    <div className="space-y-6">
      {/* Приветственный блок */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Личный кабинет студента</h1>
        <p className="mt-1 text-sm text-slate-500">
          Здравствуйте{firstName ? `, ${firstName}` : ''}! Здесь собраны ваши заявки и их
          текущие статусы.
        </p>
      </div>

      {!profileComplete ? (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 p-6 space-y-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
              <Lock className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-amber-950">
                Доступ к заявлениям ограничен
              </h2>
              <p className="mt-1 text-sm text-amber-900">
                Для создания и просмотра заявлений необходимо заполнить профиль: указать{' '}
                <strong>ФИО</strong> и <strong>учебную группу</strong>.
              </p>
            </div>
          </div>
          <div>
            <Link
              to="/profile?incomplete=1"
              className="inline-flex items-center gap-2 rounded-xl bg-amber-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-amber-800 transition-colors"
            >
              Перейти к заполнению профиля
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      ) : (
        <>
          {/* Карточки статистики */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5 flex items-start justify-between">
              <div>
                <div className="text-xs font-medium text-slate-500">Активные заявки</div>
                <div className="mt-2 text-3xl font-bold text-slate-900">{stats.activeCount}</div>
                <div className="mt-1 text-xs text-slate-500">Поданы или в работе</div>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                <FolderOpen className="h-5 w-5" />
              </span>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5 flex items-start justify-between">
              <div>
                <div className="text-xs font-medium text-slate-500">В обработке</div>
                <div className="mt-2 text-3xl font-bold text-slate-900">{stats.reviewCount}</div>
                <div className="mt-1 text-xs text-slate-500">В работе, у преподавателя и др.</div>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                <Clock className="h-5 w-5" />
              </span>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5 flex items-start justify-between">
              <div>
                <div className="text-xs font-medium text-slate-500">Завершённые</div>
                <div className="mt-2 text-3xl font-bold text-slate-900">{stats.finishedCount}</div>
                <div className="mt-1 text-xs text-slate-500">Принятые и отклонённые</div>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="h-5 w-5" />
              </span>
            </div>
          </div>

          {/* Блок быстрых действий */}
          <section>
            <h2 className="text-sm font-semibold text-slate-900 mb-3">Быстрые действия</h2>
            <div className="rounded-2xl bg-primary-700 text-white p-6 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-5">
              <div className="space-y-3">
                <div>
                  <h3 className="text-lg font-semibold">Нужно подать заявление или обращение?</h3>
                  <p className="mt-1 text-sm text-primary-100">
                    Оформите заявку онлайн — её статус и ответ дирекции будут доступны в личном
                    кабинете и в уведомлениях.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {QUICK_TZ_LINKS.map((item) => (
                    <Link
                      key={item.code}
                      to={`/student/new?type=${item.code}`}
                      className="rounded-full bg-white/15 hover:bg-white/25 px-3 py-1 text-xs font-medium text-white transition-colors"
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              </div>

              <Link
                to="/student/new"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-primary-700 hover:bg-primary-50 transition-colors shrink-0"
              >
                <Plus className="h-4 w-4" />
                Создать заявку
              </Link>
            </div>
          </section>

          {/* Последние заявки */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900">Мои заявки</h2>
              <Link
                to="/student/applications"
                className="text-xs font-medium text-primary-700 hover:underline"
              >
                Все заявки
              </Link>
            </div>

            {loading ? (
              <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
                Загрузка заявок...
              </div>
            ) : error ? (
              <div className="rounded-2xl bg-red-50 border border-red-200 p-5 text-sm text-red-700">
                {error}
              </div>
            ) : applications.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center">
                <p className="text-sm text-slate-600">У вас пока нет поданных заявок.</p>
                <Link
                  to="/student/new"
                  className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-primary-700 hover:underline"
                >
                  Выбрать шаблон и создать первую заявку
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            ) : (
              <div className="space-y-3">
                {applications.map((app) => (
                  <div
                    key={app.id}
                    className={`rounded-2xl bg-white border shadow-sm p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 ${
                      app.is_scholarship_holder
                        ? 'border-amber-300 ring-1 ring-amber-200'
                        : 'border-slate-200/80'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h3 className="text-sm font-semibold text-slate-900">{app.type_name}</h3>
                        <StatusBadge status={app.status} label={app.status_name} />
                        {app.is_scholarship_holder && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                            <Star className="h-3.5 w-3.5" />
                            Стипендиат · приоритет
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
                        <span>{app.number ? app.number : 'Номер не присвоен'}</span>
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5" />
                          {formatDate(app.submitted_at || app.created_at)}
                        </span>
                        {app.due_at && (
                          <span className="inline-flex items-center gap-1 text-slate-600">
                            <Clock className="h-3.5 w-3.5" />
                            Срок до {formatDate(app.due_at)}
                          </span>
                        )}
                      </div>
                      {app.status === 'IN_PROGRESS' && (
                        <p className="text-xs font-medium text-indigo-700">
                          Заявка в работе
                          {app.assigned_employee_name
                            ? ` · сотрудник: ${app.assigned_employee_name}`
                            : ''}
                        </p>
                      )}
                    </div>

                    <Link
                      to={`/student/applications/${app.id}`}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-primary-50"
                    >
                      Открыть заявку <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
