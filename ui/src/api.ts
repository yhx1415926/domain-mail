// Thin client for the cloudflare_temp_email worker API (same origin).

export type Session =
  | { role: 'console'; password: string }
  /** The recycle-bin account, unlocked with the console password. */
  | { role: 'bin'; password: string }
  /** The sign-in-records account, unlocked with the console password. */
  | { role: 'records'; password: string }
  | { role: 'address'; jwt: string; address: string };

export interface SignInRecord {
  id: number;
  /** What was typed as the user name; empty when an API was called directly. */
  account: string;
  role?: Exclude<Session['role'], 'address'> | null;
  success: number;
  status: number;
  attempt?: number | null;
  ip: string;
  country: string;
  region?: string | null;
  city: string;
  network?: string | null;
  user_agent: string;
  created_at: string;
}

export interface SignInFilter {
  result: '' | 'success' | 'failed' | 'wrong_password' | 'no_account' | 'locked';
  kind: '' | 'mailbox' | 'system' | 'api';
  days: '' | '1' | '7' | '30';
  q: string;
  account: string;
  ip: string;
}

type Ranked = { value: string; count: number }[];
export interface SignInSummary { success: number; failed: number; failed_ips: number; accounts: Ranked; ips: Ranked }

export interface RawMail {
  id: number;
  source: string;
  address: string;
  raw: string;
  created_at: string;
  is_unread?: number | null;
  /** Only on bin rows. */
  deleted_at?: string;
  deleted_by?: string;
}

export interface Address {
  id: number;
  name: string;
  created_at: string;
  updated_at: string;
  mail_count: number;
}

export interface AddressGroup {
  name: string;
  /** False: mail to the members is only stored, not forwarded. */
  forward: boolean;
  /** Lowercase. */
  addresses: string[];
}

