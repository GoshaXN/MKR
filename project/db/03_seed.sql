-- ============================================================================
-- Спринт 2 | Начальные справочники (статусы, 6 шаблонов из ТЗ, общая очередь)
-- Учётные записи создаются через CLI бэкенда (python -m app.cli seed),
-- чтобы исключить хранение открытых паролей в SQL-файлах.
-- ============================================================================

-- 1. Справочник статусов (раздел 2.7 + расширенные статусы обработки)
INSERT INTO statuses (code, name) VALUES
    ('DRAFT',            'Черновик'),
    ('SUBMITTED',        'Подано'),
    ('IN_PROGRESS',      'В работе'),
    ('UNDER_REVIEW',     'На рассмотрении'),
    ('AT_RESPONSIBLE',   'У ответственного'),
    ('AT_TEACHER',       'У преподавателя'),
    ('IN_SYSTEM_UPDATE', 'В системе изменения'),
    ('ACCEPTED',         'Принято'),
    ('REJECTED',         'Отклонено')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name;

-- 2. Общая очередь дирекции по умолчанию (раздел 2.13)
INSERT INTO queues (name, is_active, is_default)
SELECT 'Общая очередь дирекции', TRUE, TRUE
WHERE NOT EXISTS (
    SELECT 1 FROM queues WHERE is_default = TRUE AND is_active = TRUE
);

-- 3. Справочник 6 шаблонов обращений (строго по ТЗ и REST API и БД.docx)
INSERT INTO templates (code, name, is_active, deadline_days) VALUES
    ('ABSENCE',           'Объяснительная записка о пропуске занятий', TRUE, 5),
    ('DEBT',              'Объяснительная записка об имеющихся задолженностях', TRUE, 7),
    ('GRADE_MISMATCH',    'Заявление о несоответствии оценок в личном кабинете и зачётной книжке', TRUE, 3),
    ('THESIS_SUPERVISOR', 'Заявление о назначении руководителя ВКР', TRUE, 10),
    ('INFRASTRUCTURE',    'Жалоба на инфраструктуру', TRUE, 5),
    ('DOCUMENT_REQUEST',  'Запрос документов', TRUE, 5)
ON CONFLICT (code) DO NOTHING;

