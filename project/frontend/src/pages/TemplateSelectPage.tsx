import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarX2,
  Clock,
  FileCheck2,
  FileText,
  Wrench,
} from 'lucide-react';
import { api } from '../api/client';
import type { TemplateCode, TemplateListItem } from '../types/api';

const TEMPLATE_META: Record<
  TemplateCode,
  { shortName: string; description: string; icon: React.ReactNode }
> = {
  DEBT: {
    shortName: 'Академические задолженности',
    description: 'Пояснение по академическим задолженностям',
    icon: <FileText className="h-5 w-5" />,
  },
  ABSENCE: {
    shortName: 'Пропуск занятий',
    description: 'Указать причину, преподавателя и период пропуска, приложить подтверждение',
    icon: <CalendarX2 className="h-5 w-5" />,
  },
  GRADE_MISMATCH: {
    shortName: 'Несоответствие оценок',
    description: 'Расхождение оценок в личном кабинете и зачётной книжке',
    icon: <AlertCircle className="h-5 w-5" />,
  },
  THESIS_SUPERVISOR: {
    shortName: 'Руководитель ВКР',
    description: 'Выбор научного руководителя и предварительной темы ВКР',
    icon: <BookOpen className="h-5 w-5" />,
  },
  INFRASTRUCTURE: {
    shortName: 'Жалоба на инфраструктуру',
    description: 'Сообщить о неисправном оборудовании или объекте в аудитории',
    icon: <Wrench className="h-5 w-5" />,
  },
  DOCUMENT_REQUEST: {
    shortName: 'Запрос документов',
    description: 'Запросить справку, характеристику или иной документ',
    icon: <FileCheck2 className="h-5 w-5" />,
  },
};

export const TemplateSelectPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedType = (searchParams.get('type') || '').toUpperCase();
  const [templates, setTemplates] = useState<TemplateListItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .getTemplates(1, 20)
      .then((res) => {
        if (active) setTemplates(res.items);
      })
      .catch(() => {
        if (active) setTemplates([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const visibleTemplates = requestedType
    ? templates.filter((tpl) => tpl.code === requestedType)
    : templates;

  const requestedTypeLabel =
    TEMPLATE_META[requestedType as TemplateCode]?.shortName || requestedType;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/student"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 mb-3"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          На главную
        </Link>
        <div className="text-xs font-semibold text-primary-700">Шаг 1 из 2 · Выбор шаблона</div>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Создать заявку</h1>
        <p className="mt-1 text-sm text-slate-500">
          Выберите тип обращения — на следующем шаге откроется форма заявки.
        </p>
      </div>

      {!loading && requestedType && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-100 px-4 py-2.5 text-xs text-slate-600">
          <span>Показан только выбранный тип: {requestedTypeLabel}</span>
          <Link to="/student/new" className="font-semibold text-primary-700 hover:underline">
            Показать все типы
          </Link>
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
          Загрузка шаблонов...
        </div>
      ) : visibleTemplates.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-center text-sm text-slate-500">
          Подходящих шаблонов не найдено.{' '}
          <Link to="/student/new" className="font-medium text-primary-700 hover:underline">
            Показать все типы
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visibleTemplates.map((tpl) => {
            const meta = TEMPLATE_META[tpl.code] || {
              shortName: tpl.name,
              description: 'Шаблон обращения',
              icon: <FileText className="h-5 w-5" />,
            };
            return (
              <div
                key={tpl.id}
                className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-5 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start gap-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-700">
                    {meta.icon}
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">{tpl.name}</h2>
                    <p className="mt-1 text-xs text-slate-500">{meta.description}</p>
                    <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                      <Clock className="h-3 w-3" />
                      Срок рассмотрения: {tpl.deadline_days} дн.
                    </p>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => navigate(`/student/new?template=${tpl.id}`)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 hover:bg-primary-700 hover:text-white px-4 py-2 text-xs font-semibold text-slate-700 transition-colors"
                  >
                    Выбрать
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
