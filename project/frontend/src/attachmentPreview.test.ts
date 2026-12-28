import { expect, it } from 'vitest';
import { formatDocument, previewType } from './attachmentPreview';

it('определяет тип локального файла и учитывает кодировку текстового ответа', () => {
  expect(previewType('справка.PDF', '')).toBe('application/pdf');
  expect(previewType('текст.txt', 'text/plain; charset=utf-8')).toBe('text/plain');
});

it('не открывает вложение с несовпадающим типом и неизвестным расширением', () => {
  expect(previewType('справка.pdf', 'application/octet-stream')).toBeUndefined();
  expect(previewType('файл.bin', 'image/jpeg')).toBeUndefined();
});

it('оставляет текст и форматирование Word, ограничивая ссылки и загрузку ресурсов', () => {
  const html = formatDocument('<p><strong>Справка</strong> <a href="https://example.org">источник</a></p>');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  expect(doc.querySelector('strong')?.textContent).toBe('Справка');
  expect(doc.body.textContent).toBe('Справка источник');
  expect(doc.querySelector('a')).toBeNull();
  expect(doc.querySelector('meta[http-equiv]')?.getAttribute('content')).toContain("default-src 'none'");
});
