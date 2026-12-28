package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPrivateOnly(t *testing.T) {
	var b bot
	var u update
	for _, input := range []string{
		`{"message":{"chat":{"type":"group","id":-111},"from":{"id":123},"text":"/stop"}}`,
		`{"message":{"chat":{"type":"private","id":111},"from":{"id":123},"text":"/stop"}}`,
		`{"message":{"chat":{"type":"private","id":111},"from":{"id":111,"is_bot":true},"text":"/stop"}}`,
	} {
		if err := json.Unmarshal([]byte(input), &u); err != nil {
			t.Fatal(err)
		}
		if _, reply, err := b.handle(context.Background(), u); err != nil || reply != "" {
			t.Fatal(reply, err)
		}
	}
}

func TestLinkFormat(t *testing.T) {
	if !tokenPattern.MatchString(strings.Repeat("a", 41)+"-_") || tokenPattern.MatchString("short") {
		t.Fatal("token format")
	}
	var b bot
	var u update
	u.Message.Chat.ID = 123
	u.Message.From.ID = 123
	u.Message.Chat.Type = "private"
	u.Message.Text = "/start no"
	if _, reply, _ := b.handle(context.Background(), u); reply != badLink {
		t.Fatal(reply)
	}
}

func TestTelegramRetry(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]string
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body["chat_id"] != "123456789012" || body["text"] != "Проверка" {
			t.Error(body, err)
		}
		w.WriteHeader(429)
		w.Write([]byte(`{"ok":false,"error_code":429,"parameters":{"retry_after":33}}`))
	}))
	defer server.Close()
	api := telegram{server.URL + "/botSECRET/", server.Client()}
	err := api.send(context.Background(), "123456789012", "Проверка")
	var e *apiError
	if !errors.As(err, &e) || e.Retry != 33 || e.Code != 429 || strings.Contains(err.Error(), "SECRET") {
		t.Fatal(err)
	}
}

func TestCombinedNotification(t *testing.T) {
	if got := message("З-1", []string{"Статус изменён.", "Есть ответ.", "Есть ответ."}); got != "Заявка З-1\nСтатус изменён.\nЕсть ответ." {
		t.Fatal(got)
	}
	if len([]rune(message("З-2", []string{strings.Repeat("ы", 5000)}))) > 2000 {
		t.Fatal("too long")
	}
}
