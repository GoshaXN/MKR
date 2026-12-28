import React, { useMemo, useState } from 'react';
import { api } from '../api/client';
import type { ApplicationDetail, GradeChangeFormUpdate } from '../types/api';

type Props = {
  app: ApplicationDetail;
  onChange: (updated: ApplicationDetail) => void;
};

type FieldDef = {
  key: keyof GradeChangeFormUpdate;
  label: string;
  multiline?: boolean;
};

const FIELDS: FieldDef[] = [
  { key: 'record_number', label: 'Ведомость №' },
  { key: 'group_name', label: 'Группа' },
  { key: 'discipline', label: 'Дисциплина' },
  { key: 'control_type', label: 'Форма контроля' },
  { key: 'change_summary', label: 'Суть изменений', multiline: true },
  { key: 'grade', label: 'Оценка' },
  { key: 'grade_received_details', label: 'Оценка была получена (дата / обстоятельства)', multiline: true },
  { key: 'no_grade_reason', label: 'Причина непроставления оценки', multiline: true },
  { key: 'teacher_signature_date', label: 'Дата подписи преподавателя' },
  { key: 'record_change_number', label: 'Внесены изменения в ведомость №' },
  { key: 'record_change_date', label: 'Дата внесения изменений' },
];

const str = (value: unknown) =>
  value === null || value === undefined ? '' : String(value);

export const GradeChangeFormPanel: React.FC<Props> = ({ app, onChange }) => {
  const form = app.grade_change_form;
  const canFill = !!app.can_fill_grade_form;
  const profile = (app.profile_snapshot || {}) as Record<string, unknown>;
  const defaults: GradeChangeFormUpdate = useMemo(
    () => ({
      record_number: form?.record_number ?? app.number ?? '',
      group_name: form?.group_name ?? str(profile.group_name),
      discipline: form?.discipline ?? str(app.form_data?.discipline),
      control_type: form?.control_type ?? str(app.form_data?.control_type),
      change_summary: form?.change_summary ?? '',
      grade: form?.grade ?? str(app.form_data?.record_book_grade),
      grade_received_details:
        form?.grade_received_details ?? str(app.form_data?.attestation_date),
      no_grade_reason: form?.no_grade_reason ?? str(app.form_data?.problem_description),
      teacher_signature_date: form?.teacher_signature_date ?? '',
      record_change_number: form?.record_change_number ?? '',
      record_change_date: form?.record_change_date ?? '',
    }),
    [app, form]
  );
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(FIELDS.map((f) => [f.key, str(defaults[f.key])]))
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  if (!canFill && !form) return null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const payload: GradeChangeFormUpdate = {};
      for (const field of FIELDS) {
        const value = (values[field.key] || '').trim();
        payload[field.key] = value || null;
      }
      const updated = await api.updateGradeChangeForm(app.id, payload);
      onChange(updated);
      setMessage('Бланк «Объяснительная записка» сохранён.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить бланк');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm">
      <div>
        <h2 className="text-base font-semibold text-slate-900">
          Бланк «Объяснительная записка» (изменение оценки)
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Официальный бланк заполняется преподавателем. После заполнения загрузите скан с подписью.
        </p>
      </div>

      {canFill ? (
        <form className="space-y-3" onSubmit={save}>
          {FIELDS.map((field) => (
            <label key={field.key} className="block">
              <span className="mb-1 block text-xs font-medium text-slate-700">{field.label}</span>
              {field.multiline ? (
                <textarea
                  rows={2}
                  maxLength={4000}
                  value={values[field.key] ?? ''}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 p-2.5 text-sm"
                />
              ) : (
                <input
                  type="text"
                  maxLength={255}
                  value={values[field.key] ?? ''}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 p-2.5 text-sm"
                />
              )}
            </label>
          ))}
          {message && <p className="text-sm text-emerald-700">{message}</p>}
          {error && <p className="text-sm text-red-700">{error}</p>}
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-primary-700 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-50"
          >
            {saving ? 'Сохранение…' : 'Сохранить бланк'}
          </button>
        </form>
      ) : (
        form && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-xl bg-slate-50 p-3.5 text-sm sm:grid-cols-2">
            {FIELDS.map((field) => (
              <div key={field.key}>
                <dt className="text-xs text-slate-500">{field.label}</dt>
                <dd className="whitespace-pre-wrap font-medium text-slate-800">
                  {str(form[field.key as keyof typeof form]) || '—'}
                </dd>
              </div>
            ))}
            {form.filled_by_name && (
              <div>
                <dt className="text-xs text-slate-500">Заполнил</dt>
                <dd className="font-medium text-slate-800">{form.filled_by_name}</dd>
              </div>
            )}
          </dl>
        )
      )}
    </section>
  );
};
