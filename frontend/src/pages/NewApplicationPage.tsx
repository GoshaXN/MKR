import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApplicationFormPage } from './ApplicationFormPage';
import { TemplateSelectPage } from './TemplateSelectPage';

/**
 * Маршрут /student/new обслуживает два шага:
 * - без параметра ?template= показывает список шаблонов;
 * - с параметром ?template=<id> открывает форму выбранного шаблона.
 */
export const NewApplicationPage: React.FC = () => {
  const [params] = useSearchParams();
  if (params.get('template')) {
    return <ApplicationFormPage />;
  }
  return <TemplateSelectPage />;
};
