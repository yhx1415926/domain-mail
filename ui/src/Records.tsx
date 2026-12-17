import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, type Session, type SignInFilter, type SignInRecord, type SignInSummary } from './api';
import { parseDbDate } from './mail';
import { ease, Icon, NumberRoll, Segmented, Spinner, SwapText, useToast } from './ui';
import { TopBar } from './Workspace';

const NO_FILTER: SignInFilter = { result: '', kind: '', days: '', q: '', account: '', ip: '' };
const LOCK_AFTER = 10;

/** The sign-in-records account: who signed in (or tried to), when, from which IP and device. */
export function Records({ session, title, onLogout }: { session: Session; title: string; onLogout: () => void }) {
  const [filter, setFilter] = useState(NO_FILTER);
  const [query, setQuery] = useState('');
  const [logs, setLogs] = useState<SignInRecord[] | null>(null);
  const [summary, setSummary] = useState<SignInSummary | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const { show } = useToast(); // stable, unlike the toast object itself
  const patch = useCallback((change: Partial<SignInFilter>) => setFilter((cur) => ({ ...cur, ...change })), []);

  const onError = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) { onLogout(); return; }
    show({ message: `加载失败：${(e as Error).message}`, icon: <Icon.Alert size={16} /> });
  }, [onLogout, show]);

  const load = useCallback(async (before?: number) => {
    const current = ++seq.current;
    setBusy(true);
    try {
      const page = await api.signInRecords(session, filter, before);
      if (current !== seq.current) return;
      setLogs((cur) => (before && cur ? [...cur, ...page.results] : page.results));
      setHasMore(page.has_more);
    } catch (e) {
      if (current !== seq.current) return;
      setLogs((cur) => cur ?? []);
      onError(e);
    } finally {
      if (current === seq.current) setBusy(false);
    }
  }, [session, filter, onError]);

  const { days } = filter;
  const loadSummary = useCallback(() => {
    api.signInSummary(session, days).then(setSummary, onError);
  }, [session, days, onError]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadSummary(); }, [loadSummary]);
  // Search once typing pauses: every search reads the stored records.
  useEffect(() => {
    const t = window.setTimeout(() => setFilter((cur) => (cur.q === query.trim() ? cur : { ...cur, q: query.trim() })), 350);
    return () => window.clearTimeout(t);
  }, [query]);

  const filtered = Object.values(filter).some(Boolean);
  const reset = () => { setFilter(NO_FILTER); setQuery(''); };

  return (
    <motion.div className="shell" initial={{ opacity: 0, filter: 'blur(10px)' }} animate={{ opacity: 1, filter: 'blur(0px)' }}
      transition={{ duration: 0.5, ease }}>
      <TopBar session={session} title={title} onLogout={onLogout} />
      <div className="workspace">
        <div className="card pane log-pane">
          <div className="pane-head">
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="pane-title">登录记录</div>
              <div className="pane-sub">保留最近 90 天</div>
            </div>
            <button className="btn-icon" style={{ display: 'grid', placeItems: 'center' }} onClick={() => { load(); loadSummary(); }}
              disabled={busy} aria-label="刷新" title="刷新">
              {busy ? <Spinner /> : <Icon.Refresh size={16} />}
            </button>
          </div>

          <div className="scroll">
            <div className="log-summary">
              <Stat label="登录成功" value={summary?.success} />
              <Stat label="登录失败" value={summary?.failed} />
              <Stat label="失败来源 IP" value={summary?.failed_ips} />
              <Top label="失败最多的用户名" items={summary?.accounts} active={filter.account}
                onPick={(account) => patch({ account: account === filter.account ? '' : account })} />
              <Top label="失败最多的 IP" items={summary?.ips} active={filter.ip}
                onPick={(ip) => patch({ ip: ip === filter.ip ? '' : ip })} />
            </div>

            <div className="log-filters">
              <input className="input input-sm log-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索用户名、IP、城市（英文）或运营商" aria-label="搜索登录记录" autoCapitalize="none" spellCheck={false} />
              <select className="input input-sm" aria-label="账号类型" value={filter.kind}
                onChange={(e) => patch({ kind: e.target.value as SignInFilter['kind'] })}>
                <option value="">所有账号</option>
                <option value="mailbox">邮箱地址</option>
                <option value="system">系统账户</option>
                <option value="api">直接调用接口</option>
              </select>
              <select className="input input-sm" aria-label="时间范围" value={filter.days}
                onChange={(e) => patch({ days: e.target.value as SignInFilter['days'] })}>
                <option value="">全部时间</option>
                <option value="1">最近 24 小时</option>
                <option value="7">最近 7 天</option>
                <option value="30">最近 30 天</option>
              </select>
              <div className="log-results">
                <Segmented<SignInFilter['result']> value={filter.result} onChange={(result) => patch({ result })} size="sm"
                  options={[
                    { value: '', label: '全部' }, { value: 'success', label: '成功' }, { value: 'failed', label: '失败' },
                    { value: 'wrong_password', label: '密码错误' }, { value: 'no_account', label: '用户名不存在' }, { value: 'locked', label: '已锁定' },
                  ]} />
              </div>
              {filter.account && <Chip label={`用户名 ${filter.account}`} onRemove={() => patch({ account: '' })} />}
              {filter.ip && <Chip label={`IP ${filter.ip}`} onRemove={() => patch({ ip: '' })} />}
              {filtered && <button className="btn btn-outline btn-sm" onClick={reset}>清除筛选</button>}
            </div>

            {logs?.map((log) => (
              <LogRow key={log.id} log={log} open={openId === log.id}
                onToggle={() => setOpenId((cur) => (cur === log.id ? null : log.id))} onFilter={patch} />
            ))}
            {logs?.length === 0 && (
              <div className="list-end" style={{ paddingTop: 60 }}>{filtered ? '没有符合条件的记录' : '还没有记录'}</div>
            )}
            {hasMore && (
              <div style={{ display: 'grid', placeItems: 'center', padding: 16 }}>
                <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => logs && load(logs[logs.length - 1].id)}>
                  <SwapText k={busy ? 'busy' : 'idle'}>{busy ? '加载中…' : '加载更多'}</SwapText>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

function Stat({ label, value }: { label: string; value?: number }) {
  return (
    <div className="log-stat">
      <div className="log-dim">{label}</div>
      <div className="log-stat-value">{value == null ? '–' : <NumberRoll value={value} />}</div>
    </div>
  );
}

function Top({ label, items, active, onPick }: {
  label: string; items?: SignInSummary['ips']; active: string; onPick: (value: string) => void;
}) {
  return (
    <div className="log-top">
      <div className="log-dim">{label}</div>
      <div className="log-chips">
        {items?.map(({ value, count }) => (
          <button key={value} className="log-chip" aria-pressed={active === value} title={`只看 ${value}`} onClick={() => onPick(value)}>
            <span>{value}</span><b>{count}</b>
          </button>
        ))}
        {items?.length === 0 && <span className="log-dim">没有失败记录</span>}
      </div>
    </div>
  );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button className="log-chip" aria-pressed onClick={onRemove} aria-label={`取消筛选：${label}`}>
      <span>{label}</span><Icon.Close size={12} />
    </button>
  );
}

const ROLE_NAMES = { console: '管理后台', bin: '回收站', records: '登录记录' };

function resultOf(log: SignInRecord): [label: string, detail: string] {
  if (log.success) return ['成功', '登录成功'];
  const locks = log.attempt === LOCK_AFTER ? '，触发锁定' : '';
  const nth = log.attempt ? `，连续第 ${log.attempt} 次失败${locks}` : '';
  if (log.status === 404) return ['用户名不存在', `没有这个邮箱地址${nth}`];
  if (log.status === 403) return ['IP 不允许', `这个 IP 不在管理后台的白名单里${nth}`];
  if (log.status === 429) return ['已锁定', '锁定期间的尝试，没有检查密码是否正确'];
  return ['密码错误', `密码不正确${nth}`];
}

function LogRow({ log, open, onToggle, onFilter }: {
  log: SignInRecord; open: boolean; onToggle: () => void; onFilter: (change: Partial<SignInFilter>) => void;
}) {
  const place = [countryName(log.country), log.region, log.city].filter((p, i, all) => p && all.indexOf(p) === i).join(' · ');
  const [label, detail] = resultOf(log);
  const time = parseDbDate(log.created_at);
  return (
    <div className="log-item">
      <button className="log-row" aria-expanded={open} onClick={onToggle}>
        <span className={`badge ${log.success ? 'badge-green' : 'badge-red'}`}>{label}</span>
        <span className="log-account" title={log.account}>
          {log.account || '直接调用接口'}
          {log.role && <span className="log-role">{ROLE_NAMES[log.role]}</span>}
        </span>
        <span className="log-ip">{log.ip || '未知 IP'}</span>
        <span className="log-dim">{place || '未知地区'}</span>
        <span className="log-dim">{deviceName(log.user_agent)}</span>
        <span className="log-dim log-time">{time.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div style={{ overflow: 'hidden' }} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease }}>
            <dl className="log-detail">
              <dt>输入的用户名</dt><dd>{log.account || '没有，请求直接调用了接口'}</dd>
              <dt>结果</dt><dd>{detail}</dd>
              <dt>时间</dt><dd>{time.toLocaleString('zh-CN')}</dd>
              <dt>IP</dt><dd>{log.ip || '未知'}</dd>
              <dt>地区</dt><dd>{place || '未知'}</dd>
              <dt>网络运营商</dt><dd>{log.network || '未知'}</dd>
              <dt>浏览器标识</dt><dd>{log.user_agent || '无'}</dd>
            </dl>
            <div className="log-actions">
              {log.account && <button className="btn btn-outline btn-sm" onClick={() => onFilter({ account: log.account })}>只看这个用户名</button>}
              {log.ip && <button className="btn btn-outline btn-sm" onClick={() => onFilter({ ip: log.ip })}>只看这个 IP</button>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const regions = new Intl.DisplayNames(['zh-CN'], { type: 'region' });

/** Cloudflare sends XX (unknown) and T1 (Tor) besides ISO country codes. */
function countryName(code: string) {
  if (code === 'T1') return 'Tor 网络';
  return /^[A-Z]{2}$/.test(code) && code !== 'XX' ? regions.of(code) : '';
}

function deviceName(ua: string) {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /MicroMessenger/.test(ua) ? '微信' : /Edg/.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return [os, browser].filter(Boolean).join(' · ') || ua.split(' ')[0] || '未知设备';
}
