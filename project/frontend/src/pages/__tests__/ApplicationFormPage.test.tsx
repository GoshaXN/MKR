import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ApplicationFormPage } from '../ApplicationFormPage';
import { api } from '../../api/client';

const mockUser = { id: '1', login: 'ivanov', role: 'STUDENT' as const, email_verified: true };

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: mockUser }),
}));

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getTemplate: vi.fn(),
      getApplication: vi.fn(),
      getTeachers: vi.fn(),
      createApplication: vi.fn(),
      updateApplication: vi.fn(),
      uploadFile: vi.fn(),
      deleteApplication: vi.fn(),
      deleteFile: vi.fn(),
      getFileBlob: vi.fn(),
      addTeacherContact: vi.fn(),
      deleteTeacherContact: vi.fn(),
    },
  };
});

const getTemplateMock = vi.mocked(api.getTemplate);
const getTeachersMock = vi.mocked(api.getTeachers);
const createApplicationMock = vi.mocked(api.createApplication);

const templateFixture = {
  id: 'tpl-1',
  code: 'EXPLANATORY',
  name: 'Объяснительная записка',
  version_id: 'ver-1',
  form_schema: {
    fields: [
      { name: 'reason', label: 'Причина', type: 'text', required: true },
      { name: 'explanation', label: 'Пояснение обстоятельств', type: 'text', required: true },
    ],
  },
};

const renderPage = (initialPath = '/student/new?template=tpl-1') =>
  render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/student/new" element={<ApplicationFormPage />} />
        <Route path="/student/applications/:id" element={<ApplicationFormPage />} />
        <Route path="/student/applications" element={<div>Список заявок</div>} />
        <Route path="/student" element={<div>Дашборд студента</div>} />
      </Routes>
    </MemoryRouter>
  );

describe('ApplicationFormPage (студент)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getTeachersMock.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 100 } as never);
  });

  it('кнопка «Подать заявку» заблокирована без подтверждения ПЭП', async () => {
    getTemplateMock.mockResolvedValueOnce(templateFixture as never);
    renderPage();

    const submitButton = await screen.findByRole('button', { name: /подать заявку/i });
    expect(submitButton).toBeDisabled();
  });

  it('показывает звёздочку у обязательных полей и рендерит поля схемы', async () => {
    getTemplateMock.mockResolvedValueOnce(templateFixture as never);
    renderPage();

    expect(await screen.findByText('Причина *')).toBeInTheDocument();
    expect(screen.getAllByText(/Пояснение обстоятельств/).length).toBeGreaterThan(0);
  });

  it('при пустых обязательных полях «Подать заявку» не отправляет submit=true', async () => {
    getTemplateMock.mockResolvedValueOnce(templateFixture as never);
    createApplicationMock.mockResolvedValueOnce({
      id: 'app-1',
      status: 'DRAFT',
      form_data: {},
      files: [],
    } as never);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByLabelText(/подтверждаю, что все указанные/i));
    const submitButton = screen.getByRole('button', { name: /подать заявку/i });
    expect(submitButton).toBeEnabled();
    await user.click(submitButton);

    await waitFor(() => {
      expect(createApplicationMock).toHaveBeenCalledWith(
        expect.objectContaining({ submit: false })
      );
    });
  });

  it('сохранение черновика отправляет form_data и не требует pep', async () => {
    getTemplateMock.mockResolvedValueOnce(templateFixture as never);
    createApplicationMock.mockResolvedValueOnce({
      id: 'app-1',
      status: 'DRAFT',
      form_data: {},
      files: [],
    } as never);
    const user = userEvent.setup();
    renderPage();

    await user.type(await screen.findByLabelText(/Причина/), 'Болезнь');
    await user.type(screen.getByLabelText(/Пояснение обстоятельств/), 'Был на больничном');
    await user.click(screen.getByRole('button', { name: /сохранить черновик/i }));

    await waitFor(() => {
      expect(createApplicationMock).toHaveBeenCalledWith(
        expect.objectContaining({
          template_version_id: 'ver-1',
          submit: false,
          form_data: expect.objectContaining({
            reason: 'Болезнь',
            explanation: 'Был на больничном',
          }),
        })
      );
    });
  });

  it('показывает ошибку при недопустимом расширении файла', async () => {
    getTemplateMock.mockResolvedValueOnce(templateFixture as never);
    const { container } = renderPage();

    await screen.findByText('Причина *');
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    const badFile = new File(['x'], 'virus.exe', { type: 'application/octet-stream' });
    Object.defineProperty(input, 'files', { value: [badFile], configurable: true });
    fireEvent.change(input);

    expect(
      await screen.findByText(/Формат файла «virus\.exe» не поддерживается/i)
    ).toBeInTheDocument();
  });

  it('показывает ошибку при превышении размера файла 3 МБ', async () => {
    getTemplateMock.mockResolvedValueOnce(templateFixture as never);
    const user = userEvent.setup();
    const { container } = renderPage();

    await screen.findByText('Причина *');
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    const bigFile = new File([new Uint8Array(3 * 1024 * 1024 + 1)], 'big.pdf', {
      type: 'application/pdf',
    });
    await user.upload(input, bigFile);

    expect(await screen.findByText(/больше 3 МБ/i)).toBeInTheDocument();
  });

  it('добавляет корректный файл в список ожидающих загрузки', async () => {
    getTemplateMock.mockResolvedValueOnce(templateFixture as never);
    const user = userEvent.setup();
    const { container } = renderPage();

    await screen.findByText('Причина *');
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    const goodFile = new File(['hello'], 'doc.pdf', { type: 'application/pdf' });
    await user.upload(input, goodFile);

    expect(await screen.findByText('doc.pdf')).toBeInTheDocument();
  });
});