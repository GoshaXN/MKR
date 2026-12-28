export type UserRole = 'STUDENT' | 'EMPLOYEE' | 'ADMIN';

export type ApplicationStatusCode =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'IN_PROGRESS'
  | 'UNDER_REVIEW'
  | 'AT_RESPONSIBLE'
  | 'AT_TEACHER'
  | 'IN_SYSTEM_UPDATE'
  | 'ACCEPTED'
  | 'REJECTED';

export type TemplateCode =
  | 'ABSENCE'
  | 'DEBT'
  | 'GRADE_MISMATCH'
  | 'THESIS_SUPERVISOR'
  | 'INFRASTRUCTURE'
  | 'DOCUMENT_REQUEST';

export type ContactMethod =
  | 'EMAIL'
  | 'PHONE'
  | 'TELEGRAM'
  | 'MAX'
  | 'IN_PERSON'
  | 'CORPORATE_CHAT'
  | 'OTHER';

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface RegisterRequest {
  login: string;
  password: string;
}

export interface RegisterResponse {
  id: string;
  login: string;
  role: UserRole;
}

export interface LoginRequest {
  login: string;
  password: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: 'bearer';
  expires_at: string;
  user: {
    id: string;
    role: UserRole;
    is_teacher: boolean;
    full_name: string | null;
  };
}

export interface StudentProfile {
  group_name: string | null;
  course: number | null;
  programme: string | null;
  department: string | null;
}

export interface NotificationSettings {
  email_enabled: boolean;
  telegram_enabled: boolean;
  telegram_chat_id: string | null;
  max_enabled: boolean;
  max_contact: string | null;
}

export interface NotificationSettingsUpdate {
  email_enabled?: boolean;
  telegram_enabled?: boolean;
  telegram_chat_id?: string | null;
  max_enabled?: boolean;
  max_contact?: string | null;
}

export interface NotificationChannelResult {
  channel: string;
  target?: string;
  status: string;
}

export interface NotificationItem {
  id: string;
  application_id: string | null;
  title: string;
  message: string;
  channels: NotificationChannelResult[];
  is_read: boolean;
  created_at: string;
}

export interface NotificationListResponse {
  items: NotificationItem[];
  unread_count: number;
  total: number;
}

export interface UserMe {
  id: string;
  login: string;
  role: UserRole;
  is_teacher: boolean;
  is_active: boolean;
  full_name: string | null;
  email: string | null;
  email_verified: boolean;
  student_profile: StudentProfile | null;
  profile_complete: boolean;
  notification_settings: NotificationSettings;
}

export interface UserMeUpdate {
  full_name?: string | null;
  email?: string | null;
  group_name?: string | null;
  course?: number | null;
  programme?: string | null;
  department?: string | null;
  email_enabled?: boolean;
  telegram_enabled?: boolean;
  telegram_chat_id?: string | null;
  max_enabled?: boolean;
  max_contact?: string | null;
}

export interface TemplateListItem {
  id: string;
  code: TemplateCode;
  name: string;
  current_version_id: string | null;
  deadline_days: number;
}

export interface TemplateDeadlineItem {
  id: string;
  code: TemplateCode;
  name: string;
  deadline_days: number;
}

export interface TeacherListItem {
  id: string;
  full_name: string | null;
}

export interface TeacherReview {
  id: string;
  teacher_id: string | null;
  teacher_name: string;
  sent_at: string;
  due_at: string;
  answered_at: string | null;
  overdue_at: string | null;
  cancelled_at: string | null;
  result: string | null;
}

export interface ApplicationListItem {
  teacher_due_at?: string | null;
  teacher_overdue?: boolean;
  id: string;
  number: string | null;
  type: TemplateCode;
  type_name: string;
  status: ApplicationStatusCode;
  status_name: string;
  submitted_at: string | null;
  created_at: string;
  due_at: string | null;
  assigned_employee_id: string | null;
  assigned_employee_name: string | null;
  student_full_name: string | null;
  queue_id: string | null;
  is_scholarship_holder: boolean;
}