export interface Page<T> {
  results: T[];
  count: number;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const CONSOLE_KEY = 'dm.console';
const BIN_KEY = 'dm.bin';
const RECORDS_KEY = 'dm.records';
const ADDRESS_KEY = 'dm.address';

export const sessionStore = {
  load(): Session | null {
    try {
      const console = sessionStorage.getItem(CONSOLE_KEY);
      if (console) return { role: 'console', password: console };
      const bin = sessionStorage.getItem(BIN_KEY);
      if (bin) return { role: 'bin', password: bin };
      const records = sessionStorage.getItem(RECORDS_KEY);
      if (records) return { role: 'records', password: records };
      const addr = localStorage.getItem(ADDRESS_KEY);
      if (addr) {
        const { jwt, address } = JSON.parse(addr);
        if (jwt && address) return { role: 'address', jwt, address };
      }
    } catch {
      /* storage unavailable */
    }
    return null;
  },
  save(s: Session) {
    try {
      if (s.role === 'console') sessionStorage.setItem(CONSOLE_KEY, s.password);
      else if (s.role === 'bin') sessionStorage.setItem(BIN_KEY, s.password);
      else if (s.role === 'records') sessionStorage.setItem(RECORDS_KEY, s.password);
      else localStorage.setItem(ADDRESS_KEY, JSON.stringify({ jwt: s.jwt, address: s.address }));
    } catch {
      /* ignore */
    }
  },
  clear() {
    try {
      sessionStorage.removeItem(CONSOLE_KEY);
      sessionStorage.removeItem(BIN_KEY);
      sessionStorage.removeItem(RECORDS_KEY);
      localStorage.removeItem(ADDRESS_KEY);
    } catch {
      /* ignore */
    }
  },
};

export async function sha256(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function request<T>(session: Session | null, path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'x-lang': 'zh' };
  if (session && session.role !== 'address') headers['x-console-key'] = session.password;
  else if (session) headers['Authorization'] = `Bearer ${session.jwt}`;
  const res = await fetch(path, { ...init, headers: { ...headers, ...(init.headers as object) }, cache: 'no-store' });
  if (!res.ok) {
    let msg = await res.text().catch(() => '');
    try {
      const j = JSON.parse(msg);
      msg = j.message || j.error || msg;
    } catch {
      /* plain text */
    }
    throw new ApiError(res.status, msg || `请求失败（${res.status}）`);
  }
  return res.json() as Promise<T>;
}

const json = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

/** Skips the total, which costs the server a read of every matching mail. */
const NO_COUNT = '&no_count=1';

export const api = {
  settings: () => request<{ title?: string; domains: string[]; defaultDomains: string[] }>(null, '/open_api/settings'),

  /** Every account signs in through the same request; only the server knows which ones are special. */
  signIn: async (email: string, password: string): Promise<Session> => {
    const res = await request<
      { jwt: string; address: string } | { role: Exclude<Session['role'], 'address'>; need_initialization: boolean }
    >(null, '/api/sign_in', json({ email, password: await sha256(password) }));
    if ('jwt' in res) return { role: 'address', jwt: res.jwt, address: res.address };
    const session: Session = { role: res.role, password };
    // First sign-in to an empty database: create the tables.
    if (res.need_initialization) await request(session, '/console/db_initialize', { method: 'POST' });
    return session;
  },
  signInRecords: (s: Session, filter: SignInFilter, before = 0, limit = 50) =>
    request<{ results: SignInRecord[]; has_more: boolean }>(
      s, `/console/records?${new URLSearchParams({ ...filter, before: String(before), limit: String(limit) })}`),
  signInSummary: (s: Session, days: SignInFilter['days']) =>
    request<SignInSummary>(s, `/console/records/summary?days=${days}`),

  // ---- mailbox (address session) ----
  myMails: (s: Session, offset: number, limit = 30, count = true) =>
    request<Page<RawMail>>(s, `/api/mails?limit=${limit}&offset=${offset}${count ? '' : NO_COUNT}`),
  myRenew: (s: Session) => request<{ new_address_token?: string | null }>(s, '/api/settings'),
  myMarkRead: (s: Session, id: number, unread = false) =>
    request(s, `/api/mails/${id}/read`, { method: 'PATCH', body: JSON.stringify({ isUnread: unread }) }),
  myDelete: (s: Session, id: number) => request(s, `/api/mails/${id}`, { method: 'DELETE', keepalive: true }),
  myChangePassword: async (s: Session, pw: string) =>
    request(s, '/api/address_change_password', json({ new_password: await sha256(pw) })),

  // ---- console ----
  consoleMails: (s: Session, offset: number, address?: string, limit = 30, count = true) =>
    request<Page<RawMail>>(
      s,
      `/console/mails?limit=${limit}&offset=${offset}${address ? `&address=${encodeURIComponent(address)}` : ''}${count ? '' : NO_COUNT}`,
    ),
  consoleUnknownMails: (s: Session, offset: number, limit = 30, count = true) =>
    request<Page<RawMail>>(s, `/console/mails_unknow?limit=${limit}&offset=${offset}${count ? '' : NO_COUNT}`),
  consoleDeleteMail: (s: Session, id: number) => request(s, `/console/mails/${id}`, { method: 'DELETE', keepalive: true }),
  consoleAddresses: (s: Session) => request<Page<Address>>(s, '/console/address?limit=100&offset=0&sort_by=name&sort_order=ascend'),
  consoleCreateAddress: (s: Session, name: string, domain: string) =>
    request<{ address: string; password?: string | null; address_id: number }>(
      s,
      '/console/new_address',
      json({ name, domain, enablePrefix: false }),
    ),
  consoleDeleteAddress: (s: Session, id: number) => request(s, `/console/delete_address/${id}`, { method: 'DELETE' }),
  consoleResetPassword: async (s: Session, id: number, pw: string) =>
    request(s, `/console/address/${id}/reset_password`, json({ password: await sha256(pw) })),

  /** `targets`: where incoming mail is forwarded to, unless its prefix is in a group that does not forward. */
  addressGroups: (s: Session) => request<{ targets: string[]; groups: AddressGroup[] }>(s, '/console/address_groups'),
  /** Creates a group, or replaces the one called `previous`. */
  saveGroup: (s: Session, { name, forward, addresses }: AddressGroup, previous: string | null) =>
    request(s, '/console/address_groups', json({ name, forward, addresses, previous_name: previous ?? undefined })),
  moveToGroup: (s: Session, address: string, group: string | null) =>
    request(s, '/console/address_groups/move', json({ address, group })),
  deleteGroup: (s: Session, name: string) => request(s, '/console/address_groups/delete', json({ name })),

  // ---- recycle bin ----
  /** Moves mails to the recycle bin (mailbox users: only their own). */
  moveToBin: (s: Session, ids: number[]) =>
    request<{ moved: number }>(s, s.role === 'address' ? '/api/bin/move' : '/console/bin/move',
      { ...json({ ids }), keepalive: true }),
  /** Moves every mail of an address to the recycle bin (before deleting the address). */
  binAddressMails: (s: Session, address: string) =>
    request<{ moved: number }>(s, '/console/bin/move', json({ address })),
  binList: (s: Session, offset: number, limit = 30, count = true) =>
    request<Page<RawMail>>(s, `/console/bin?limit=${limit}&offset=${offset}${count ? '' : NO_COUNT}`),
  binRestore: (s: Session, ids: number[]) => request<{ restored: number }>(s, '/console/bin/restore', json({ ids })),
  binPurge: (s: Session, ids: number[] | 'all') =>
    request<{ purged: number }>(s, '/console/bin/purge', json(ids === 'all' ? { all: true } : { ids })),
};

export function randomPassword(len = 10) {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const buf = new Uint32Array(len);
  crypto.getRandomValues(buf);
  return [...buf].map((n) => chars[n % chars.length]).join('');
}
