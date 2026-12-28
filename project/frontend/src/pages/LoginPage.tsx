import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { GraduationCap } from 'lucide-react';
import { ApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as { from?: string; registered?: boolean } | null;

  const [loginValue, setLoginValue] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!loginValue.trim() || !password) {
      setError('Введите логин и пароль');
      return;
    }

    setSubmitting(true);
    try {
      const user = await login({ login: loginValue.trim(), password });
      if (state?.from) {
        navigate(state.from, { replace: true });
        return;
      }
      if (user.role === 'STUDENT') {
        navigate('/student', { replace: true });
      } else if (user.role === 'EMPLOYEE') {
        navigate('/employee', { replace: true });
      } else {
        navigate('/admin', { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Не удалось войти');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-surface flex flex-col justify-center px-4 py-10">
      <div className="max-w-md w-full mx-auto">
        <div className="flex flex-col items-center text-center mb-6">
          <Link
            to="/"
            className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-700 text-white shadow-sm mb-3"
          >
            <GraduationCap className="h-6 w-6" />
          </Link>
          <h1 className="text-2xl font-bold text-slate-900">Вход в систему</h1>
          <p className="mt-1 text-sm text-slate-500">
            Электронная приёмная студентов
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-slate-200/80 shadow-sm p-6 sm:p-8">
          {state?.registered && (
            <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
              Регистрация завершена. Войдите с указанным логином и паролем.
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="login"
                className="block text-sm font-medium text-slate-700 mb-1.5"
              >
                Логин
              </label>
              <input
                id="login"
                type="text"
                autoComplete="username"
                value={loginValue}
                onChange={(e) => setLoginValue(e.target.value)}
                placeholder="Введите логин"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-100"
                required
              />
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-sm font-medium text-slate-700 mb-1.5"
              >
                Пароль
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Введите пароль"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-100"
                required
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-primary-700 py-2.5 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-60 transition-colors"
            >
              {submitting ? 'Выполняется вход...' : 'Войти'}
            </button>
          </form>

          <div className="mt-6 text-center text-sm text-slate-500">
            Нет учётной записи студента?{' '}
            <Link to="/register" className="font-medium text-primary-700 hover:underline">
              Зарегистрироваться
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};