export interface AdminHealth {
  status: string;
  database: string;
  storage: string;
}

export interface FormSchemaField {
  name: string;
  label: string;
  type: string;
  required?: boolean;
  values?: string[];
  max_length?: number;
  min_items?: number;
}

export interface TemplateDetail {
  id: string;
  code: TemplateCode;
  name: string;
  version_id: string;
  version: number;
  deadline_days: number;
  form_schema: { fields?: FormSchemaField[] };
  document_layout: string;
  file_policy: Record<string, unknown>;
}

export interface ApplicationFile {
  id: string;
  original_name: string;
  media_type: string;
  size_bytes: number;
  created_at: string;
}

export interface TeacherContact {
  id: string;
  application_id: string;
  employee_id: string;
  employee_name: string | null;
  teacher_name: string;
  contact_method: ContactMethod;
  contact_details: string | null;
  summary: string;
  contacted_at: string;
  created_at: string;
}

export interface TeacherContactCreate {
  teacher_name: string;
  contact_method: ContactMethod;
  contact_details?: string | null;
  summary: string;
  contacted_at?: string | null;
}

export interface StatusHistoryItem {
  id: string;
  previous_status: ApplicationStatusCode | null;
  previous_status_name: string | null;
  new_status: ApplicationStatusCode;
  new_status_name: string;
  changed_by: string;
  changed_by_name: string | null;
  changed_at: string;
}

export interface GradeChangeForm {
  application_id: string;
  filled_by: string;
  filled_by_name: string | null;
  record_number: string | null;
  group_name: string | null;
  discipline: string | null;
  control_type: string | null;
  change_summary: string | null;
  grade: string | null;
  grade_received_details: string | null;
  no_grade_reason: string | null;
  teacher_signature_date: string | null;
  record_change_number: string | null;
  record_change_date: string | null;
  updated_at: string;
}

export type GradeChangeFormUpdate = Partial<
  Omit<GradeChangeForm, 'application_id' | 'filled_by' | 'filled_by_name' | 'updated_at'>
>;

export interface ApplicationDetail extends ApplicationListItem {
  student_id: string;
  template_version_id: string;
  template_id: string;
  form_data: Record<string, unknown>;
  form_schema: { fields?: FormSchemaField[] };
  profile_snapshot: Record<string, unknown> | null;
  pep_confirmed: boolean;
  decision_text: string | null;
  decision_updated_at: string | null;
  files: ApplicationFile[];
  signed_scan?: ApplicationFile | null;
  scan_confirmed_at?: string | null;
  scan_confirmed_by_name?: string | null;
  grade_change_form?: GradeChangeForm | null;
  can_fill_grade_form?: boolean;
  can_upload_scan?: boolean;
  can_confirm_scan?: boolean;
  teacher_contacts: TeacherContact[];
  teacher_reviews?: TeacherReview[];
  can_manage?: boolean;
  status_history: StatusHistoryItem[];
}

export interface AdminUserItem {
  id: string;
  login: string;
  role: UserRole;
  is_teacher: boolean;
  is_active: boolean;
  full_name: string | null;
  email: string | null;
  created_at: string;
  student_profile: StudentProfile | null;
}

export interface AdminUserCreate {
  login: string;
  password: string;
  role: UserRole;
  is_teacher?: boolean;
  is_active?: boolean;
  full_name?: string | null;
  email?: string | null;
  group_name?: string | null;
  course?: number | null;
  programme?: string | null;
  department?: string | null;
}

export interface AdminUserUpdate {
  login?: string;
  password?: string | null;
  role?: UserRole;
  is_teacher?: boolean;
  is_active?: boolean;
  full_name?: string | null;
  email?: string | null;
  group_name?: string | null;
  course?: number | null;
  programme?: string | null;
  department?: string | null;
}
