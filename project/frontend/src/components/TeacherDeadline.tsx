import React, { useEffect, useState } from 'react';
import { api } from '../api/client';

export function TeacherDeadline() {
  const [days, setDays] = useState('');
  const [saved, setSaved] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    let live = true;
    api.getTeacherDeadline().then(({ deadline_days }) => {
      if (live) {
        setDays(String(deadline_days));
        setSaved(deadline_days);
      }
    }).catch(() => { if (live) setError('Не удалось получить срок. Обновите страницу.'); });
    return () => { live = false; };
  }, []);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api.setTeacherDeadline(Number(days));
      setSaved(result.deadline_days);
      setMessage('Срок сохранён.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить срок');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold">Срок ответа преподавателя</h2>
      <p className="text-sm text-slate-600">
        Отсчёт начинается при передаче заявки. Изменения действуют только для новых передач.
      </p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label>Срок в сутках
          <input type="number" min={1} max={365} step={1} required value={days}
            disabled={busy || saved === undefined}
            onChange={(e) => { setDays(e.target.value); setMessage(''); }}
            className="ml-3 w-24 rounded-xl border border-slate-300 p-2" />
        </label>
        <button disabled={busy || saved === undefined || Number(days) === saved}
          className="rounded-xl bg-primary-700 px-4 py-2 font-semibold text-white disabled:opacity-50">
          Сохранить срок
        </button>
        <span role="status" className="text-emerald-700">{message}</span>
        {error && <span role="alert" className="text-red-700">{error}</span>}
      </div>
    </form>
  );
}
