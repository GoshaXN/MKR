import React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  BookOpen,
  CalendarX2,
  FileCheck2,
  FileText,
  GraduationCap,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const TZ_TEMPLATES = [
  {
    title: 'Объяснительная записка о пропуске занятий',
    desc: 'Указание периода, причины отсутствия и прикрепление подтверждающих документов.',
    icon: <CalendarX2 className="h-5 w-5" />,
  },
  {
    title: 'Объяснительная записка об имеющихся задолженностях',
    desc: 'Пояснение причин академических задолженностей и планируемых сроков ликвидации.',
    icon: <FileText className="h-5 w-5" />,
  },
  {
    title: 'Заявление о несоответствии оценок',
    desc: 'Обращение по расхождению оценки в личном кабинете и зачётной книжке.',
    icon: <AlertCircle className="h-5 w-5" />,
  },
  {
    title: 'Заявление о назначении руководителя ВКР',
    desc: 'Выбор желаемых руководителей выпускной квалификационной работы и темы.',
    icon: <BookOpen className="h-5 w-5" />,
  },
  {
    title: 'Жалоба на инфраструктуру',
    desc: 'Сообщение о неисправном оборудовании или объекте в аудиториях и корпусах.',
    icon: <Wrench className="h-5 w-5" />,
  },
  {
    title: 'Запрос документов',
    desc: 'Запрос справок, характеристик и иных документов от дирекции.',
    icon: <FileCheck2 className="h-5 w-5" />,
  },
];

export const PublicHomePage: React.FC = () => {
  const { user } = useAuth();

  const cabinetPath =
    user?.role === 'STUDENT'
      ? '/student'
      : user?.role === 'EMPLOYEE'
        ? '/employee'
        : '/admin';

  return (
    <div className="min-h-screen bg-surface flex flex-col">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary-700 text-white">
              <GraduationCap className="h-5 w-5" />
            </span>
            <span className="font-semibold text-slate-900">
              Электронная приёмная студентов
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            {user ? (
              <Link
                to={cabinetPath}
                className="rounded-xl bg-primary-700 px-4 py-2 text-sm font-medium text-white hover:bg-primary-800 transition-colors"
              >
                Перейти в кабинет
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="rounded-xl px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors"
                >
                  Войти
                </Link>
                <Link
                  to="/register"
                  className="rounded-xl bg-primary-700 px-4 py-2 text-sm font-medium text-white hover:bg-primary-800 transition-colors"
                >
                  Регистрация
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl mx-auto w-full px-4 lg:px-8 py-10 lg:py-14 space-y-10">
        <section className="rounded-2xl bg-primary-700 text-white p-8 lg:p-10 shadow-sm">
          <h1 className="text-2xl lg:text-3xl font-bold tracking-tight">
            Единый сервис подачи студенческих заявлений и обращений
          </h1>
          <p className="mt-3 max-w-2xl text-sm lg:text-base text-primary-100">
            Оформляйте объяснительные, заявления, запросы документов и сообщения об
            инфраструктуре онлайн — статус рассмотрения отображается в личном кабинете.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            {user ? (
              <Link
                to={cabinetPath}
                className="rounded-xl bg-white px-5 py-2.5 text-sm font-semibold text-primary-700 hover:bg-primary-50 transition-colors"
              >
                Открыть личный кабинет
              </Link>
            ) : (
              <>
                <Link
                  to="/register"
                  className="rounded-xl bg-white px-5 py-2.5 text-sm font-semibold text-primary-700 hover:bg-primary-50 transition-colors"
                >
                  Зарегистрироваться как студент
                </Link>
                <Link
                  to="/login"
                  className="rounded-xl border border-white/30 px-5 py-2.5 text-sm font-medium text-white hover:bg-white/10 transition-colors"
                >
                  Войти в систему
                </Link>
              </>
            )}
          </div>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900 mb-4">
            Доступные виды обращений
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {TZ_TEMPLATES.map((tpl) => (
              <div
                key={tpl.title}
                className="rounded-2xl bg-white border border-slate-200/80 p-5 shadow-sm flex items-start gap-4"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-700">
                  {tpl.icon}
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{tpl.title}</h3>
                  <p className="mt-1 text-xs text-slate-500 leading-relaxed">{tpl.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
};
