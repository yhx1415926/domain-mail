import PostalMime from 'postal-mime';
import type { RawMail } from './api';

export interface Attachment {
  filename: string;
  mimeType: string;
  size: number;
  content: ArrayBuffer | Uint8Array | string;
}

export interface Mail {
  id: number;
  address: string;
  prefix: string;
  fromName: string;
  fromAddr: string;
  subject: string;
  snippet: string;
  text: string;
  html: string;
  date: Date;
  /** Set on recycle-bin rows. */
  deletedAt: Date | null;
  deletedBy: string;
  unread: boolean;
  attachments: Attachment[];
  /** Detected one-time / verification code, if any. */
  code: string | null;
  raw: string;
  /** Lower-cased text used for search. */
  haystack: string;
}

// Keyed by id + receive time: SQLite can reuse the id of a deleted row.
const cache = new Map<string, Mail>();

export async function parseMail(row: RawMail): Promise<Mail> {
  const isBin = row.deleted_at != null;
  const cacheKey = `${isBin ? 't' : 'm'}:${row.id}:${row.created_at}`;
  const hit = cache.get(cacheKey);
  if (hit) return { ...hit, unread: !isBin && !!row.is_unread };
  let parsed: Awaited<ReturnType<typeof PostalMime.parse>> | null = null;
  try {
    parsed = await PostalMime.parse(row.raw ?? '');
  } catch {
    parsed = null;
  }
  const text = parsed?.text ?? '';
  const html = parsed?.html ?? '';
  const plain = (text || htmlToText(html)).replace(/\s+/g, ' ').trim();
  const mail: Mail = {
    id: row.id,
    address: row.address,
    prefix: row.address.split('@')[0],
    fromName: parsed?.from?.name || '',
    fromAddr: parsed?.from?.address || row.source || '',
    subject: parsed?.subject || '（无主题）',
    snippet: plain.slice(0, 140),
    text,
    html,
    date: parseDbDate(row.created_at),
    deletedAt: isBin ? parseDbDate(row.deleted_at as string) : null,
    deletedBy: row.deleted_by ?? '',
    unread: !isBin && !!row.is_unread,
    attachments: (parsed?.attachments ?? []).map((a) => ({
      filename: a.filename || '未命名附件',
      mimeType: a.mimeType || 'application/octet-stream',
      content: a.content as ArrayBuffer,
      size: byteLength(a.content as ArrayBuffer | string),
    })),
    code: null,
    raw: row.raw ?? '',
    haystack: '',
  };
  mail.code = detectCode(mail.subject, plain);
  mail.haystack = [mail.subject, mail.fromName, mail.fromAddr, mail.address, plain.slice(0, 4000),
    ...mail.attachments.map((a) => a.filename)].join('\n').toLowerCase();
  cache.set(cacheKey, mail);
  return mail;
}

const CODE_HINT = /(验证码|校验码|动态码|确认码|安全码|激活码|登录码|verification|verify|one[- ]?time|passcode|security code|log[- ]?in code|otp|\bcode\b|\bpin\b)/i;

/** Finds a 4–8 character one-time code near a hint word, e.g. "验证码 482751" / "Your code is 4K7-2Q9". */
export function detectCode(subject: string, text: string): string | null {
  const sources = [subject, text.slice(0, 3000)];
  for (const src of sources) {
    const m = src.match(CODE_HINT);
    if (!m || m.index == null) continue;
    const near = src.slice(Math.max(0, m.index - 40), m.index + m[0].length + 80);
    const digits = near.match(/(?<![\d.,:/-])\d{4,8}(?![\d.,:/%-])/);
    if (digits && !/^(19|20)\d{2}$/.test(digits[0])) return digits[0];
    const alnum = near.match(/(?<![A-Za-z0-9])(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])[A-Z0-9]{3,4}-?[A-Z0-9]{2,4}(?![A-Za-z0-9])/);
    if (alnum) return alnum[0];
  }
  return null;
}

export function downloadRaw(m: Mail) {
  const blob = new Blob([m.raw], { type: 'message/rfc822' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(m.subject || 'mail').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60)}.eml`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function byteLength(c: ArrayBuffer | Uint8Array | string) {
  if (typeof c === 'string') return c.length;
  return c.byteLength;
}

function htmlToText(html: string) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('style,script,head').forEach((n) => n.remove());
  return doc.body?.textContent ?? '';
}

/** D1 stores `YYYY-MM-DD HH:MM:SS` in UTC. */
export function parseDbDate(s: string) {
  if (!s) return new Date();
  return new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
}

export function relativeTime(d: Date, now = new Date()) {
  const diff = (now.getTime() - d.getTime()) / 1000;
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  const sameDay = d.toDateString() === now.toDateString();
  const hm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (sameDay) return hm;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `昨天 ${hm}`;
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export function fullTime(d: Date) {
  return d.toLocaleString('zh-CN', {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

export function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function fileKind(name: string, mime: string) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') return { label: 'PDF', tone: 'red' };
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic'].includes(ext) || mime.startsWith('image/'))
    return { label: ext.toUpperCase().slice(0, 4) || 'IMG', tone: 'blue' };
  if (['xls', 'xlsx', 'csv', 'numbers'].includes(ext)) return { label: 'XLS', tone: 'green' };
  if (['doc', 'docx', 'pages', 'txt', 'md', 'rtf'].includes(ext)) return { label: ext.toUpperCase().slice(0, 4), tone: 'indigo' };
  if (['zip', 'rar', '7z', 'gz', 'tar'].includes(ext)) return { label: 'ZIP', tone: 'amber' };
  if (['ics'].includes(ext)) return { label: 'ICS', tone: 'violet' };
  return { label: (ext || 'FILE').toUpperCase().slice(0, 4), tone: 'gray' };
}

export function downloadAttachment(a: Attachment) {
  const blob = new Blob([a.content as BlobPart], { type: a.mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = a.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function initials(name: string) {
  const s = name.trim();
  if (!s) return '?';
  const ch = [...s][0];
  return /[a-z]/i.test(ch) ? ch.toUpperCase() : ch;
}

/** Stable soft hue per sender so avatars feel distinct but calm. */
export function hueFor(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

/** Wraps an email's HTML so it renders inert inside a sandboxed iframe. */
export function buildSrcDoc(html: string, dark: boolean) {
  const csp = "default-src 'none'; img-src * data: blob:; style-src 'unsafe-inline' *; font-src * data:; media-src *";
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<base target="_blank">
<style>
  html,body{margin:0;padding:0;background:transparent}
  body{font:14px/1.65 -apple-system,BlinkMacSystemFont,"Inter","PingFang SC","Microsoft YaHei",sans-serif;color:${dark ? '#e7e6e3' : '#1d1d1b'};word-break:break-word;overflow-wrap:anywhere}
  img{max-width:100%;height:auto}
  a{color:${dark ? '#8ab4ff' : '#2459d8'}}
  table{max-width:100%}
  pre{white-space:pre-wrap}
</style></head><body>${html}</body></html>`;
}
