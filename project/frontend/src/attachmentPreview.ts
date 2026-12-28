import DOMPurify from 'dompurify';

export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const formats = new Map([
  ['.pdf', 'application/pdf'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'], ['.docx', DOCX], ['.txt', 'text/plain'],
]);

export const allowedExtensions = [...formats.keys()];

export function previewType(name: string, media: string): string | undefined {
  const expected = formats.get(name.slice(name.lastIndexOf('.')).toLowerCase());
  const actual = media.split(';')[0].trim().toLowerCase();
  return !actual || actual === expected ? expected : undefined;
}

export function formatDocument(html: string): string {
  const content = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'p', 'br', 'span', 'strong', 'em', 'u', 's', 'sub', 'sup', 'ul', 'ol', 'li',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr',
      'th', 'td', 'img', 'blockquote', 'pre', 'code', 'hr',
    ],
    ALLOWED_ATTR: ['src', 'alt', 'colspan', 'rowspan'],
    ALLOW_DATA_ATTR: false,
  });
  return `<!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'">
    <style>
    body{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;margin:0;padding:24px;line-height:1.6;color:#1e293b}
    img{max-width:100%;height:auto}
  </style></head><body>${content}</body></html>`;
}
