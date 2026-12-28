import { afterEach, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api } from '../api/client';
import type { NotificationSettings } from '../types/api';
import { TelegramSubscription } from './TelegramSubscription';

afterEach(() => vi.restoreAllMocks());

it('показывает одноразовую ссылку, подтверждение привязки и отключение', async () => {
  const user = userEvent.setup();
  let active = false;
  const url = 'https://t.me/test_bot?start=test';
  vi.spyOn(api, 'getNotificationSettings').mockImplementation(async () =>
    ({ telegram_enabled: active }) as NotificationSettings);
  vi.spyOn(api, 'createTelegramLink').mockResolvedValue({ url, expires_at: new Date(Date.now()+900000).toISOString() });
  vi.spyOn(api, 'disconnectTelegram').mockImplementation(async () => { active = false; });
  render(<TelegramSubscription />);
  await user.click(screen.getByText('Подключить Telegram'));
  expect(await screen.findByRole('link')).toHaveAttribute('href', url);
  active = true;
  fireEvent.focus(window);
  expect(await screen.findByText('Telegram подключён')).toBeInTheDocument();
  expect(screen.queryByRole('link')).toBeNull();
  await user.click(screen.getByText('Отключить Telegram'));
  expect(await screen.findByText('Подключить Telegram')).toBeInTheDocument();
  expect(api.disconnectTelegram).toHaveBeenCalledOnce();
});
