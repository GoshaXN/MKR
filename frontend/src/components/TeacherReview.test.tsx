import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TeacherReviewPanel } from './TeacherReviewPanel';
import { TeacherDeadline } from './TeacherDeadline';
import type { ApplicationDetail } from '../types/api';
import { api } from '../api/client';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const teachers = [{ id: 't1', full_name: 'Петров П. П.' }];
const item = {
  id: 'a1', status: 'IN_PROGRESS', can_manage: true, assigned_employee_id: 'staff',
  form_data: { teacher_name: 'Петров П. П.' }, teacher_reviews: [],
} as unknown as ApplicationDetail;
const waiting: ApplicationDetail = {
  ...item, can_manage: false, status: 'AT_TEACHER', teacher_overdue: true,
  teacher_reviews: [{
    id: 'review', teacher_id: 't1', teacher_name: 'Петров П. П.',
    sent_at: '2026-01-01T10:00:00Z', due_at: '2026-01-04T10:00:00Z',
    answered_at: null, cancelled_at: null, result: null, overdue_at: '2026-01-04T10:01:00Z',
  }],
};

describe('Передача преподавателю', () => {
  it('сохраняет срок как целое число', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'getTeacherDeadline').mockResolvedValue({ deadline_days: 3 });
    const set = vi.spyOn(api, 'setTeacherDeadline').mockResolvedValue({ deadline_days: 5 });
    render(<TeacherDeadline />);
    const input = await screen.findByDisplayValue('3');
    await user.clear(input);
    await user.type(input, '5');
    await user.click(screen.getByText('Сохранить срок'));
    expect(set).toHaveBeenCalledWith(5);
    expect(await screen.findByText('Срок сохранён.')).toBeInTheDocument();
  });

  it('передаёт идентификатор выбранного преподавателя', async () => {
    const save = vi.spyOn(api, 'updateApplication').mockResolvedValue(waiting);
    const onChange = vi.fn();
    render(<TeacherReviewPanel app={item} userId="staff" teachers={teachers} onChange={onChange} />);
    await userEvent.click(screen.getByText('Передать преподавателю'));
    expect(save).toHaveBeenCalledWith('a1', { status: 'AT_TEACHER', teacher_id: 't1' });
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(waiting));
  });

  it('показывает просрочку и принимает непустой результат от адресата', async () => {
    const user = userEvent.setup();
    const send = vi.spyOn(api, 'replyToTeacherReview').mockResolvedValue(item);
    render(<TeacherReviewPanel app={waiting} userId="t1" teachers={teachers} onChange={vi.fn()} />);
    expect(screen.getByText('Ответ преподавателя просрочен')).toBeInTheDocument();
    const button = screen.getByText('Зафиксировать результат');
    expect(button).toBeDisabled();
    await user.type(screen.getByRole('textbox'), '  Подтверждаю  ');
    await user.click(button);
    expect(send).toHaveBeenCalledWith('a1', 'review', 'Подтверждаю');
  });

  it('ответственный не может подменить ответ зарегистрированного адресата', () => {
    render(<TeacherReviewPanel app={{ ...waiting, can_manage: true }} userId="staff" teachers={teachers} onChange={vi.fn()} />);
    expect(screen.queryByText('Зафиксировать результат')).toBeNull();
    expect(screen.queryByText('Передать преподавателю')).toBeNull();
  });
});
