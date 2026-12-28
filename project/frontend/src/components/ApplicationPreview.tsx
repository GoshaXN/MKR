import React from 'react';
import type { ApplicationDetail, FormSchemaField } from '../types/api';

type Props = {
  templateCode?: string;
  templateName?: string;
  data: Record<string, unknown>;
  app?: ApplicationDetail | null;
  schemaFields?: FormSchemaField[];
  labelMap?: Record<string, string>;
  profile?: Record<string, unknown> | null;
};

const text = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map((v) => text(v)).join('\n');
  return String(value).trim();
};

const orBlank = (value: unknown, width = 28): string => {
  const s = text(value);
  return s || '_'.repeat(width);
};

export const ApplicationPreview: React.FC<Props> = ({
  templateCode,
  templateName,
  data,
  app,
  schemaFields = [],
  labelMap = {},
  profile,
}) => {
  const effectiveProfile = (app?.profile_snapshot || profile || {}) as Record<string, unknown>;
  const form = app?.grade_change_form || null;
  const isGradeMismatch = (app?.type ?? templateCode) === 'GRADE_MISMATCH';

  const pick = (
    formValue: unknown,
    dataKey?: string,
    profileKey?: string
  ): string => {
    const candidates = [
      formValue,
      dataKey ? data[dataKey] : undefined,
      profileKey ? effectiveProfile[profileKey] : undefined,
    ];
    for (const c of candidates) {
      const s = text(c);
      if (s) return s;
    }
    return '';
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Предпросмотр заявления</h2>
        <span className="rounded-full bg-primary-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary-700">
          в реальном времени
        </span>
      </div>

      <div className="rounded-xl border border-slate-300 bg-white p-4 font-serif text-[11px] leading-relaxed text-slate-900">
        {isGradeMismatch ? (
          <>
            <div className="ml-auto mb-4 max-w-[220px] text-right text-[10px] leading-snug">
              <div>Проректору по ОД и ВР ЯГТУ</div>
              <div>Голкиной В.А.</div>
            </div>
            <div className="mb-1 text-center text-[13px] font-bold uppercase tracking-wide">
              Объяснительная записка
            </div>
            <div className="mb-4 text-center text-[9px] text-slate-500">
              {app?.number ? `к заявлению № ${app.number}` : 'к заявлению о несоответствии оценок'}
            </div>

            <div className="space-y-1.5">
              <p>
                Ведомость № <span className="underline decoration-slate-400 underline-offset-2">{orBlank(pick(form?.record_number), 22)}</span>
              </p>
              <p>
                Группа <span className="underline decoration-slate-400 underline-offset-2">{orBlank(pick(form?.group_name, undefined, 'group_name'), 22)}</span>
              </p>
              <p>
                Дисциплина <span className="underline decoration-slate-400 underline-offset-2">{orBlank(pick(form?.discipline, 'discipline'), 30)}</span>
              </p>
              <p>
                Форма контроля <span className="underline decoration-slate-400 underline-offset-2">{orBlank(pick(form?.control_type, 'control_type'), 24)}</span>
              </p>
            </div>

            <div className="mt-3">
              <p className="whitespace-pre-wrap">
                Суть изменений:{' '}
                <span className="underline decoration-slate-400 underline-offset-2">
                  {orBlank(pick(form?.change_summary), 46)}
                </span>
              </p>
            </div>

            <div className="mt-4 space-y-1.5">
              <p>
                Оценка <span className="underline decoration-slate-400 underline-offset-2">{orBlank(pick(form?.grade, 'record_book_grade'), 8)}</span>{' '}
                была получена{' '}
                <span className="underline decoration-slate-400 underline-offset-2">{orBlank(pick(form?.grade_received_details, 'attestation_date'), 28)}</span>
              </p>
              <p className="whitespace-pre-wrap">
                Причина непроставления оценки:{' '}
                <span className="underline decoration-slate-400 underline-offset-2">
                  {orBlank(pick(form?.no_grade_reason, 'problem_description'), 36)}
                </span>
              </p>
            </div>

            <div className="mt-5 rounded border border-slate-400 px-3 py-2">
              Внесены изменения в ведомость №{' '}
              <span className="underline decoration-slate-400 underline-offset-2">{orBlank(pick(form?.record_change_number), 14)}</span>{' '}
              от{' '}
              <span className="underline decoration-slate-400 underline-offset-2">{orBlank(pick(form?.record_change_date), 14)}</span>
            </div>

            <div className="mt-6 space-y-1">
              <p>Преподаватель: ______________________ / ______________________</p>
              <p>
                Дата:{' '}
                <span className="underline decoration-slate-400 underline-offset-2">
                  {orBlank(pick(form?.teacher_signature_date), 18)}
                </span>
              </p>
            </div>

            {app?.scan_confirmed_at && (
              <p className="mt-4 text-[9px] text-emerald-700">
                Скан подписанного заявления подтверждён
                {app.scan_confirmed_by_name ? ` (${app.scan_confirmed_by_name})` : ''}
                {': '}
                {new Date(app.scan_confirmed_at).toLocaleString('ru-RU')}
              </p>
            )}
            <p className="mt-3 text-[9px] text-slate-400">
              Бланк заполняет преподаватель. Поля подчёркнуты для наглядности.
            </p>
          </>
        ) : (
          <>
            <div className="mb-3 text-center text-[13px] font-bold uppercase tracking-wide">
              {app?.type_name || templateName || 'Заявление'}
            </div>
            {effectiveProfile && Object.keys(effectiveProfile).length > 0 && (
              <div className="mb-3 space-y-0.5 border-b border-slate-200 pb-2 text-[10px] text-slate-600">
                {effectiveProfile.full_name ? <div>Заявитель: {text(effectiveProfile.full_name)}</div> : null}
                {effectiveProfile.group_name ? <div>Группа: {text(effectiveProfile.group_name)}</div> : null}
              </div>
            )}
            <div className="space-y-2">
              {schemaFields.length === 0 && Object.keys(data).length === 0 && (
                <p className="text-slate-400">Заполните поля формы — предпросмотр обновится автоматически.</p>
              )}
              {schemaFields.map((f) => (
                <div key={f.name}>
                  <div className="text-[10px] font-semibold text-slate-600">{labelMap[f.name] || f.label || f.name}</div>
                  <div className="whitespace-pre-wrap border-b border-dotted border-slate-300 pb-1">
                    {text(data[f.name]) || '—'}
                  </div>
                </div>
              ))}
              {schemaFields.length === 0 &&
                Object.entries(data).map(([key, value]) => (
                  <div key={key}>
                    <div className="text-[10px] font-semibold text-slate-600">{labelMap[key] || key}</div>
                    <div className="whitespace-pre-wrap border-b border-dotted border-slate-300 pb-1">
                      {text(value) || '—'}
                    </div>
                  </div>
                ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
};
