import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bell, Mail, MessageCircle, Send } from 'lucide-react';
import { api, ApiError } from '../api/client';
import { isProfileComplete } from '../components/ProtectedRoute';
import { useAuth } from '../context/AuthContext';

const ROLE_LABELS: Record<string, string> = {
  STUDENT: 'Студент',
  EMPLOYEE: 'Сотрудник',
  ADMIN: 'Администратор',
};

export const ProfilePage: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const [searchParams] = useSearchParams();
  const redirectedIncomplete = searchParams.get('incomplete') === '1';

  const [fullName, setFullName] = useState(user?.full_name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [groupName, setGroupName] = useState(user?.student_profile?.group_name ?? '');
  const [course, setCourse] = useState(
    user?.student_profile?.course ? String(user.student_profile.course) : ''
  );
  const [programme, setProgramme] = useState(user?.student_profile?.programme ?? '');
  const [department, setDepartment] = useState(user?.student_profile?.department ?? '');

  // Настройки уведомлений (Email, Telegram, Max)
  const [emailEnabled, setEmailEnabled] = useState(user?.notification_settings?.email_enabled ?? false);
  const [telegramEnabled, setTelegramEnabled] = useState(
    user?.notification_settings?.telegram_enabled ?? false
  );
  const [telegramChatId, setTelegramChatId] = useState(
    user?.notification_settings?.telegram_chat_id ?? ''
  );
  const [maxEnabled, setMaxEnabled] = useState(user?.notification_settings?.max_enabled ?? false);
  const [maxContact, setMaxContact] = useState(user?.notification_settings?.max_contact ?? '');

  const [saving, setSaving] = useState(false);
  const [requestingVerification, setRequestingVerification] = useState(false);
  const [savingNotif, setSavingNotif] = useState(false);
  const [testingNotif, setTestingNotif] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notifMessage, setNotifMessage] = useState<string | null>(null);
  const [notifError, setNotifError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setFullName(user.full_name ?? '');
    setEmail(user.email ?? '');
    setGroupName(user.student_profile?.group_name ?? '');
    setCourse(user.student_profile?.course ? String(user.student_profile.course) : '');
    setProgramme(user.student_profile?.programme ?? '');
    setDepartment(user.student_profile?.department ?? '');
    setEmailEnabled(user.notification_settings?.email_enabled ?? false);
    setTelegramEnabled(user.notification_settings?.telegram_enabled ?? false);
    setTelegramChatId(user.notification_settings?.telegram_chat_id ?? '');
    setMaxEnabled(user.notification_settings?.max_enabled ?? false);
    setMaxContact(user.notification_settings?.max_contact ?? '');
  }, [user]);

  if (!user) return null;

  const incomplete = !isProfileComplete(user);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    setSaving(true);

    try {
      await api.updateMe({
        full_name: fullName.trim() || null,
        email: email.trim() || null,
        ...(user.role === 'STUDENT'
          ? {
              group_name: groupName.trim() || null,
              course: course ? Number(course) : null,
              programme: programme.trim() || null,
              department: department.trim() || null,
            }
          : {}),
      });
      await refreshUser();
      setMessage('Профиль успешно обновлён.');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Не удалось сохранить изменения профиля.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRequestEmailVerification = async () => {
    setError(null);
    setMessage(null);
    setRequestingVerification(true);
    try {
      if (email.trim().toLowerCase() !== (user.email ?? '').toLowerCase()) {
        await api.updateMe({ email: email.trim() || null });
        await refreshUser();
      }
      const result = await api.requestEmailVerification();
      setMessage(result.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отправить письмо для подтверждения.');
    } finally {
      setRequestingVerification(false);
    }
  };

  const handleSaveNotifications = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotifMessage(null);
    setNotifError(null);
    setSavingNotif(true);

    try {
      // Если пользователь указал email и включил почту, сохраняем email вместе с настройками
      if (email.trim() !== (user.email ?? '')) {
        await api.updateMe({ email: email.trim() || null });
      }
      await api.updateNotificationSettings({
        email_enabled: emailEnabled,
        telegram_enabled: telegramEnabled,
        telegram_chat_id: telegramChatId.trim() || null,
        max_enabled: maxEnabled,
        max_contact: maxContact.trim() || null,
      });
      await refreshUser();
      setNotifMessage('Настройки уведомлений сохранены.');
    } catch (err) {
      if (err instanceof ApiError) {
        setNotifError(err.message);
      } else {
        setNotifError('Не удалось сохранить настройки уведомлений.');
      }
    } finally {
      setSavingNotif(false);
    }
  };

  const handleTestNotification = async () => {
    setNotifMessage(null);
    setNotifError(null);
    setTestingNotif(true);
    try {
      const res = await api.sendTestNotification();
      const channelNames = res.channels
        .map((c) =>
          c.channel === 'IN_APP'
            ? 'В системе'
            : c.channel === 'EMAIL'
              ? 'Почта'
              : c.channel === 'TELEGRAM'
                ? 'Telegram'
                : c.channel === 'MAX'
                  ? 'Max'
                  : c.channel
        )
        .join(', ');
      setNotifMessage(`Тестовое уведомление отправлено по каналам: ${channelNames}.`);
    } catch (err) {
      setNotifError(err instanceof Error ? err.message : 'Не удалось отправить тестовое уведомление');
    } finally {
      setTestingNotif(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Профиль пользователя</h1>
        <p className="mt-1 text-sm text-slate-500">
          Логин: <span className="font-medium text-slate-700">{user.login}</span> · Роль:{' '}
          <span className="font-medium text-slate-700">
            {ROLE_LABELS[user.role] || user.role}
          </span>
        </p>
      </div>

      {(incomplete || redirectedIncomplete) && user.role === 'STUDENT' && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 px-5 py-4 text-sm text-amber-900">
          <strong>Доступ к заявлениям ограничен.</strong> Чтобы просматривать и подавать
          заявления, заполните обязательные поля профиля: <strong>ФИО</strong> и{' '}
          <strong>учебную группу</strong>, затем нажмите «Сохранить профиль».
        </div>
      )}

      {/* Основные данные профиля */}
      <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-6">
        <h2 className="text-base font-semibold text-slate-900 mb-4">Личные данные</h2>

        {message && (
          <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
            {message}
          </div>
        )}
        {error && (
          <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              ФИО {user.role === 'STUDENT' && '*'}
            </label>
            <input
              type="text"
              required={user.role === 'STUDENT'}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Иванов Иван Иванович"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-100"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">
              Электронная почта (для связи и уведомлений)
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="user@example.edu"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-100"
            />
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
              {user.email_verified ? (
                <span className="font-medium text-emerald-700">✓ Электронная почта подтверждена</span>
              ) : (
                <>
                  <span className="text-amber-700">Электронная почта не подтверждена</span>
                  <button
                    type="button"
                    onClick={handleRequestEmailVerification}
                    disabled={requestingVerification || !email.trim()}
                    className="rounded-lg border border-primary-300 px-3 py-1.5 font-semibold text-primary-700 disabled:opacity-50"
                  >
                    {requestingVerification ? 'Отправка…' : 'Отправить письмо для подтверждения'}
                  </button>
                </>
              )}
            </div>
          </div>

          {user.role === 'STUDENT' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Учебная группа *
                </label>
                <input
                  type="text"
                  required
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="ИВТ-21-1"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-100"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Курс</label>
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={course}
                  onChange={(e) => setCourse(e.target.value)}
                  placeholder="3"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-100"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Направление подготовки / специальность
                </label>
                <input
                  type="text"
                  value={programme}
                  onChange={(e) => setProgramme(e.target.value)}
                  placeholder="Информатика и вычислительная техника"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-100"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Кафедра / образовательное подразделение
                </label>
                <input
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="Кафедра информационных технологий"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-100"
                />
              </div>
            </div>
          )}

          <div className="pt-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-primary-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-60 transition-colors"
            >
              {saving ? 'Сохранение...' : 'Сохранить профиль'}
            </button>
          </div>
        </form>
      </div>

      {/* Система уведомлений: Почта, Telegram, Max */}
      <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-6">
        <div className="flex items-center gap-2 mb-1">
          <Bell className="h-5 w-5 text-primary-700" />
          <h2 className="text-base font-semibold text-slate-900">
            Подключение уведомлений (Почта, Telegram, Max)
          </h2>
        </div>
        <p className="text-xs text-slate-500 mb-4">
          Получайте оповещения о принятии заявки в работу, изменении статуса, сроков и ответах
          сотрудников.
        </p>

        {notifMessage && (
          <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
            {notifMessage}
          </div>
        )}
        {notifError && (
          <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
            {notifError}
          </div>
        )}

        <form onSubmit={handleSaveNotifications} className="space-y-4">
          {/* Почта */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="flex items-center gap-2.5 text-sm font-medium text-slate-800">
                <Mail className="h-4 w-4 text-primary-700" />
                Электронная почта (Email)
              </span>
              <input
                type="checkbox"
                checked={emailEnabled}
                onChange={(e) => setEmailEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-primary-700 focus:ring-primary-600"
              />
            </label>
            <p className="text-xs text-slate-500">
              {email.trim()
                ? `Уведомления будут направляться на ${email.trim()}`
                : 'Укажите адрес электронной почты в блоке «Личные данные» выше.'}
            </p>
          </div>

          {/* Telegram */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="flex items-center gap-2.5 text-sm font-medium text-slate-800">
                <Send className="h-4 w-4 text-sky-600" />
                Telegram
              </span>
              <input
                type="checkbox"
                checked={telegramEnabled}
                onChange={(e) => setTelegramEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-primary-700 focus:ring-primary-600"
              />
            </label>
            <input
              type="text"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
              placeholder="@username или Chat ID в Telegram (например, 123456789)"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-100"
            />
          </div>

          {/* Max */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-2.5">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="flex items-center gap-2.5 text-sm font-medium text-slate-800">
                <MessageCircle className="h-4 w-4 text-violet-600" />
                Мессенджер Max
              </span>
              <input
                type="checkbox"
                checked={maxEnabled}
                onChange={(e) => setMaxEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-primary-700 focus:ring-primary-600"
              />
            </label>
            <input
              type="text"
              value={maxContact}
              onChange={(e) => setMaxContact(e.target.value)}
              placeholder="ID пользователя, @никнейм или телефон в Max"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-100"
            />
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="submit"
              disabled={savingNotif}
              className="rounded-xl bg-primary-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-60 transition-colors"
            >
              {savingNotif ? 'Сохранение...' : 'Сохранить каналы уведомлений'}
            </button>
            <button
              type="button"
              disabled={testingNotif}
              onClick={handleTestNotification}
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors"
            >
              {testingNotif ? 'Отправка...' : 'Отправить тестовое уведомление'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
