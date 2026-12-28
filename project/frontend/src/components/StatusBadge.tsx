import React from 'react';
import type { ApplicationStatusCode } from '../types/api';

const STATUS_STYLES: Record<
  ApplicationStatusCode,
  { bg: string; dot: string; label: string }
> = {
  DRAFT: {
    bg: 'bg-slate-100 text-slate-700',
    dot: 'bg-slate-400',
    label: 'Черновик',
  },
  SUBMITTED: {
    bg: 'bg-blue-50 text-blue-700',
    dot: 'bg-blue-600',
    label: 'Подано',
  },
  IN_PROGRESS: {
    bg: 'bg-indigo-50 text-indigo-700',
    dot: 'bg-indigo-600',
    label: 'В работе',
  },
  UNDER_REVIEW: {
    bg: 'bg-amber-50 text-amber-800',
    dot: 'bg-amber-500',
    label: 'На рассмотрении',
  },
  AT_RESPONSIBLE: {
    bg: 'bg-violet-50 text-violet-700',
    dot: 'bg-violet-600',
    label: 'У ответственного',
  },
  AT_TEACHER: {
    bg: 'bg-orange-50 text-orange-800',
    dot: 'bg-orange-500',
    label: 'У преподавателя',
  },
  IN_SYSTEM_UPDATE: {
    bg: 'bg-cyan-50 text-cyan-800',
    dot: 'bg-cyan-600',
    label: 'В системе изменения',
  },
  ACCEPTED: {
    bg: 'bg-emerald-50 text-emerald-700',
    dot: 'bg-emerald-500',
    label: 'Принято',
  },
  REJECTED: {
    bg: 'bg-red-50 text-red-700',
    dot: 'bg-red-500',
    label: 'Отклонено',
  },
};

export const StatusBadge: React.FC<{
  status: ApplicationStatusCode;
  label?: string;
}> = ({ status, label }) => {
  const cfg = STATUS_STYLES[status] ?? STATUS_STYLES.DRAFT;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${cfg.bg}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} />
      {label || cfg.label}
    </span>
  );
};
