package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

type telegram struct {
	url    string
	client *http.Client
}
type update struct {
	ID      int64 `json:"update_id"`
	Message struct {
		Chat struct {
			ID   int64
			Type string
		}
		From struct {
			ID  int64
			Bot bool `json:"is_bot"`
		}
		Text string
	}
}
type apiError struct {
	Code  int
	Retry int
}

func (e *apiError) Error() string { return fmt.Sprintf("Telegram API, код %d", e.Code) }

// Не возвращаем ошибки HTTP-клиента с адресом запроса: URL содержит токен.
func (t telegram) call(ctx context.Context, method string, params any, result any) error {
	data, err := json.Marshal(params)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", t.url+method, bytes.NewReader(data))
	if err != nil {
		return &apiError{}
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := t.client.Do(req)
	if err != nil {
		return &apiError{}
	}
	defer resp.Body.Close()
	var envelope struct {
		OK         bool
		Result     json.RawMessage
		ErrorCode  int `json:"error_code"`
		Parameters struct {
			Retry int `json:"retry_after"`
		}
	}
	if err = json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&envelope); err != nil {
		return &apiError{Code: resp.StatusCode}
	}
	if !envelope.OK {
		if envelope.ErrorCode == 0 {
			envelope.ErrorCode = resp.StatusCode
		}
		return &apiError{envelope.ErrorCode, envelope.Parameters.Retry}
	}
	if result != nil {
		return json.Unmarshal(envelope.Result, result)
	}
	return nil
}

func (t telegram) send(ctx context.Context, chat string, msg string) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	return t.call(ctx, "sendMessage", map[string]any{"chat_id": chat, "text": msg}, nil)
}
