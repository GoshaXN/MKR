import { TelegramSubscription } from '../components/TelegramSubscription';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Calendar,
  Clock,
  Eye,
  FileText,
  History,
  Paperclip,
  PhoneCall,
  Plus,
  RotateCcw,
  Save,
  Star,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { TeacherReviewPanel } from '../components/TeacherReviewPanel';
import { ApplicationPreview } from '../components/ApplicationPreview';
import { GradeChangeFormPanel } from '../components/GradeChangeFormPanel';
import { api } from '../api/client';
import { allowedExtensions, DOCX, formatDocument, previewType } from '../attachmentPreview';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import type {
  ApplicationDetail,
  ApplicationFile,
  ApplicationStatusCode,
  ContactMethod,
  FormSchemaField,
  TeacherListItem,
  TemplateDetail,
} from '../types/api';

type Preview = { url?: string; media: string; name: string; html?: string };

const MAX_FILE_SIZE = 3 * 1024 * 1024;

const FIELD_LABELS_RU: Record<string, string> = {
  mode: 'Режим подачи',
  reason: 'Причина',
  teacher_name: 'Преподаватель (ФИО)',
  explanation: 'Пояснение обстоятельств',
  date_from: 'Дата начала отсутствия',
  date_to: 'Дата окончания отсутствия',
  missed_classes: 'Пропущенные занятия',
  debts: 'Список задолженностей',
  actions_taken: 'Предпринятые действия',
  comment: 'Комментарий для дирекции',
  discipline: 'Дисциплина',
  semester: 'Семестр',
  academic_period: 'Учебный период',
  control_type: 'Вид контроля',
  portal_grade: 'Оценка в личном кабинете',
  record_book_grade: 'Оценка в зачётной книжке',
  expected_grade: 'Оценка в зачётной книжке',
  attestation_date: 'Дата проведения аттестации',
  problem_description: 'Описание проблемы',
  thesis_topic: 'Тема ВКР',
  programme: 'Направление подготовки / специальность',
  department: 'Кафедра / образовательное подразделение',
  justification: 'Обоснование выбора руководителя или темы',
  building: 'Корпус',
  location: 'Точное место (аудитория)',
  category: 'Категория объекта',
  object_name: 'Объект',
  description: 'Описание неисправности',
  inventory_number: 'Инвентарный номер',
  document_kind: 'Вид документа',
  purpose: 'Назначение / куда требуется',
};

const PROFILE_LABELS_RU: Record<string, string> = {
  full_name: 'ФИО студента',
  group_name: 'Учебная группа',
  course: 'Курс',
  programme: 'Направление подготовки',
  department: 'Кафедра / подразделение',
  email: 'Электронная почта',
};

const ENUM_VALUE_LABELS_RU: Record<string, string> = {
  FACTUAL: 'По факту пропуска',
  ADVANCE_NOTICE: 'Предварительное уведомление',
};

const PROCESSING_STATUS_BUTTONS: Array<{ code: ApplicationStatusCode; label: string }> = [
  { code: 'IN_PROGRESS', label: 'В работе' },
  { code: 'UNDER_REVIEW', label: 'На рассмотрении' },
  { code: 'AT_RESPONSIBLE', label: 'У ответственного' },
  { code: 'IN_SYSTEM_UPDATE', label: 'В системе изменения' },
];

const CONTACT_METHOD_OPTIONS: Array<{ value: ContactMethod; label: string }> = [
  { value: 'EMAIL', label: 'Электронная почта' },
  { value: 'PHONE', label: 'Телефонный звонок' },
  { value: 'TELEGRAM', label: 'Telegram' },
  { value: 'MAX', label: 'Мессенджер Max' },
  { value: 'IN_PERSON', label: 'Личная встреча' },
  { value: 'CORPORATE_CHAT', label: 'Корпоративный мессенджер' },
  { value: 'OTHER', label: 'Другой способ' },
];

const CONTACT_METHOD_LABELS: Record<string, string> = Object.fromEntries(
  CONTACT_METHOD_OPTIONS.map((o) => [o.value, o.label])
);

function formatEnumValue(value: unknown): string {
  if (Array.isArray(value)) {
    return value.map((v) => formatEnumValue(v)).join(', ');
  }
  if (value === null || value === undefined || value === '') return '—';
  const str = String(value);
  return ENUM_VALUE_LABELS_RU[str] ?? str;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
}

function validateFile(file: File): string | null {
  if (file.size > MAX_FILE_SIZE) return `Файл «${file.name}» больше 3 МБ`;
  if (!file.size) return 'Файл пустой';
  if (!allowedExtensions.includes(fileExtension(file.name))) {
    return `Формат файла «${file.name}» не поддерживается (PDF, JPG, PNG, DOCX, TXT)`;
  }
  return null;
}

