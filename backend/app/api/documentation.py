"""Описание операций поверх актуальных маршрутов, схем и зависимостей FastAPI."""
from fastapi import FastAPI

PUBLIC = "Доступно без входа."
ADMIN = "Только администратор."
ME = "Любой вошедший пользователь, только свои данные."
STUDENT = "Студент с заполненными ФИО и группой."
STAFF = "Сотрудник дирекции, имеющий доступ к заявке."
BOTH = "Студент видит свои заявки. Сотрудник видит доступные ему заявки без черновиков."
DEADLINES = "Сотрудник или администратор. Срок шаблона применяется при подаче заявки."
APP = "/applications/{application_id}"
FILES = APP + "/files"
CONTACTS = APP + "/teacher-contacts"
REPLY = APP + "/teacher-reviews/{review_id}/reply"

# Метод и относительный путь связывают пояснения с автоматически построенным контрактом.
NOTES = {
    "POST /notifications/telegram/link": ("Получить ссылку для Telegram", "Студент. Одноразовая ссылка действует 15 минут и заменяет предыдущую.", [403, 409, 503]),
    "DELETE /notifications/telegram": ("Отключить Telegram", "Студент. Отменяет также неиспользованную ссылку.", [403]),
    "GET /health": ("Проверить доступность API", PUBLIC, []),
    "GET /admin/health": ("Проверить БД и хранилище файлов", ADMIN, [403]),
    "GET /admin/users": ("Найти учётные записи", ADMIN + " Фильтры по строке поиска, роли и активности.", [403]),
    "POST /admin/users": ("Создать учётную запись", ADMIN + " Для преподавателя задайте EMPLOYEE и is_teacher=true.", [403, 409]),
    "PATCH /admin/users/{user_id}": ("Изменить профиль, роль или активность", ADMIN + " Нельзя отключить последнего активного администратора.", [403, 404, 409]),
    "DELETE /admin/users/{user_id}": ("Удалить учётную запись", ADMIN + " Если есть зависимые записи, используйте блокировку.", [403, 404, 409]),
    "POST /auth/register": ("Зарегистрировать студента", PUBLIC + " Логин из латинских букв, цифр и . _ @ -. Пароль должен содержать букву и цифру.", [409]),
    "POST /auth/login": ("Войти и получить токен", PUBLIC + " Скопируйте access_token в Authorize. Срок действия указан в expires_at.", [401]),
    "POST /auth/logout": ("Завершить текущую сессию", ME, []),
    "POST /auth/email/verification/request": ("Отправить письмо для подтверждения почты", ME + " Ссылка действует 24 часа, повторная отправка — не чаще раза в минуту.", [400, 429, 503]),
    "GET /auth/email/verify": ("Подтвердить электронную почту по ссылке", PUBLIC + " Открывается из письма, возвращает HTML-страницу.", [400]),
    "GET /users/me": ("Получить профиль и настройки", ME + " Для подачи заявки проверьте profile_complete.", []),
    "PATCH /users/me": ("Обновить свой профиль", ME + " Для студента заполните full_name и group_name.", []),
    "GET /notifications": ("Посмотреть последние уведомления", ME + " Счётчик непрочитанных учитывает все записи.", []),
    "GET /notifications/settings": ("Посмотреть каналы уведомлений", ME, []),
    "PATCH /notifications/settings": ("Настроить внешние каналы", ME + " Уведомления о передаче преподавателю всегда остаются в системе.", []),
    "PATCH /notifications/{notification_id}/read": ("Отметить уведомление прочитанным", ME, [404]),
    "POST /notifications/read-all": ("Отметить все уведомления прочитанными", ME + " Возвращает число обновлённых записей.", []),
    "POST /notifications/test": ("Проверить доставку уведомлений", ME + " Возможна отправка во включённые внешние каналы.", []),
    "GET /statuses": ("Получить справочник статусов", "Любой вошедший пользователь.", []),
    "GET /templates": ("Выбрать активный шаблон", STUDENT + " Передайте current_version_id как template_version_id при создании.", [403]),
    "GET /templates/{template_id}": ("Загрузить схему полей и правила вложений", STUDENT + " Без version_id возвращается последняя версия.", [403, 404]),
    "GET /deadlines": ("Получить сроки по шаблонам", DEADLINES, [403]),
    "PATCH /deadlines/{template_id}": ("Обновить срок шаблона", DEADLINES, [403, 404]),
    "GET /teachers": ("Найти активных преподавателей", "Студент или сотрудник. Параметр q фильтрует по ФИО.", [403]),
    "GET /admin/teacher-deadline": ("Узнать срок ответа преподавателя", ADMIN, [403]),
    "PUT /admin/teacher-deadline": ("Установить срок ответа преподавателя", ADMIN + " Укажите целое число от 1 до 365.", [403]),
    "GET /applications": ("Получить список заявок", BOTH + " Фильтры queue_id и assigned_to_me действуют для сотрудников.", [403]),
    "POST /applications": ("Создать черновик или сразу подать заявку", STUDENT + " Для подачи укажите submit и pep_confirmed. Файлы добавляются только к черновику.", [403, 404, 500]),
    f"GET {APP}": ("Открыть карточку и историю", BOTH + " Важно! При первом открытии сотрудником статус SUBMITTED меняется на IN_PROGRESS. Если исполнитель не назначен, им становится этот сотрудник.", [403, 404]),
    f"PATCH {APP}": ("Изменить черновик, передать заявку или вынести решение",
        "Студент редактирует свой черновик. Сотрудник с can_manage=true меняет статус, срок и решение. "
        "Для AT_TEACHER укажите teacher_id из /teachers либо teacher_name. При точном совпадении ФИО выбирается активная запись. "
        "При отсутствии совпадения связь внешняя. Время передачи — sent_at. Просрочка — teacher_overdue. "
        "Для ACCEPTED и REJECTED нужен decision_text. Флаг clear_decision отзывает решение.", [403, 404, 409, 500]),
    f"DELETE {APP}": ("Удалить свой черновик с файлами", STUDENT, [403, 404, 409]),
    f"POST {REPLY}": ("Зафиксировать результат проверки", "Выбранный преподаватель либо ответственный при внешней связи. Возьмите id незакрытой записи из teacher_reviews. Итоговый ответ студенту оформляется отдельно.", [403, 404, 409]),
    f"POST {CONTACTS}": ("Добавить запись в журнал связи", STAFF + " Эта запись не запускает срок и не заменяет ответ.", [403, 404]),
    f"DELETE {CONTACTS}/{{contact_id}}": ("Удалить запись о связи", STAFF, [403, 404]),
    f"POST {FILES}": ("Прикрепить файл к черновику", STUDENT + " Поле upload, до 10 файлов. Форматы PDF, JPG, JPEG, PNG, DOCX и TXT.", [403, 404, 409, 413, 415, 500]),
    f"GET {FILES}/{{file_id}}/content": ("Получить содержимое вложения", BOTH, [403, 404]),
    f"DELETE {FILES}/{{file_id}}": ("Удалить вложение из черновика", STUDENT, [403, 404, 409]),
    f"PUT {APP}/grade-change-form": ("Сохранить бланк «Объяснительная записка»", "Преподаватель по заявке или сотрудник дирекции. Только для заявления о несоответствии оценок (GRADE_MISMATCH).", [403, 404, 409]),
    f"POST {APP}/signed-scan": ("Загрузить скан подписанного заявления", "Преподаватель по заявке или сотрудник дирекции. Поле upload, форматы PDF, JPG, PNG, до 3 МБ.", [403, 404, 409, 413, 415, 500]),
    f"POST {APP}/signed-scan/confirm": ("Подтвердить скан подписанного заявления", "Сотрудник дирекции. Фиксируется дата и автор подтверждения.", [403, 404, 409]),
    f"GET {APP}/grade-mismatch/pdf": ("Сформировать PDF-бланк «Объяснительная записка»", BOTH + " Только для заявления о несоответствии оценок.", [403, 404, 409, 500]),
}