-- 4. Версии шаблонов (v1) с правилами полей и политикой вложений
WITH policy_optional AS (
    SELECT '{
        "required": false,
        "min_files": 0,
        "max_files": 10,
        "max_file_size_bytes": 3145728,
        "max_total_size_bytes": 31457280,
        "allowed_extensions": ["pdf", "jpg", "jpeg", "png", "docx", "txt"],
        "allowed_media_types": [
            "application/pdf",
            "image/jpeg",
            "image/png",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "text/plain"
        ]
    }'::jsonb AS val
),
policy_grade AS (
    SELECT '{
        "required": true,
        "min_files": 1,
        "max_files": 10,
        "max_file_size_bytes": 3145728,
        "max_total_size_bytes": 31457280,
        "allowed_extensions": ["pdf", "jpg", "jpeg", "png", "docx", "txt"],
        "allowed_media_types": [
            "application/pdf",
            "image/jpeg",
            "image/png",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "text/plain"
        ]
    }'::jsonb AS val
)
INSERT INTO template_versions (template_id, version, form_schema, document_layout, file_policy)
SELECT t.id, 1,
    CASE t.code
        WHEN 'ABSENCE' THEN '{
            "modes": ["FACTUAL", "ADVANCE_NOTICE"],
            "fields": [
                {"name": "mode", "label": "Режим подачи", "type": "enum", "values": ["FACTUAL", "ADVANCE_NOTICE"], "required": true},
                {"name": "reason", "label": "Причина пропуска", "type": "enum", "values": ["Болезнь", "Участие в олимпиаде/мероприятии", "Иная причина"], "required": true},
                {"name": "teacher_name", "label": "Преподаватель (ФИО)", "type": "string", "max_length": 255, "required": true},
                {"name": "explanation", "label": "Пояснение обстоятельств", "type": "text", "max_length": 2000, "required": true},
                {"name": "date_from", "label": "Дата начала отсутствия", "type": "date", "required": true},
                {"name": "date_to", "label": "Дата окончания отсутствия", "type": "date", "required": true},
                {"name": "missed_classes", "label": "Пропущенные занятия", "type": "array", "min_items": 1, "required": true}
            ]
        }'::jsonb
        WHEN 'DEBT' THEN '{
            "fields": [
                {"name": "debts", "label": "Список задолженностей", "type": "array", "min_items": 1, "required": true},
                {"name": "reason", "label": "Причина возникновения задолженности", "type": "text", "max_length": 2000, "required": true},
                {"name": "actions_taken", "label": "Предпринятые действия", "type": "text", "max_length": 2000, "required": false},
                {"name": "comment", "label": "Комментарий для дирекции", "type": "text", "max_length": 2000, "required": false}
            ]
        }'::jsonb
        WHEN 'GRADE_MISMATCH' THEN '{
            "fields": [
                {"name": "discipline", "label": "Дисциплина", "type": "string", "required": true},
                {"name": "teacher_name", "label": "Преподаватель (ФИО)", "type": "string", "max_length": 255, "required": true},
                {"name": "semester", "label": "Семестр", "type": "enum", "values": ["1 семестр", "2 семестр", "3 семестр", "4 семестр", "5 семестр", "6 семестр", "7 семестр", "8 семестр", "9 семестр", "10 семестр", "11 семестр", "12 семестр"], "required": true},
                {"name": "control_type", "label": "Вид контроля", "type": "enum", "values": ["Экзамен", "Зачёт", "Дифференцированный зачёт", "Курсовая работа/проект", "Иной вид аттестации"], "required": true},
                {"name": "portal_grade", "label": "Оценка в личном кабинете", "type": "string", "required": true},
                {"name": "record_book_grade", "label": "Оценка в зачётной книжке", "type": "string", "required": true},
                {"name": "attestation_date", "label": "Дата проведения аттестации", "type": "date", "required": false},
                {"name": "problem_description", "label": "Описание проблемы", "type": "text", "max_length": 2000, "required": true}
            ]
        }'::jsonb
        WHEN 'THESIS_SUPERVISOR' THEN '{
            "fields": [
                {"name": "thesis_topic", "label": "Тема ВКР", "type": "string", "max_length": 500, "required": true},
                {"name": "programme", "label": "Направление подготовки / специальность", "type": "string", "required": true},
                {"name": "department", "label": "Кафедра / образовательное подразделение", "type": "string", "required": true},
                {"name": "justification", "label": "Обоснование выбора руководителя или темы", "type": "text", "max_length": 2000, "required": false},
                {"name": "comment", "label": "Комментарий для дирекции", "type": "text", "max_length": 2000, "required": false}
            ],
            "supports_supervisor_choices": true,
            "max_supervisor_choices": 3
        }'::jsonb
        WHEN 'INFRASTRUCTURE' THEN '{
            "fields": [
                {"name": "building", "label": "Корпус", "type": "string", "required": true},
                {"name": "location", "label": "Точное место (аудитория)", "type": "string", "required": true},
                {"name": "category", "label": "Категория объекта", "type": "string", "required": true},
                {"name": "object_name", "label": "Объект", "type": "string", "required": true},
                {"name": "description", "label": "Описание неисправности", "type": "text", "max_length": 2000, "required": true},
                {"name": "inventory_number", "label": "Инвентарный номер", "type": "string", "required": false}
            ]
        }'::jsonb
        WHEN 'DOCUMENT_REQUEST' THEN '{
            "fields": [
                {"name": "document_kind", "label": "Вид документа", "type": "string", "required": true},
                {"name": "purpose", "label": "Назначение / куда требуется", "type": "string", "required": true},
                {"name": "comment", "label": "Комментарий", "type": "text", "max_length": 2000, "required": false}
            ]
        }'::jsonb
    END,
    CASE t.code
        WHEN 'ABSENCE' THEN 'Объяснительная записка о пропуске занятий от студента {{full_name}} (группа {{group_name}}). Преподаватель: {{teacher_name}}. Период: {{date_from}} — {{date_to}}. Причина: {{reason}}. Пояснение: {{explanation}}.'
        WHEN 'DEBT' THEN 'Объяснительная записка об имеющихся академических задолженностях от студента {{full_name}} (группа {{group_name}}). Причина: {{reason}}.'
        WHEN 'GRADE_MISMATCH' THEN 'Заявление о несоответствии оценок от студента {{full_name}} (группа {{group_name}}). Дисциплина: {{discipline}}, преподаватель: {{teacher_name}} ({{semester}}, {{control_type}}). В ЛК: {{portal_grade}}, в зачётной книжке: {{record_book_grade}}. Описание: {{problem_description}}.'
        WHEN 'THESIS_SUPERVISOR' THEN 'Заявление о назначении руководителя ВКР от студента {{full_name}} (группа {{group_name}}, {{programme}}, {{department}}). Тема ВКР: {{thesis_topic}}.'
        WHEN 'INFRASTRUCTURE' THEN 'Жалоба на инфраструктуру от студента {{full_name}} (группа {{group_name}}). Корпус: {{building}}, место: {{location}}, категория: {{category}}, объект: {{object_name}}. Неисправность: {{description}}.'
        WHEN 'DOCUMENT_REQUEST' THEN 'Запрос документа от студента {{full_name}} (группа {{group_name}}). Вид документа: {{document_kind}}. Назначение: {{purpose}}.'
    END,
    CASE WHEN t.code = 'GRADE_MISMATCH' THEN (SELECT val FROM policy_grade)
         ELSE (SELECT val FROM policy_optional)
    END
FROM templates t
WHERE NOT EXISTS (
    SELECT 1 FROM template_versions tv WHERE tv.template_id = t.id AND tv.version = 1
);
