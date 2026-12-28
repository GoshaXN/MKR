package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/lib/pq"
)

type bot struct {
	db       *sql.DB
	api      telegram
	id       int64
	username string
}

func sleep(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	db, err := sql.Open("postgres", "sslmode=disable connect_timeout=5")
	if err != nil {
		log.Fatal("Не удалось открыть базу")
	}
	defer db.Close()
	db.SetMaxOpenConns(5)
	token := strings.TrimSpace(os.Getenv("TELEGRAM_BOT_TOKEN"))
	if token == "" {
		_, _ = db.ExecContext(ctx, "DELETE FROM telegram_runtime")
		log.Print("Telegram выключен. Заполните TELEGRAM_BOT_TOKEN в .env и выполните docker compose up -d")
		<-ctx.Done()
		return
	}
	client := &http.Client{Timeout: 35 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	b := &bot{db: db, api: telegram{"https://api.telegram.org/bot" + token + "/", client}}
	var me struct {
		ID       int64
		Username string
	}
	for ctx.Err() == nil {
		err = b.api.call(ctx, "getMe", struct{}{}, &me)
		if err == nil && me.ID > 0 && me.Username != "" {
			break
		}
		log.Printf("Не удалось запустить бота (%v). Проверьте токен и доступ к Telegram.", err)
		sleep(ctx, 15*time.Second)
	}
	if ctx.Err() != nil {
		return
	}
	b.id, b.username = me.ID, me.Username
	log.Printf("Бот @%s запущен", me.Username)
	deliveryDone := make(chan struct{})
	go func() {
		defer close(deliveryDone)
		b.deliver(ctx)
	}()
	b.poll(ctx)
	<-deliveryDone
	cleanup, finish := context.WithTimeout(context.Background(), 2*time.Second)
	defer finish()
	_, _ = db.ExecContext(cleanup, "DELETE FROM telegram_runtime WHERE bot_id=$1", b.id)
}

func (b *bot) heartbeat(ctx context.Context) error {
	_, err := b.db.ExecContext(ctx, `INSERT INTO telegram_runtime(bot_id,username)
  VALUES($1,$2) ON CONFLICT(singleton) DO UPDATE SET bot_id=$1,username=$2,last_seen=now()`, b.id, b.username)
	return err
}

func (b *bot) poll(ctx context.Context) {
	var offset int64
	for ctx.Err() == nil {
		if err := b.heartbeat(ctx); err != nil {
			log.Print("Нет связи с БД. Проверьте миграции и параметры подключения.")
			sleep(ctx, 5*time.Second)
			continue
		}
		var list []update
		err := b.api.call(ctx, "getUpdates", map[string]any{"offset": offset, "timeout": 20, "allowed_updates": []string{"message"}}, &list)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			_, _ = b.db.ExecContext(ctx, "DELETE FROM telegram_runtime WHERE bot_id=$1", b.id)
			log.Printf("Получение сообщений: %v. Для кода 409 проверьте webhook и другие экземпляры бота.", err)
			sleep(ctx, 8*time.Second)
			continue
		}
		for _, u := range list {
			chat, msg, err := b.handle(ctx, u)
			if err != nil {
				log.Print("Ошибка БД при обработке сообщения. Повтор через 3 с.")
				sleep(ctx, 3*time.Second)
				break
			}
			if msg != "" {
				if err = b.api.send(ctx, chat, msg); err != nil {
					log.Printf("Ответ бота: %v", err)
				}
			}
			offset = u.ID + 1
		}
	}
}

var tokenPattern = regexp.MustCompile("^[A-Za-z0-9_-]{43}$")

const help = "Откройте поданную заявку или профиль в Электронной приёмной и нажмите «Подключить Telegram». Для отключения отправьте /stop."
const badLink = "Ссылка истекла или уже использована. Запросите новую в личном кабинете."

func (b *bot) handle(ctx context.Context, u update) (string, string, error) {
	m := u.Message
	if m.Chat.Type != "private" || m.Chat.ID <= 0 || m.From.ID != m.Chat.ID || m.From.Bot {
		return "", "", nil
	}
	chat := strconv.FormatInt(m.Chat.ID, 10)
	words := strings.Fields(m.Text)
	if len(words) == 0 {
		return chat, help, nil
	}
	cmd := strings.TrimSuffix(words[0], "@"+b.username)
	if cmd == "/stop" {
		_, err := b.db.ExecContext(ctx, `UPDATE user_notification_settings SET telegram_chat_id=NULL,telegram_enabled=false,telegram_bot_id=NULL,updated_at=now()
    WHERE telegram_chat_id=$1 AND telegram_bot_id=$2`, chat, b.id)
		return chat, "Уведомления отключены. Для повторного подключения получите новую ссылку на сайте.", err
	}
	if cmd != "/start" || len(words) != 2 {
		return chat, help, nil
	}
	if !tokenPattern.MatchString(words[1]) {
		return chat, badLink, nil
	}
	msg, err := b.bind(ctx, chat, words[1])
	return chat, msg, err
}

func (b *bot) bind(ctx context.Context, chat, token string) (string, error) {
	tx, err := b.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var user string
	err = tx.QueryRowContext(ctx, `DELETE FROM telegram_links l USING users u
   WHERE token_hash=$1 AND l.bot_id=$2 AND l.expires_at>now() AND l.user_id=u.id
   AND u.is_active AND u.role='STUDENT' RETURNING l.user_id`, fmt.Sprintf("%x", sha256.Sum256([]byte(token))), b.id).Scan(&user)
	if errors.Is(err, sql.ErrNoRows) {
		return badLink, nil
	}
	if err != nil {
		return "", err
	}
	res, err := tx.ExecContext(ctx, `UPDATE user_notification_settings SET telegram_chat_id=$1,telegram_enabled=true,
    telegram_bot_id=$2,updated_at=now() WHERE user_id=$3 AND telegram_chat_id IS NULL`, chat, b.id, user)
	var conflict *pq.Error
	if errors.As(err, &conflict) && conflict.Code == "23505" {
		return "Этот чат уже подключён к другому профилю. Сначала отключите его командой /stop.", nil
	}
	if err != nil {
		return "", err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return badLink, nil
	}
	return "Telegram подключён. Сюда будут приходить уведомления об изменениях всех ваших поданных заявок. Отключить — /stop.", tx.Commit()
}