ERRORS = {
    400: "Некорректный запрос или ссылка недействительна",
    401: "Неверные данные входа, отсутствует или истекла сессия",
    403: "Нет прав для операции либо не заполнен профиль студента",
    404: "Объект не найден или недоступен",
    409: "Конфликт данных или текущего состояния",
    413: "Размер превышает 3 МБ",
    415: "Расширение файла не поддерживается",
    422: "Проверьте параметры, поля формы и условия выполнения операции",
    429: "Слишком много запросов, повторите позже",
    500: "Ошибка справочника или хранилища",
    503: "Почтовый сервис или Telegram-бот недоступен",
}

EXAMPLES = {
    "PATCH /users/me": {"Профиль": {"full_name": "Иванов Иван Иванович", "group_name": "ЦПИ-31"}},
    "PUT /admin/teacher-deadline": {"Трое суток": {"deadline_days": 3}},
    "POST /applications": {"Задолженность": {
        "template_version_id": "00000000-0000-4000-8000-000000000001",
        "form_data": {"debts": ["Базы данных, зачёт"], "reason": "Пропустил зачёт по болезни"},
        "submit": False}},
    f"PATCH {APP}": {
        "Подача студентом": {"submit": True, "pep_confirmed": True},
        "Передача преподавателю": {"status": "AT_TEACHER", "teacher_id": "00000000-0000-4000-8000-000000000002"},
        "Решение дирекции": {"status": "ACCEPTED", "decision_text": "Объяснительная принята."},
        "Возврат в работу": {"status": "IN_PROGRESS", "clear_decision": True},
    },
    f"POST {REPLY}": {"Ответ": {"result": "Сведения о пересдаче подтверждены."}},
}


