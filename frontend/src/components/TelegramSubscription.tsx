import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, Send } from 'lucide-react';
import { api } from '../api/client';

type LinkData = { url: string; expires_at: string };

export function TelegramSubscription({ initial = false }: { initial?: boolean }) {
  const [connected, setConnected] = useState(initial);
  const [link, setLink] = useState<LinkData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (busy) return;
    let active = true;
    const check = async () => {
      try {
        const prefs = await api.getNotificationSettings();
        if (!active) return;
        setConnected(prefs.telegram_enabled);
        if (prefs.telegram_enabled) {
          setLink(null);
          setError('');
        }
      } catch {
        if (active && link) setError('Не удалось проверить подключение. Повторим автоматически.');
      }
    };
    void check();
    window.addEventListener('focus', check);
    const interval = link ? window.setInterval(check, 3000) : undefined;
    const timeout = link ? window.setTimeout(() => {
      setLink(null);
      setError('Срок действия ссылки истёк. Получите новую ссылку.');
    }, Math.max(0, Date.parse(link.expires_at) - Date.now())) : undefined;
    return () => {
      active = false;
      window.removeEventListener('focus', check);
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [busy, link]);

  async function change(disconnect: boolean) {
    setBusy(true);
    setError('');
    try {
      if (disconnect) {
        await api.disconnectTelegram();
        setConnected(false);
        setLink(null);
      } else {
        setLink(await api.createTelegramLink());
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось изменить подключение.');
    } finally {
      setBusy(false);
    }
  }

  const button = 'inline-flex items-center gap-2 rounded-xl bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-60';
  return (
    <section aria-label="Уведомления в Telegram" className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm text-slate-700">
      <div className="flex items-start gap-3">
        {connected
          ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-700" />
          : <Send className="h-5 w-5 shrink-0 text-sky-700" />}
        <div className="space-y-2">
          <h2 aria-live="polite" className="font-semibold text-slate-900">
            {connected ? 'Telegram подключён' : 'Уведомления в Telegram'}
          </h2>
          {connected ? (
            <>
              <p>Бот сообщит об изменениях всех ваших поданных заявок.</p>
              <button type="button" className="text-sm font-medium text-sky-800 underline" disabled={busy}
                onClick={() => void change(true)}>Отключить Telegram</button>
            </>
          ) : link ? (
            <>
              <p>В личном чате с ботом нажмите «Запустить» (Start). Эта ссылка действует 15 минут. Не пересылайте её другим людям.</p>
              <div className="flex flex-wrap items-center gap-4">
                <a className={button} href={link.url} target="_blank" rel="noopener noreferrer">
                  Открыть Telegram <ExternalLink className="h-4 w-4" />
                </a>
                <button type="button" disabled={busy} className="text-sky-800 underline" onClick={() => void change(false)}>Новая ссылка</button>
                <button type="button" disabled={busy} onClick={() => void change(true)}>Отменить</button>
              </div>
            </>
          ) : (
            <>
              <p>Бот сообщит о новых ответах, изменениях статуса и срока, обновлении бланка и подтверждении скана по вашим заявкам.</p>
              <button type="button" className={button} disabled={busy} onClick={() => void change(false)}>
                {busy ? 'Подождите…' : 'Подключить Telegram'}
              </button>
            </>
          )}
          {error && <p role="alert" className="text-red-800">{error}</p>}
        </div>
      </div>
    </section>
  );
}
