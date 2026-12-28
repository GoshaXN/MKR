import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { LoginPage } from '../LoginPage';
import { ApiError } from '../../api/client';

const loginMock = vi.fn();

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ login: loginMock }),
}));

const renderPage = () =>
  render(
    <MemoryRouter>
      <LoginPage />
    </MemoryRouter>
  );

describe('LoginPage', () => {
  beforeEach(() => {
    loginMock.mockReset();
  });

  it('не отправляет форму при пустых полях (HTML5 required блокирует submit)', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /войти/i }));

    expect(loginMock).not.toHaveBeenCalled();
  });

  it('не отправляет форму, если заполнен только логин', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText('Логин'), 'ivanov');
    await user.click(screen.getByRole('button', { name: /войти/i }));

    expect(loginMock).not.toHaveBeenCalled();
  });

  it('показывает JS-ошибку «Введите логин и пароль», если снять HTML5 required', async () => {
    const user = userEvent.setup();
    renderPage();

    // Снимаем required, чтобы дойти до JS-валидации в handleSubmit
    screen.getByLabelText('Логин').removeAttribute('required');
    screen.getByLabelText('Пароль').removeAttribute('required');

    await user.click(screen.getByRole('button', { name: /войти/i }));

    expect(await screen.findByText('Введите логин и пароль')).toBeInTheDocument();
    expect(loginMock).not.toHaveBeenCalled();
  });

  it('показывает сообщение об ошибке от API', async () => {
    const user = userEvent.setup();
    loginMock.mockRejectedValueOnce(new ApiError(401, 'Неверный логин или пароль'));
    renderPage();

    await user.type(screen.getByLabelText('Логин'), 'ivanov');
    await user.type(screen.getByLabelText('Пароль'), 'wrongpass');
    await user.click(screen.getByRole('button', { name: /войти/i }));

    expect(await screen.findByText('Неверный логин или пароль')).toBeInTheDocument();
  });

  it('успешно вызывает login с обрезанным логином', async () => {
    const user = userEvent.setup();
    loginMock.mockResolvedValueOnce({ id: '1', login: 'ivanov', role: 'STUDENT' });
    renderPage();

    await user.type(screen.getByLabelText('Логин'), ' ivanov ');
    await user.type(screen.getByLabelText('Пароль'), 'password123');
    await user.click(screen.getByRole('button', { name: /войти/i }));

    await waitFor(() => {
      expect(loginMock).toHaveBeenCalledWith({ login: 'ivanov', password: 'password123' });
    });
  });

  it('блокирует кнопку во время отправки', async () => {
    const user = userEvent.setup();
    loginMock.mockImplementation(() => new Promise(() => {}));
    renderPage();

    await user.type(screen.getByLabelText('Логин'), 'ivanov');
    await user.type(screen.getByLabelText('Пароль'), 'password123');
    await user.click(screen.getByRole('button', { name: /войти/i }));

    expect(screen.getByRole('button', { name: /выполняется вход/i })).toBeDisabled();
  });
});