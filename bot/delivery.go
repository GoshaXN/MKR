package main

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"strings"
	"time"

	"github.com/lib/pq"
)

// Резервируем на минуту. Пока Telegram отвечает, транзакция БД уже закрыта.
// Более поздние сообщения того же пользователя ждут доставки предыдущего.
const claim = `WITH next AS (
 SELECT q.id FROM telegram_outbox q
 WHERE q.available_at<=now() AND q.bot_id=$1 AND NOT EXISTS (
   SELECT 1 FROM telegram_outbox earlier WHERE earlier.user_id=q.user_id
   AND earlier.bot_id=q.bot_id AND earlier.id<q.id)
 ORDER BY q.id LIMIT 1 FOR UPDATE SKIP LOCKED
)
UPDATE telegram_outbox o SET available_at=now()+interval '60 seconds',attempts=attempts+1
FROM next WHERE o.id=next.id
RETURNING o.id,o.chat_id,o.attempts,coalesce(o.number,o.application_id::text,''),o.changes,
 EXISTS(SELECT 1 FROM user_notification_settings p JOIN users u ON u.id=p.user_id
        WHERE p.user_id=o.user_id AND u.is_active AND u.role='STUDENT'
        AND p.telegram_enabled AND p.telegram_chat_id=o.chat_id AND p.telegram_bot_id=o.bot_id)`

func message(number string, changes []string) string {
	var lines []string
	if number != "" {
		lines = append(lines, "Заявка "+number)
	}
	seen := map[string]bool{}
	for _, s := range changes {
		if !seen[s] {
			lines = append(lines, s)
			seen[s] = true
		}
	}
	if len(lines) == 0 {
		return "Обновление в Электронной приёмной."
	}
	text := []rune(strings.Join(lines, "\n"))
	if len(text) > 2000 {
		return string(text[:1999]) + "…"
	}
	return string(text)
}

func (b *bot) deliver(ctx context.Context) {
	for ctx.Err() == nil {
		// При SIGTERM заканчиваем текущую доставку и фиксируем результат в БД.
		// Новых заданий после сигнала не берём.
		job, finish := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
		worked, err := b.deliverOne(job)
		finish()
		if err != nil {
			log.Print("Очередь Telegram временно недоступна. Проверьте БД.")
			sleep(ctx, 5*time.Second)
		} else if !worked {
			sleep(ctx, time.Second)
		} else {
			sleep(ctx, 100*time.Millisecond)
		}
	}
}

func (b *bot) deliverOne(ctx context.Context) (bool, error) {
	var id int64
	var attempts int
	var chat, number string
	var changes pq.StringArray
	var active bool
	err := b.db.QueryRowContext(ctx, claim, b.id).Scan(&id, &chat, &attempts, &number, &changes, &active)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if active {
		err = b.api.send(ctx, chat, message(number, changes))
		if err != nil {
			var failure *apiError
			errors.As(err, &failure)
			if failure != nil && (failure.Code == 403 || failure.Code == 400) {
				// Бот заблокирован или личный чат более недоступен.
				_, err = b.db.ExecContext(ctx, `UPDATE user_notification_settings
      SET telegram_enabled=false,telegram_chat_id=NULL,telegram_bot_id=NULL,updated_at=now()
      WHERE telegram_chat_id=$1 AND telegram_bot_id=$2 AND user_id=(SELECT user_id FROM telegram_outbox WHERE id=$3)`, chat, b.id, id)
				if err != nil {
					return true, err
				}
			} else {
				delay := min(1<<min(attempts, 12), 3600)
				if failure != nil {
					delay = max(delay, failure.Retry)
				}
				log.Printf("Сообщение %d: %v, повтор через %d с.", id, err, delay)
				_, err = b.db.ExecContext(ctx, `UPDATE telegram_outbox SET available_at=now()+$2*interval '1 second' WHERE id=$1`, id, delay)
				return true, err
			}
		}
	}
	_, err = b.db.ExecContext(ctx, "DELETE FROM telegram_outbox WHERE id=$1", id)
	return true, err
}
