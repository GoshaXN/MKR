import { afterEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { RegisterPage } from '../RegisterPage';

afterEach(() => vi.unstubAllGlobals());

async function registerWithError(detail: unknown) {
  const response = Response.json({ detail }, { status: 422 });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  const user = userEvent.setup();
  render(<MemoryRouter><RegisterPage /></MemoryRouter>);
  await user.type(screen.getByLabelText(/^логин/i), 'ivanov');
  await user.type(screen.getByLabelText(/^пароль/i), 'Example123');
  await user.type(screen.getByLabelText(/^подтверждение пароля/i), 'Example123');
  await user.click(screen.getByRole('button', { name: /зарегистрироваться/i }));
}

it('показывает сообщение сервера как текст без форматирования HTML', async () => {
  const message = 'Поле <b>логин</b> обязательно';
  await registerWithError(message);
  const error = await screen.findByText(message);
  expect(error.childElementCount).toBe(0);
});

it('для ошибки пароля показывает подсказку без исходных данных', async () => {
  await registerWithError([{ loc: ['body', 'password'], type: 'string_too_long', msg: 'Example123' }]);
  expect(await screen.findByText('Проверьте длину и формат пароля.')).toBeInTheDocument();
  expect(document.body.textContent).not.toContain('Example123');
});
