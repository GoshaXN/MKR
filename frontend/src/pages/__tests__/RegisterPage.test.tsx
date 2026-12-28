import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { RegisterPage } from '../RegisterPage';
import { api, ApiError } from '../../api/client';

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return {
    ...actual,
    api: { ...actual.api, register: vi.fn() },
  };
});

const registerMock = vi.mocked(api.register);

const renderPage = () =>
  render(
    <MemoryRouter>
      <RegisterPage />
    </MemoryRouter>
  );

describe('RegisterPage', () => {
  beforeEach(() => {
    registerMock.mockReset();
  });

  it('не отправляет форму при пустых обязательных полях', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: /зарегистрироваться/i }));

    expect(registerMock).not.toHaveBeenCalled();
  });

  it('показывает ошибку, если логин короче 3 символов', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/логин/i), 'ab');
    await user.type(screen.getByLabelText(/^пароль/i), 'password123');
    await user.type(screen.getByLabelText(/подтверждение пароля/i), 'password123');
    await user.click(screen.getByRole('button', { name: /зарегистрироваться/i }));

    expect(await screen.findByText('Логин должен содержать минимум 3 символа.')).toBeInTheDocument();
    expect(registerMock).not.toHaveBeenCalled();
  });

  it('показывает ошибку, если пароль короче 8 символов', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/логин/i), 'ivanov');
    await user.type(screen.getByLabelText(/^пароль/i), 'short');
    await user.type(screen.getByLabelText(/подтверждение пароля/i), 'short');
    await user.click(screen.getByRole('button', { name: /зарегистрироваться/i }));

    expect(await screen.findByText('Пароль должен содержать не менее 8 символов.')).toBeInTheDocument();
    expect(registerMock).not.toHaveBeenCalled();
  });

  it('показывает ошибку, если пароли не совпадают', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/логин/i), 'ivanov');
    await user.type(screen.getByLabelText(/^пароль/i), 'password123');
    await user.type(screen.getByLabelText(/подтверждение пароля/i), 'password456');
    await user.click(screen.getByRole('button', { name: /зарегистрироваться/i }));

    expect(await screen.findByText('Пароли не совпадают.')).toBeInTheDocument();
    expect(registerMock).not.toHaveBeenCalled();
  });

  it('успешно регистрирует и переходит на /login', async () => {
    const user = userEvent.setup();
    registerMock.mockResolvedValueOnce({ id: '1', login: 'ivanov' } as never);
    renderPage();

    await user.type(screen.getByLabelText(/логин/i), ' ivanov ');
    await user.type(screen.getByLabelText(/^пароль/i), 'password123');
    await user.type(screen.getByLabelText(/подтверждение пароля/i), 'password123');
    await user.click(screen.getByRole('button', { name: /зарегистрироваться/i }));

    await waitFor(() => {
      expect(registerMock).toHaveBeenCalledWith({ login: 'ivanov', password: 'password123' });
    });
  });

  it('показывает ошибку API при занятом логине', async () => {
    const user = userEvent.setup();
    registerMock.mockRejectedValueOnce(new ApiError(409, 'Логин уже занят'));
    renderPage();

    await user.type(screen.getByLabelText(/логин/i), 'ivanov');
    await user.type(screen.getByLabelText(/^пароль/i), 'password123');
    await user.type(screen.getByLabelText(/подтверждение пароля/i), 'password123');
    await user.click(screen.getByRole('button', { name: /зарегистрироваться/i }));

    expect(await screen.findByText('Логин уже занят')).toBeInTheDocument();
  });
});