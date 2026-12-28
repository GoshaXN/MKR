import React, { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { ApplicationDetail, TeacherListItem } from '../types/api';

type Props = {
  app: ApplicationDetail;
  userId: string;
  teachers: TeacherListItem[];
  onChange: (value: ApplicationDetail) => void;
};

const date = (value: string) => new Date(value).toLocaleString('ru-RU');
const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

export function TeacherReviewPanel({ app, userId, teachers, onChange }: Props) {
  const suggested = String(app.form_data.teacher_name || '');
  const [selected, setSelected] = useState('');
  const [name, setName] = useState(suggested);
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const history = app.teacher_reviews ?? [];
  const active = history.find((r) => !r.cancelled_at && !r.answered_at);
  const canSend = app.can_manage && !active && !['ACCEPTED', 'REJECTED'].includes(app.status);
  const canAnswer = active && (active.teacher_id ?? app.assigned_employee_id) === userId;

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, [active]);

  useEffect(() => {
    const matches = teachers.filter((t) => suggested && normalize(t.full_name || '') === normalize(suggested));
    if (matches.length === 1) setSelected(matches[0].id);
  }, [teachers, suggested]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const updated = active
        ? await api.replyToTeacherReview(app.id, active.id, result.trim())
        : await api.updateApplication(app.id, {
            status: 'AT_TEACHER',
            ...(selected === 'external' ? { teacher_name: name.trim() } : { teacher_id: selected }),
          });
      setResult('');
      setNow(Date.now());
      onChange(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить данные');
    } finally {
      setBusy(false);
    }
  }

  if (!canSend && !history.length) return null;
  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm">
      <h2 className="text-base font-semibold">Рассмотрение преподавателем</h2>
      {canSend && (
        <form className="space-y-3" onSubmit={submit}>
          <label className="block font-medium">Преподаватель
            <select className="mt-1 w-full rounded-xl border border-slate-300 bg-white p-3" required
              value={selected} onChange={(e) => setSelected(e.target.value)}>
              <option value="">Выберите получателя</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>{t.full_name || 'Без ФИО'} · {t.id.slice(0, 8)}</option>
              ))}
              <option value="external">Нет в списке</option>
            </select>
          </label>
          {selected === 'external' && (
            <label className="block">ФИО преподавателя
              <input className="mt-1 w-full rounded-xl border border-slate-300 p-3" required
                maxLength={255} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          <p className="text-xs text-slate-600">
            При передаче начнётся отсчёт срока. Если система не найдёт активную учётную запись,
            свяжитесь с преподавателем самостоятельно и внесите его ответ здесь.
          </p>
          <button disabled={busy || !selected || (selected === 'external' && !name.trim())}
            className="rounded-xl bg-primary-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
            Передать преподавателю
          </button>
        </form>
      )}
      {history.map((r) => (
        <div key={r.id} className="space-y-1 rounded-xl bg-slate-50 p-3">
          <p className="font-semibold">{r.teacher_name}</p>
          <p>Передано {date(r.sent_at)}. Ответ до {date(r.due_at)}.</p>
          {active?.id === r.id && (
            <>
              <p>{r.teacher_id ? 'Уведомление отправлено в системе.' : 'Нет учётной записи. Свяжитесь с преподавателем самостоятельно.'}</p>
              {(app.teacher_overdue || now > Date.parse(r.due_at)) && (
                <p className="font-semibold text-red-700">Ответ преподавателя просрочен</p>
              )}
            </>
          )}
          {r.cancelled_at && <p>Запрос снят {date(r.cancelled_at)}.</p>}
          {r.answered_at && <p className="whitespace-pre-wrap break-words">Ответ от {date(r.answered_at)}{r.overdue_at ? ' (с опозданием)' : ''} — {r.result}</p>}
        </div>
      ))}
      {canAnswer && (
        <form onSubmit={submit} className="space-y-2">
          <label className="block font-medium">Результат рассмотрения для дирекции
            <textarea required maxLength={4000} value={result} rows={3}
              onChange={(e) => setResult(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 p-3" />
          </label>
          <button disabled={busy || !result.trim()}
            className="rounded-xl bg-primary-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
            Зафиксировать результат
          </button>
        </form>
      )}
      {error && <p role="alert" className="text-red-700">{error}</p>}
    </section>
  );
}