async function docxToHtml(source: Blob): Promise<string> {
  const { default: mammoth } = await import('mammoth/mammoth.browser');
  const result = await mammoth.convertToHtml({ arrayBuffer: await source.arrayBuffer() });
  return formatDocument(result.value);
}

function isoToDateInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export const ApplicationFormPage: React.FC = () => {
  const { id } = useParams();
  const location = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const templateId = params.get('template');

  const [template, setTemplate] = useState<TemplateDetail | null>(null);
  const [app, setApp] = useState<ApplicationDetail | null>(null);
  const [teachers, setTeachers] = useState<TeacherListItem[]>([]);
  const [data, setData] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');

  // Обработка сотрудником
  const [decision, setDecision] = useState('');
  const [dueDateInput, setDueDateInput] = useState('');
  const [savingDeadline, setSavingDeadline] = useState(false);

  // Фиксация связи с преподавателем
  const [contactTeacherName, setContactTeacherName] = useState('');
  const [contactMethod, setContactMethod] = useState<ContactMethod>('EMAIL');
  const [contactDetails, setContactDetails] = useState('');
  const [contactSummary, setContactSummary] = useState('');
  const [savingContact, setSavingContact] = useState(false);

  // Студент
  const [pepConfirmed, setPepConfirmed] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [scanUploading, setScanUploading] = useState(false);
  const [scanConfirming, setScanConfirming] = useState(false);
  const [isScholarshipHolder, setIsScholarshipHolder] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        if (id) {
          setBusy(true);
          setError('');
          setInfoMessage('');
          setApp(null);
          const a = await api.getApplication(id);
          if (!live) return;
          setApp(a);
          setData(a.form_data || {});
          setDecision(a.decision_text || '');
          setDueDateInput(isoToDateInput(a.due_at));
          setIsScholarshipHolder(!!a.is_scholarship_holder);
          setPepConfirmed(!!a.pep_confirmed);
          const formTeacher = a.form_data?.teacher_name;
          if (typeof formTeacher === 'string' && formTeacher.trim()) {
            setContactTeacherName(formTeacher.trim());
          }
          if (user?.role === 'STUDENT' && a.status === 'DRAFT') {
            const t = await api.getTemplate(a.template_id);
            if (live) setTemplate(t);
          }
        } else if (templateId) {
          const t = await api.getTemplate(templateId);
          if (!live) return;
          setTemplate(t);
        } else {
          throw new Error('Не выбран шаблон');
        }
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : 'Не удалось загрузить заявку');
      } finally {
        if (live) setBusy(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [id, templateId, user?.role, location.key]);

  useEffect(() => {
    let live = true;
    api
      .getTeachers()
      .then((res) => {
        if (live) setTeachers(res.items);
      })
      .catch(() => {
        // Не критично — поле преподавателя поддерживает свободный ввод
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(
    () => () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    },
    []
  );

  const schemaFields: FormSchemaField[] = useMemo(
    () => template?.form_schema?.fields || app?.form_schema?.fields || [],
    [template, app]
  );

  const fieldLabelMap = useMemo(() => {
    const map: Record<string, string> = { ...FIELD_LABELS_RU };
    for (const f of schemaFields) {
      if (f.name && f.label) map[f.name] = f.label;
    }
    return map;
  }, [schemaFields]);

  const set = (name: string, value: unknown) => setData((prev) => ({ ...prev, [name]: value }));

  const closePreview = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreview(null);
  };

  const openLocalPreview = async (file: File) => {
    closePreview();
    try {
      const media = previewType(file.name, file.type);
      if (!media) throw new Error('Предпросмотр недоступен');
      if (media === DOCX) {
        setPreview({ html: await docxToHtml(file), media, name: file.name });
        return;
      }
      const url = URL.createObjectURL(file.slice(0, file.size, media));
      previewUrlRef.current = url;
      setPreview({ url, media, name: file.name });
    } catch {
      setError('Не удалось открыть предпросмотр файла');
    }
  };

  const openServerPreview = async (file: ApplicationFile) => {
    if (!id) return;
    setError('');
    setPreviewLoading(true);
    try {
      const blob = await api.getFileBlob(id, file.id);
      closePreview();
      const media = previewType(file.original_name, blob.type);
      if (!blob.type || !media) throw new Error('Предпросмотр недоступен для этого типа файла');
      if (media === DOCX) {
        setPreview({
          html: await docxToHtml(blob),
          media,
          name: file.original_name,
        });
        return;
      }
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      setPreview({ url, media, name: file.original_name });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось открыть предпросмотр');
    } finally {
      setPreviewLoading(false);
    }
  };

  const uploadSelected = async (files: File[]) => {
    const valid: File[] = [];
    for (const file of files) {
      const problem = validateFile(file);
      if (problem) {
        setError(problem);
      } else {
        valid.push(file);
      }
    }
    if (!valid.length) return;

    if (!id) {
      setPendingFiles((prev) => [...prev, ...valid]);
      return;
    }

    setUploading(true);
    setError('');
    try {
      for (const file of valid) {
        const stored = await api.uploadFile(id, file);
        setApp((prev) => (prev ? { ...prev, files: [...(prev.files || []), stored] } : prev));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить файл');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const removePending = (index: number) => {
    setPendingFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const removeStored = async (file: ApplicationFile) => {
    if (!id || !window.confirm(`Удалить файл «${file.original_name}»?`)) return;
    try {
      await api.deleteFile(id, file.id);
      setApp((prev) =>
        prev ? { ...prev, files: (prev.files || []).filter((f) => f.id !== file.id) } : prev
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось удалить файл');
    }
  };

  const save = async (submit: boolean) => {
    setSaving(true);
    setError('');
    setInfoMessage('');
    try {
      if (id) {
        const updated = await api.updateApplication(id, {
          form_data: data,
          is_scholarship_holder: isScholarshipHolder,
          ...(submit ? { submit: true, pep_confirmed: true } : {}),
        });
        setApp(updated);
        if (submit) window.scrollTo({ top: 0 });
      } else if (template) {
        const created = await api.createApplication({
          template_version_id: template.version_id,
          form_data: data,
          submit: false,
          pep_confirmed: pepConfirmed,
          is_scholarship_holder: isScholarshipHolder,
        });
        let uploadFailed = false;
        for (const file of pendingFiles) {
          try {
            await api.uploadFile(created.id, file);
          } catch (e) {
            uploadFailed = true;
            setError(e instanceof Error ? e.message : 'Не удалось загрузить файл');
            break;
          }
        }
        if (submit && !uploadFailed) {
          await api.updateApplication(created.id, { submit: true, pep_confirmed: true });
        }
        setPendingFiles([]);
        navigate(`/student/applications/${created.id}`);
        if (submit && !uploadFailed) window.scrollTo({ top: 0 });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка сохранения');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!id || !window.confirm('Удалить черновик без возможности восстановления?')) return;
    try {
      await api.deleteApplication(id);
      navigate('/student/applications');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось удалить');
    }
  };

  const changeStatus = async (status: ApplicationStatusCode) => {
    if (!id) return;
    setSaving(true);
    setError('');
    setInfoMessage('');
    try {
      const payload: { status: string; decision_text?: string } = { status };
      if (status === 'ACCEPTED' || status === 'REJECTED') {
        payload.decision_text = decision;
      }
      const updated = await api.updateApplication(id, payload);
      setApp(updated);
      setDecision(updated.decision_text || '');
      setInfoMessage(`Статус заявки обновлён: «${updated.status_name}».`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось обновить статус');
    } finally {
      setSaving(false);
    }
  };

  const saveEditedDecision = async () => {
    if (!id) return;
    setSaving(true);
    setError('');
    setInfoMessage('');
    try {
      const updated = await api.updateApplication(id, { decision_text: decision });
      setApp(updated);
      setDecision(updated.decision_text || '');
      setInfoMessage('Ответ сотрудника успешно обновлён.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось обновить ответ');
    } finally {
      setSaving(false);
    }
  };

  const revokeDecision = async () => {
    if (
      !id ||
      !window.confirm('Отозвать замечание / решение и вернуть заявку в статус «В работе»?')
    ) {
      return;
    }
    setSaving(true);
    setError('');
    setInfoMessage('');
    try {
      const updated = await api.updateApplication(id, {
        clear_decision: true,
        status: 'IN_PROGRESS',
      });
      setApp(updated);
      setDecision('');
      setInfoMessage('Замечание отозвано. Заявка возвращена в работу.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось отозвать замечание');
    } finally {
      setSaving(false);
    }
  };

  const saveDeadline = async () => {
    if (!id) return;
    setSavingDeadline(true);
    setError('');
    setInfoMessage('');
    try {
      const dueIso = dueDateInput ? new Date(`${dueDateInput}T23:59:59Z`).toISOString() : null;
      const updated = await api.updateApplication(id, { due_at: dueIso });
      setApp(updated);
      setDueDateInput(isoToDateInput(updated.due_at));
      setInfoMessage('Срок рассмотрения заявки обновлён.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось обновить срок');
    } finally {
      setSavingDeadline(false);
    }
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    if (!contactTeacherName.trim() || !contactSummary.trim()) {
      setError('Укажите ФИО преподавателя и результат связи.');
      return;
    }
    setSavingContact(true);
    setError('');
    setInfoMessage('');
    try {
      const created = await api.addTeacherContact(id, {
        teacher_name: contactTeacherName.trim(),
        contact_method: contactMethod,
        contact_details: contactDetails.trim() || null,
        summary: contactSummary.trim(),
      });
      setApp((prev) =>
        prev ? { ...prev, teacher_contacts: [created, ...(prev.teacher_contacts || [])] } : prev
      );
      setContactDetails('');
      setContactSummary('');
      setInfoMessage('Запись о связи с преподавателем добавлена.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось зафиксировать связь с преподавателем');
    } finally {
      setSavingContact(false);
    }
  };

  const handleDeleteContact = async (contactId: string) => {
    if (!id || !window.confirm('Удалить запись о связи с преподавателем?')) return;
    try {
      await api.deleteTeacherContact(id, contactId);
      setApp((prev) =>
        prev
          ? {
              ...prev,
              teacher_contacts: (prev.teacher_contacts || []).filter((c) => c.id !== contactId),
            }
          : prev
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось удалить запись');
    }
  };

  if (busy) return <p className="p-8 text-center text-slate-500">Загрузка...</p>;
  if (error && !template && !app) {
    return <div className="rounded-xl bg-red-50 p-5 text-red-700">{error}</div>;
  }

  const editableStudent = user?.role === 'STUDENT' && (!app || app.status === 'DRAFT');
  const isEmployee = user?.role === 'EMPLOYEE' && !!app && app.can_manage !== false;
  const storedFiles = app?.files || [];
  const isGradeMismatch = (app?.type ?? template?.code) === 'GRADE_MISMATCH';

  const downloadGradeMismatchPdf = async () => {
    if (!id) return;
    setDownloadingPdf(true);
    setError('');
    try {
      const blob = await api.downloadGradeMismatchPdf(id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `grade-mismatch-${id}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сформировать PDF-бланк.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const openGradeMismatchPdfPreview = async () => {
    if (!id) return;
    setError('');
    try {
      const blob = await api.downloadGradeMismatchPdf(id);
      closePreview();
      const url = URL.createObjectURL(blob);
      previewUrlRef.current = url;
      setPreview({
        url,
        media: 'application/pdf',
        name: `Объяснительная записка — ${app?.number || 'заявление'}.pdf`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось открыть предпросмотр PDF.');
    }
  };

  const handleSignedScanUpload = async (file: File | null) => {
    if (!id || !file) return;
    const ext = fileExtension(file.name);
    if (!['.pdf', '.jpg', '.jpeg', '.png'].includes(ext)) {
      setError('Скан принимается в форматах PDF, JPG или PNG');
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setError('Размер скана больше 3 МБ');
      return;
    }
    if (!file.size) {
      setError('Файл пустой');
      return;
    }
    setScanUploading(true);
    setError('');
    setInfoMessage('');
    try {
      const updated = await api.uploadSignedScan(id, file);
      setApp(updated);
      setInfoMessage(
        updated.signed_scan
          ? `Скан «${updated.signed_scan.original_name}» загружен. Ожидает подтверждения.`
          : 'Скан загружен.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить скан');
    } finally {
      setScanUploading(false);
    }
  };

  const confirmSignedScan = async () => {
    if (!id) return;
    setScanConfirming(true);
    setError('');
    setInfoMessage('');
    try {
      const updated = await api.confirmSignedScan(id);
      setApp(updated);
      setInfoMessage('Скан подписанного заявления подтверждён. Студенту отправлено уведомление.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось подтвердить скан');
    } finally {
      setScanConfirming(false);
    }
  };

  const profileEntries = Object.entries(app?.profile_snapshot || {}).filter(
    ([, v]) => v !== null && v !== undefined && v !== ''
  );

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <Link
        to={user?.role === 'EMPLOYEE' ? '/employee' : '/student'}
        className="text-sm text-primary-700 hover:underline"
      >
        ← Назад
      </Link>

      {app && isGradeMismatch && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={openGradeMismatchPdfPreview}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Eye className="h-4 w-4" />
            Предпросмотр PDF-бланка
          </button>
          <button
            type="button"
            onClick={downloadGradeMismatchPdf}
            disabled={downloadingPdf}
            className="rounded-xl border border-primary-300 px-4 py-2 text-sm font-semibold text-primary-700 disabled:opacity-50"
          >
            {downloadingPdf ? 'Формирование PDF…' : 'Скачать PDF-бланк заявления'}
          </button>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">

      <header className="space-y-2">
        <p className="text-xs font-semibold text-primary-700">ЭЛЕКТРОННАЯ ПРИЁМНАЯ</p>
        <h1 className="text-2xl font-bold text-slate-900">{app ? app.type_name : template?.name}</h1>
        {app && (
          <div className="flex flex-wrap items-center gap-2.5 text-sm text-slate-500">
            <span className="font-mono text-xs">{app.number || 'Черновик'}</span>
            <StatusBadge status={app.status} label={app.status_name} />
            {app.due_at && (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                <Clock className="h-3.5 w-3.5" />
                Срок до {new Date(app.due_at).toLocaleDateString('ru-RU')}
              </span>
            )}
            {app.is_scholarship_holder && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                <Star className="h-3.5 w-3.5" />
                Стипендиат · приоритетная заявка
              </span>
            )}
          </div>
        )}
      </header>

      {user?.role === 'STUDENT' && app && app.status !== 'DRAFT' && (
        <TelegramSubscription initial={user.notification_settings?.telegram_enabled} />
      )}

      {/* Баннер студенту, когда заявка принята в работу или находится на этапах обработки */}
      {user?.role === 'STUDENT' && app && app.status !== 'DRAFT' && app.status !== 'SUBMITTED' && (
        <div
          className={`rounded-2xl border px-5 py-4 text-sm ${
            app.status === 'ACCEPTED'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : app.status === 'REJECTED'
                ? 'bg-red-50 border-red-200 text-red-900'
                : 'bg-indigo-50 border-indigo-200 text-indigo-900'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            <UserCheck className="h-4 w-4 shrink-0" />
            <span>
              {app.status === 'IN_PROGRESS'
                ? 'Ваша заявка в работе'
                : `Текущий статус заявки: ${app.status_name}`}
            </span>
          </div>
          <p className="mt-1 text-xs opacity-90">
            {app.assigned_employee_name
              ? `Ответственный сотрудник: ${app.assigned_employee_name}. `
              : ''}
            {app.due_at
              ? `Ориентировочный срок рассмотрения: до ${new Date(app.due_at).toLocaleDateString('ru-RU')}.`
              : ''}
          </p>
        </div>
      )}

      {infoMessage && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
          {infoMessage}
        </div>
      )}
      {error && <p className="rounded-xl bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</p>}

      {/* Данные заявителя и данные обращения — полностью на русском */}
      {app && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-4">
          {profileEntries.length > 0 && (
            <div>
              <h2 className="text-sm font-semibold text-slate-900 mb-2">Сведения о студенте</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 rounded-xl bg-slate-50 p-3.5 text-sm">
                {profileEntries.map(([key, val]) => (
                  <div key={key}>
                    <span className="text-slate-500">{PROFILE_LABELS_RU[key] || key}: </span>
                    <span className="font-medium text-slate-800">{String(val)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <h2 className="font-semibold text-slate-900 mb-2">Данные обращения</h2>
            <div className="divide-y divide-slate-100">
              {Object.entries(app.form_data || {}).map(([k, v]) => (
                <div key={k} className="py-2.5 text-sm flex flex-col sm:flex-row sm:gap-2">
                  <span className="text-slate-500 sm:min-w-[230px] shrink-0">
                    {fieldLabelMap[k] || k}:
                  </span>
                  <span className="font-medium text-slate-800 whitespace-pre-wrap break-words">
                    {formatEnumValue(v)}
                  </span>
                </div>
              ))}
              {isGradeMismatch && (
                <div className="py-2.5 text-sm flex flex-col sm:flex-row sm:gap-2">
                  <span className="text-slate-500 sm:min-w-[230px] shrink-0">Стипендиат:</span>
                  <span className="font-medium text-slate-800">
                    {app.is_scholarship_holder ? 'Да (приоритетная заявка)' : 'Нет'}
                  </span>
                </div>
              )}
            </div>
          </div>

          {app.decision_text && (
            <div
              className={`rounded-xl border p-4 text-sm ${
                app.status === 'REJECTED'
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <div className="font-semibold mb-1">
                {app.status === 'REJECTED' ? 'Замечание / причина отклонения:' : 'Ответ сотрудника:'}
              </div>
              <p className="whitespace-pre-wrap">{app.decision_text}</p>
              {app.decision_updated_at && (
                <p className="mt-1.5 text-xs opacity-75">
                  Обновлено: {new Date(app.decision_updated_at).toLocaleString('ru-RU')}
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* Вложения */}
      {(editableStudent || storedFiles.length > 0 || pendingFiles.length > 0) && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Paperclip className="h-4 w-4 text-slate-500" />
            <h2 className="font-semibold">Вложения</h2>
          </div>
          <p className="text-xs text-slate-500">
            PDF, JPG, PNG, DOCX или TXT · не более 3 МБ на файл. Файлы можно посмотреть прямо в
            браузере без скачивания.
          </p>

          {storedFiles.length === 0 && pendingFiles.length === 0 && (
            <p className="text-sm text-slate-500">Файлы пока не прикреплены.</p>
          )}

          <ul className="space-y-2">
            {storedFiles.map((file) => (
              <li
                key={file.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-800">
                      {file.original_name}
                    </p>
                    <p className="text-xs text-slate-500">{formatSize(file.size_bytes)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {previewType(file.original_name, file.media_type) ? (
                    <button
                      type="button"
                      disabled={previewLoading}
                      onClick={() => openServerPreview(file)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Предпросмотр
                    </button>
                  ) : (
                    <span className="text-xs text-slate-400">Предпросмотр недоступен</span>
                  )}
                  {editableStudent && (
                    <button
                      type="button"
                      onClick={() => removeStored(file)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Удалить
                    </button>
                  )}
                </div>
              </li>
            ))}

            {pendingFiles.map((file, index) => (
              <li
                key={`${file.name}-${index}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-800">{file.name}</p>
                    <p className="text-xs text-slate-500">
                      {formatSize(file.size)} · будет загружен после сохранения черновика
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {previewType(file.name, file.type) && (
                    <button
                      type="button"
                      onClick={() => openLocalPreview(file)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Предпросмотр
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => removePending(index)}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Убрать
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {editableStudent && (
            <label
              className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 ${
                uploading ? 'opacity-60' : ''
              }`}
            >
              <Paperclip className="h-4 w-4" />
              {uploading ? 'Загрузка...' : 'Прикрепить файлы'}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                disabled={uploading}
                accept={allowedExtensions.join(',')}
                className="hidden"
                onChange={(e) => uploadSelected(Array.from(e.target.files || []))}
              />
            </label>
          )}
        </section>
      )}

      {/* Форма заполнения для студента */}
      {editableStudent && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-4">
          <h2 className="font-semibold">{id ? 'Редактирование черновика' : 'Заполнение формы'}</h2>
          <datalist id="teachers-datalist">
            {teachers
              .filter((t) => t.full_name)
              .map((t) => (
                <option key={t.id} value={t.full_name || ''} />
              ))}
          </datalist>

          {schemaFields.map((f) => (
            <label key={f.name} className="block space-y-1">
              <span className="text-sm font-medium text-slate-700">
                {f.label}
                {f.required ? ' *' : ''}
              </span>
              {f.type === 'enum' ? (
                <select
                  required={!!f.required}
                  value={String(data[f.name] ?? '')}
                  onChange={(e) => set(f.name, e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="">Выберите значение</option>
                  {(f.values || []).map((v) => (
                    <option key={v} value={v}>
                      {ENUM_VALUE_LABELS_RU[v] ?? v}
                    </option>
                  ))}
                </select>
              ) : f.type === 'array' ? (
                <textarea
                  required={!!f.required}
                  value={
                    Array.isArray(data[f.name])
                      ? (data[f.name] as string[]).join('\n')
                      : String(data[f.name] ?? '')
                  }
                  onChange={(e) =>
                    set(
                      f.name,
                      e.target.value
                        .split('\n')
                        .map((x) => x.trim())
                        .filter(Boolean)
                    )
                  }
                  placeholder="Каждый пункт с новой строки"
                  rows={3}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              ) : f.type === 'text' ? (
                <textarea
                  required={!!f.required}
                  maxLength={f.max_length}
                  value={String(data[f.name] ?? '')}
                  onChange={(e) => set(f.name, e.target.value)}
                  rows={3}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              ) : f.name === 'teacher_name' ? (
                <input
                  type="text"
                  list="teachers-datalist"
                  required={!!f.required}
                  maxLength={f.max_length}
                  placeholder="Введите ФИО преподавателя или выберите из списка"
                  value={String(data[f.name] ?? '')}
                  onChange={(e) => set(f.name, e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              ) : (
                <input
                  type={f.type === 'date' ? 'date' : 'text'}
                  required={!!f.required}
                  maxLength={f.max_length}
                  value={String(data[f.name] ?? '')}
                  onChange={(e) => set(f.name, e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              )}
            </label>
          ))}

          {isGradeMismatch && (
            <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <input
                type="checkbox"
                checked={isScholarshipHolder}
                onChange={(e) => setIsScholarshipHolder(e.target.checked)}
                className="mt-1"
              />
              <span>
                <span className="font-semibold">Студент является стипендиатом.</span> Заявление
                будет рассмотрено в приоритетном порядке — выше остальных заявок в очереди.
              </span>
            </label>
          )}

          <label className="flex items-start gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={pepConfirmed}
              onChange={(e) => setPepConfirmed(e.target.checked)}
              className="mt-1"
            />
            <span>
              Подтверждаю, что все указанные мной сведения и приложенные документы достоверны и проверены мной.
              Согласен(на) на подписание и отправку заявления в электронном виде. Факт подтверждения
              фиксируется системой вместе с датой и временем отправки.
            </span>
          </label>

          {!user?.email_verified && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              Для отправки заявления подтвердите электронную почту в профиле. Черновик можно сохранить сейчас.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={saving || uploading}
              onClick={() => save(false)}
              className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Сохранить черновик
            </button>
            <button
              type="button"
              disabled={saving || uploading || !pepConfirmed || !user?.email_verified}
              onClick={() => save(true)}
              className="rounded-xl bg-primary-700 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-50"
            >
              Подать заявку
            </button>
            {id && (
              <button
                type="button"
                disabled={saving}
                onClick={remove}
                className="rounded-xl border border-red-200 px-4 py-2 text-sm text-red-700 hover:bg-red-50"
              >
                Удалить
              </button>
            )}
          </div>
        </section>
      )}

      {user?.role === 'EMPLOYEE' && app && (
        <TeacherReviewPanel key={app.id} app={app} teachers={teachers} userId={user.id}
          onChange={(updated) => {
            setApp(updated);
            setInfoMessage(`Статус заявки обновлён: «${updated.status_name}».`);
            setError('');
          }}
        />
      )}

      {app && isGradeMismatch && (
        <GradeChangeFormPanel
          key={app.id}
          app={app}
          onChange={(updated) => {
            setApp(updated);
            setInfoMessage('Бланк «Объяснительная записка» сохранён.');
            setError('');
          }}
        />
      )}

      {app && isGradeMismatch && (app.signed_scan || app.can_upload_scan || app.scan_confirmed_at) && (
        <section className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">Скан подписанного заявления</h2>
            {app.scan_confirmed_at ? (
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                Подтверждён
              </span>
            ) : app.signed_scan ? (
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                Ожидает подтверждения
              </span>
            ) : (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                Не загружен
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Загрузите скан подписанного преподавателем бланка (PDF, JPG или PNG, до 3 МБ), затем
            сотрудник дирекции подтверждает его получение.
          </p>

          {app.signed_scan && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-800">
                    {app.signed_scan.original_name}
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatSize(app.signed_scan.size_bytes)}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={previewLoading}
                  onClick={() => openServerPreview(app.signed_scan!)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Предпросмотр
                </button>
              </div>
            </div>
          )}

          {app.scan_confirmed_at && (
            <p className="text-sm text-emerald-700">
              Скан подтверждён {new Date(app.scan_confirmed_at).toLocaleString('ru-RU')}
              {app.scan_confirmed_by_name ? ` · ${app.scan_confirmed_by_name}` : ''}.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {app.can_upload_scan && (
              <label
                className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 ${
                  scanUploading ? 'opacity-60' : ''
                }`}
              >
                <Paperclip className="h-4 w-4" />
                {scanUploading
                  ? 'Загрузка…'
                  : app.signed_scan
                    ? 'Заменить скан'
                    : 'Загрузить скан'}
                <input
                  type="file"
                  disabled={scanUploading}
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    e.target.value = '';
                    handleSignedScanUpload(file);
                  }}
                />
              </label>
            )}
            {app.can_confirm_scan && (
              <button
                type="button"
                disabled={scanConfirming || scanUploading}
                onClick={confirmSignedScan}
                className="rounded-xl bg-primary-700 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-800 disabled:opacity-50"
              >
                {scanConfirming ? 'Подтверждение…' : 'Подтвердить скан'}
              </button>
            )}
          </div>
        </section>
      )}

      {/* Панель обработки заявки для сотрудника (доступна всегда, включая редактирование ответа и отзыв замечания) */}
      {isEmployee && app && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <h2 className="font-semibold text-slate-900">Обработка заявки сотрудником</h2>
            <span className="text-xs text-slate-500">
              Текущий статус: <strong>{app.status_name}</strong>
            </span>
          </div>

          {/* Настройка срока конкретной заявки */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2 text-sm text-slate-700">
              <Calendar className="h-4 w-4 text-primary-700" />
              <span className="font-medium">Срок рассмотрения этой заявки:</span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={dueDateInput}
                onChange={(e) => setDueDateInput(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm"
              />
              <button
                type="button"
                disabled={savingDeadline}
                onClick={saveDeadline}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingDeadline ? 'Сохранение...' : 'Обновить срок'}
              </button>
            </div>
          </div>

          {/* Рабочие статусы */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Перевести на этап обработки
            </p>
            <div className="flex flex-wrap gap-2">
              {PROCESSING_STATUS_BUTTONS.map((st) => {
                const isCurrent = app.status === st.code;
                return (
                  <button
                    key={st.code}
                    type="button"
                    disabled={saving || isCurrent}
                    onClick={() => changeStatus(st.code)}
                    className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                      isCurrent
                        ? 'bg-primary-700 text-white cursor-default'
                        : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Текст ответа / замечания и итоговые действия */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Ответ студенту / замечание (можно редактировать после вынесения решения)
            </label>
            <textarea
              value={decision}
              onChange={(e) => setDecision(e.target.value)}
              rows={4}
              placeholder="Текст ответа или замечания студенту (обязателен для принятия или отклонения)"
              className="w-full rounded-xl border border-slate-300 p-3 text-sm"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving || !decision.trim()}
                onClick={() => changeStatus('ACCEPTED')}
                className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                Принять
              </button>
              <button
                type="button"
                disabled={saving || !decision.trim()}
                onClick={() => changeStatus('REJECTED')}
                className="rounded-xl bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
              >
                Отклонить
              </button>

              {app.decision_text && (
                <>
                  <button
                    type="button"
                    disabled={saving || !decision.trim()}
                    onClick={saveEditedDecision}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-primary-300 bg-primary-50 px-4 py-2 text-sm font-semibold text-primary-800 hover:bg-primary-100 disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    Сохранить изменения ответа
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={revokeDecision}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Отозвать замечание (вернуть в работу)
                  </button>
                </>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Журнал фиксации связи с преподавателем */}
      {app && (isEmployee || (app.teacher_contacts && app.teacher_contacts.length > 0)) && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-4">
          <div className="flex items-center gap-2">
            <PhoneCall className="h-4 w-4 text-primary-700" />
            <h2 className="font-semibold text-slate-900">Связь с преподавателем</h2>
          </div>

          {isEmployee && (
            <form
              onSubmit={handleAddContact}
              className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Преподаватель (ФИО) *
                  </label>
                  <input
                    type="text"
                    required
                    list="teachers-datalist"
                    value={contactTeacherName}
                    onChange={(e) => setContactTeacherName(e.target.value)}
                    placeholder="Петров Пётр Петрович"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Способ связи *
                  </label>
                  <select
                    value={contactMethod}
                    onChange={(e) => setContactMethod(e.target.value as ContactMethod)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    {CONTACT_METHOD_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Контактные данные (необязательно: почта, телефон, @никнейм, аудитория)
                </label>
                <input
                  type="text"
                  value={contactDetails}
                  onChange={(e) => setContactDetails(e.target.value)}
                  placeholder="teacher@university.edu / +7 (999) ... / ауд. 305"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Содержание и результат обращения к преподавателю *
                </label>
                <textarea
                  required
                  rows={2}
                  value={contactSummary}
                  onChange={(e) => setContactSummary(e.target.value)}
                  placeholder="Например: направлено письмо с просьбой подтвердить оценку, преподаватель подтвердил «отлично»"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={savingContact}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary-700 px-4 py-2 text-xs font-semibold text-white hover:bg-primary-800 disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                {savingContact ? 'Сохранение...' : 'Зафиксировать связь с преподавателем'}
              </button>
            </form>
          )}

          {app.teacher_contacts && app.teacher_contacts.length > 0 ? (
            <ul className="space-y-2.5">
              {app.teacher_contacts.map((c) => (
                <li
                  key={c.id}
                  className="rounded-xl border border-slate-200 p-3.5 text-sm space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{c.teacher_name}</span>
                      <span className="rounded-full bg-primary-50 px-2.5 py-0.5 text-xs font-medium text-primary-700">
                        {CONTACT_METHOD_LABELS[c.contact_method] || c.contact_method}
                      </span>
                      {c.contact_details && (
                        <span className="text-xs text-slate-500">({c.contact_details})</span>
                      )}
                    </div>
                    {isEmployee && (
                      <button
                        type="button"
                        onClick={() => handleDeleteContact(c.id)}
                        className="text-xs text-red-600 hover:underline"
                      >
                        Удалить
                      </button>
                    )}
                  </div>
                  <p className="text-slate-700 whitespace-pre-wrap">{c.summary}</p>
                  <p className="text-xs text-slate-400">
                    {new Date(c.contacted_at).toLocaleString('ru-RU')}
                    {c.employee_name ? ` · зафиксировал(а): ${c.employee_name}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">Записей о связи с преподавателем пока нет.</p>
          )}
        </section>
      )}

      {/* История изменения статусов */}
      {app && app.status_history && app.status_history.length > 0 && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 space-y-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-slate-500" />
            <h2 className="font-semibold text-slate-900">История статусов</h2>
          </div>
          <ol className="space-y-2 border-l-2 border-slate-200 pl-4">
            {app.status_history.map((h) => (
              <li key={h.id} className="text-xs text-slate-600">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={h.new_status} label={h.new_status_name} />
                  <span className="text-slate-400">
                    {new Date(h.changed_at).toLocaleString('ru-RU')}
                  </span>
                  {h.changed_by_name && (
                    <span className="text-slate-500">· {h.changed_by_name}</span>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

        </div>

        <aside className="lg:sticky lg:top-4 lg:self-start">
          <ApplicationPreview
            templateCode={app?.type ?? template?.code}
            templateName={app?.type_name ?? template?.name}
            data={data}
            app={app}
            schemaFields={schemaFields}
            labelMap={fieldLabelMap}
            profile={app?.profile_snapshot as Record<string, unknown> | null}
          />
        </aside>
      </div>

      {preview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4"
          onClick={closePreview}
        >
          <div
            className="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
              <p className="truncate text-sm font-semibold text-slate-800">{preview.name}</p>
              <button
                type="button"
                onClick={closePreview}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label="Закрыть предпросмотр"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 bg-slate-100">
              {preview.html ? (
                <iframe
                  sandbox=""
                  srcDoc={preview.html}
                  title={preview.name}
                  className="h-full w-full border-0 bg-white"
                />
              ) : preview.media.startsWith('image/') ? (
                <img
                  src={preview.url || ''}
                  alt={preview.name}
                  className="mx-auto h-full max-w-full object-contain"
                />
              ) : (
                <iframe
                  src={preview.url || ''}
                  title={preview.name}
                  className="h-full w-full border-0 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