def install_documentation(app: FastAPI, prefix: str):
    original = app.openapi

    def documented_schema():
        if app.openapi_schema:
            return app.openapi_schema
        schema = original()
        schema["info"]["description"] = (
            "Спринт 4. Выполните POST /auth/login и вставьте access_token в Authorize без префикса Bearer. "
            "Пути уже включают базовый префикс. Замените UUID из примеров значениями из своей базы."
        )
        # Ответ обработчика валидации не содержит присланные пользователем данные.
        fields = schema["components"]["schemas"]["ValidationError"]["properties"]
        fields.pop("input", None)
        fields.pop("ctx", None)
        schema["components"]["schemas"]["ApiError"] = {
            "type": "object", "required": ["detail"], "properties": {
                "detail": {"oneOf": [
                    {"type": "string"},
                    {"type": "array", "items": {"$ref": "#/components/schemas/ValidationError"}},
                ]}
            }
        }
        for path, methods in schema["paths"].items():
            for method, operation in methods.items():
                key = f"{method.upper()} {path.removeprefix(prefix)}"
                if key not in NOTES:
                    continue
                title, note, errors = NOTES[key]
                operation["summary"] = title
                operation["description"] = (note + "\n\n" + operation.get("description", "")).strip()
                responses = operation["responses"]
                codes = set(errors)
                if operation.get("security"):
                    codes.add(401)
                if "422" in responses:
                    codes.add(422)
                for code in sorted(codes):
                    responses[str(code)] = {
                        "description": ERRORS[code],
                        "content": {"application/json": {"schema": {"$ref": "#/components/schemas/ApiError"}}},
                    }
                if key in EXAMPLES:
                    body = operation["requestBody"]["content"]["application/json"]
                    body["examples"] = {name: {"value": data} for name, data in EXAMPLES[key].items()}
                if key.endswith("/content"):
                    responses["200"] = {
                        "description": "Содержимое файла для просмотра или скачивания",
                        "content": {mime: {"schema": {"type": "string", "format": "binary"}}
                                    for mime in ("application/pdf", "image/jpeg", "image/png", "text/plain",
                                                 "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                                                 "application/octet-stream")},
                    }
        return schema

    app.openapi = documented_schema
