import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Bell,
  CheckCheck,
  FilePlus2,
  FileText,
  GraduationCap,
  Inbox,
  LayoutGrid,
  Lock,
  LogOut,
  ShieldCheck,
  User,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type { NotificationItem } from '../types/api';
import { isProfileComplete } from './ProtectedRoute';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
  locked?: boolean;
}

const CHANNEL_LABELS: Record<string, string> = {
  IN_APP: 'В системе',
  EMAIL: 'Почта',
  TELEGRAM: 'Telegram',
  MAX: 'Max',
};

function getInitials(fullName: string | null, login: string): string {
  if (fullName && fullName.trim()) {
    const parts = fullName.trim().split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  }
  return login.slice(0, 2).toUpperCase();
}

export const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await api.getNotifications(25);
      setNotifications(res.items);
      setUnreadCount(res.unread_count);
    } catch {
      // Игнорируем фоновые ошибки загрузки уведомлений
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    void loadNotifications();
    const timer = window.setInterval(() => {
      void loadNotifications();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [user, loadNotifications]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setNotifOpen(false);
      }
    };
    if (notifOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [notifOpen]);

  if (!user) return null;

  const profileOk = isProfileComplete(user);

  const navItems: NavItem[] =
    user.role === 'STUDENT'
      ? [
          { to: '/student', label: 'Главная', icon: <LayoutGrid className="h-5 w-5" />, end: true },
          {
            to: '/student/applications',
            label: 'Мои заявки',
            icon: <FileText className="h-5 w-5" />,
            locked: !profileOk,
          },
          {
            to: '/student/new',
            label: 'Создать заявку',
            icon: <FilePlus2 className="h-5 w-5" />,
            locked: !profileOk,
          },
          { to: '/profile', label: 'Профиль', icon: <User className="h-5 w-5" /> },
        ]
      : user.role === 'EMPLOYEE'
        ? [
            { to: '/employee', label: 'Очередь заявок', icon: <Inbox className="h-5 w-5" />, end: true },
            { to: '/profile', label: 'Профиль', icon: <User className="h-5 w-5" /> },
          ]
        : [
            { to: '/admin', label: 'Администрирование', icon: <ShieldCheck className="h-5 w-5" />, end: true },
            { to: '/profile', label: 'Профиль', icon: <User className="h-5 w-5" /> },
          ];

  const subtitle =
    user.role === 'STUDENT'
      ? user.student_profile?.group_name || 'Студент'
      : user.role === 'EMPLOYEE'
        ? user.is_teacher
          ? 'Сотрудник / Преподаватель'
          : 'Сотрудник дирекции'
        : 'Администратор';

  const handleLogout = async () => {
    await logout();
    navigate('/', { replace: true });
  };

  const handleOpenNotification = async (item: NotificationItem) => {
    if (!item.is_read) {
      try {
        await api.markNotificationRead(item.id);
        setNotifications((prev) =>
          prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n))
        );
        setUnreadCount((c) => Math.max(0, c - 1));
      } catch {
        // ignore
      }
    }
    setNotifOpen(false);
    if (item.application_id) {
      const base = user.role === 'EMPLOYEE' ? '/employee/applications' : '/student/applications';
      navigate(`${base}/${item.application_id}`);
    }
  };

  const handleReadAll = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      {/* Верхняя панель */}
      <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            to={
              user.role === 'STUDENT'
                ? '/student'
                : user.role === 'EMPLOYEE'
                  ? '/employee'
                  : '/admin'
            }
            className="flex items-center gap-2.5"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-700 text-white">
              <GraduationCap className="h-5 w-5" />
            </span>
            <div className="leading-tight">
              <div className="text-sm font-semibold text-slate-900">Электронная приёмная</div>
              <div className="hidden sm:block text-xs text-slate-500">
                Система студенческих заявок
              </div>
            </div>
          </Link>
        </div>

        <div className="flex items-center gap-3">
          {/* Колокольчик уведомлений */}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => {
                const next = !notifOpen;
                setNotifOpen(next);
                if (next) void loadNotifications();
              }}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
              title="Уведомления"
              aria-label="Уведомления"
            >
              <Bell className="h-5 w-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl border border-slate-200 bg-white shadow-xl z-50 overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <span className="text-sm font-semibold text-slate-900">Уведомления</span>
                  <div className="flex items-center gap-2">
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleReadAll}
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:underline"
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        Прочитать все
                      </button>
                    )}
                    <Link
                      to="/profile"
                      onClick={() => setNotifOpen(false)}
                      className="text-xs text-slate-500 hover:text-slate-800"
                    >
                      Настройки
                    </Link>
                  </div>
                </div>

                <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
                  {notifications.length === 0 ? (
                    <p className="p-6 text-center text-xs text-slate-500">
                      Новых уведомлений пока нет. Подключить Почту, Telegram и Max можно в разделе
                      «Профиль».
                    </p>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => handleOpenNotification(n)}
                        className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors ${
                          !n.is_read ? 'bg-primary-50/40' : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">{n.title}</span>
                          {!n.is_read && (
                            <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary-600" />
                          )}
                        </div>
                        <p className="mt-1 text-xs text-slate-600 leading-relaxed">{n.message}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                          <span>{new Date(n.created_at).toLocaleString('ru-RU')}</span>
                          {n.channels?.map((ch, idx) => (
                            <span
                              key={`${ch.channel}-${idx}`}
                              className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                            >
                              {CHANNEL_LABELS[ch.channel] || ch.channel}
                            </span>
                          ))}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-50 text-xs font-semibold text-primary-700">
              {getInitials(user.full_name, user.login)}
            </div>
            <div className="hidden md:block leading-tight">
              <div className="text-sm font-medium text-slate-900">
                {user.full_name || user.login}
              </div>
              <div className="text-xs text-slate-500">{subtitle}</div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
            title="Выйти"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Выйти</span>
          </button>
        </div>
      </header>

      <div className="flex flex-1">
        {/* Левое боковое меню */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-white border-r border-slate-200 p-4 justify-between">
          <nav className="space-y-1">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.locked ? '/profile?incomplete=1' : item.to}
                end={item.end}
                title={item.locked ? 'Сначала заполните профиль (ФИО и группу)' : undefined}
                className={({ isActive }) =>
                  `flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                    item.locked
                      ? 'text-slate-400 hover:bg-amber-50 hover:text-amber-800'
                      : isActive
                        ? 'bg-primary-50 text-primary-700'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`
                }
              >
                <span className="flex items-center gap-3">
                  {item.icon}
                  <span>{item.label}</span>
                </span>
                {item.locked && <Lock className="h-3.5 w-3.5 text-amber-500" />}
              </NavLink>
            ))}
          </nav>

          <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-500">
            Электронная приёмная студентов
          </div>
        </aside>

        {/* Основной контент */}
        <main className="flex-1 px-4 py-6 pb-24 lg:px-8 lg:py-8 lg:pb-8 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Нижняя мобильная навигация */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 px-2 py-1.5">
        <div className="flex items-center justify-around">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.locked ? '/profile?incomplete=1' : item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex flex-col items-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium ${
                  item.locked
                    ? 'text-slate-400'
                    : isActive
                      ? 'text-primary-700'
                      : 'text-slate-500'
                }`
              }
            >
              {item.icon}
              <span>{item.label}</span>
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
};
