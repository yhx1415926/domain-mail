import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import {
  useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject,
} from 'react';
import { api, type Address, type RawMail, type Session } from './api';
import { hueFor, initials, parseMail, relativeTime, type Mail } from './mail';
import { Reader } from './Reader';
import { folderKey, Sidebar, type Folder } from './Sidebar';
import {
  Avatar, Checkbox, CopyButton, Dialog, ease, Icon, Menu, NumberRoll, Segmented, spring, SwapText, useToast,
} from './ui';

const PAGE = 30;
const SCAN_PAGE = 100;
const SCAN_CAP = 3000;

type MailFilter = 'all' | 'unread' | 'attach' | 'code';

function matches(m: Mail, q: string, f: MailFilter) {
  if (f === 'unread' && !m.unread) return false;
  if (f === 'attach' && !m.attachments.length) return false;
  if (f === 'code' && !m.code) return false;
  if (!q) return true;
  return q.split(/\s+/).every((t) => m.haystack.includes(t));
}
const POLL_MS = 20000;
/** Totals read every mail in the database, so they refresh far less often than the list. */
const COUNT_MS = 5 * 60_000;
const UNDO_MS = 5000;

type MobileView = 'side' | 'list' | 'read';

export function Workspace({ session, domains, title, onLogout, onSession }: {
  session: Session;
  domains: string[];
  title: string;
  onLogout: () => void;
  onSession: (s: Session) => void;
}) {
  const isConsole = session.role === 'console';
  const isBin = session.role === 'bin';
  const toast = useToast();
  const mobile = useMedia('(max-width: 820px)');

  const [folder, setFolder] = useState<Folder>({ kind: 'all' });
  const [addresses, setAddresses] = useState<Address[] | null>(null);
  const [counts, setCounts] = useState<{ all: number | null; unknown: number | null }>({ all: null, unknown: null });

  const [mails, setMails] = useState<Mail[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<MailFilter>('all');
  const searchRef = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<MobileView>(isConsole ? 'side' : 'list');
  const [viewDir, setViewDir] = useState(1);

  const reqSeq = useRef(0);
  const pending = useRef(new Set<number>());
  const flushers = useRef(new Map<number, () => void>());
  const firstBatch = useRef(new Set<number>());
  const mailsRef = useRef<Mail[]>([]);
  mailsRef.current = mails;

  const key = isConsole ? folderKey(folder) : isBin ? 'bin' : 'me';

  // ---------- data ----------
  const fetchPageSized = useCallback(async (offset: number, limit: number, count = true) => {
    if (isBin) return api.binList(session, offset, limit, count);
    if (!isConsole) return api.myMails(session, offset, limit, count);
    if (folder.kind === 'unknown') return api.consoleUnknownMails(session, offset, limit, count);
    return api.consoleMails(session, offset, folder.kind === 'address' ? folder.name : undefined, limit, count);
  }, [isConsole, session, folder]);
  const fetchPage = useCallback((offset: number, count = true) => fetchPageSized(offset, PAGE, count), [fetchPageSized]);
  const countedAt = useRef(Date.now());

  const parseRows = async (rows: RawMail[]) => {
    const ms = (await Promise.all(rows.map(parseMail))).filter((m) => !pending.current.has(m.id));
    // Console has its own read state (kept in this browser); it never changes the mailbox owner's.
    return isConsole ? ms.map((m) => (m.unread && consoleRead.has(m) ? { ...m, unread: false } : m)) : ms;
  };

  const refreshMeta = useCallback(async () => {
    if (!isConsole) return;
    const [addrs, all, unknown] = await Promise.allSettled([
      api.consoleAddresses(session),
      api.consoleMails(session, 0, undefined, 1),
      api.consoleUnknownMails(session, 0, 1),
    ]);
    if (addrs.status === 'fulfilled') setAddresses(addrs.value.results);
    setCounts((c) => ({
      all: all.status === 'fulfilled' ? all.value.count : c.all,
      unknown: unknown.status === 'fulfilled' ? unknown.value.count : c.unknown,
    }));
  }, [isConsole, session]);

  const handleAuthError = useCallback((e: unknown) => {
    const status = (e as { status?: number }).status;
    if (status === 401) {
      toast.show({ message: '登录已失效，请重新登录', icon: <Icon.Alert size={16} /> });
      onLogout();
      return true;
    }
    return false;
  }, [onLogout, toast]);

  // initial + folder change
  useEffect(() => {
    const seq = ++reqSeq.current;
    setLoading(true);
    setMails([]);
    setTotal(null);
    setSelectedId(null);
    setChecked(new Set());
    setSelectMode(false);
    (async () => {
      try {
        const page = await fetchPage(0);
        const parsed = await parseRows(page.results);
        if (seq !== reqSeq.current) return;
        firstBatch.current = new Set(parsed.map((m) => m.id));
        setMails(parsed);
        setTotal(page.count);
      } catch (e) {
        if (seq === reqSeq.current && !handleAuthError(e)) {
          toast.show({ message: `加载失败：${(e as Error).message}`, icon: <Icon.Alert size={16} /> });
        }
      } finally {
        if (seq === reqSeq.current) setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => { refreshMeta(); }, [refreshMeta]);

  // renew the 30-day mailbox session when it gets close to expiry
  useEffect(() => {
    if (session.role !== 'address') return;
    api.myRenew(session).then((r) => {
      if (r.new_address_token) onSession({ ...session, jwt: r.new_address_token });
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const poll = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    const seq = reqSeq.current;
    try {
      const recount = manual || Date.now() - countedAt.current > COUNT_MS;
      const page = await fetchPage(0, recount);
      const parsed = await parseRows(page.results);
      if (seq !== reqSeq.current) return;
      const known = new Set(mailsRef.current.map((m) => m.id));
      const freshCount = parsed.filter((m) => !known.has(m.id)).length;
      setMails((cur) => {
        const ids = new Set(cur.map((m) => m.id));
        const fresh = parsed.filter((m) => !ids.has(m.id));
        // keep unread flags in sync with the server
        const byId = new Map(parsed.map((m) => [m.id, m.unread]));
        const synced = cur.map((m) => (byId.has(m.id) && byId.get(m.id) !== m.unread ? { ...m, unread: !!byId.get(m.id) } : m));
        return fresh.length ? [...fresh, ...synced].sort((a, b) => b.id - a.id) : synced;
      });
      if (!manual && freshCount) {
        toast.show({ message: `收到 ${freshCount} 封新邮件`, icon: <Icon.Mail size={16} />, duration: 2600 });
      }
      if (recount) {
        countedAt.current = Date.now();
        setTotal(page.count);
      } else if (freshCount) {
        setTotal((t) => (t == null ? t : t + freshCount));
      }
      if (recount || freshCount) refreshMeta();
    } catch (e) {
      handleAuthError(e);
    } finally {
      if (manual) window.setTimeout(() => setRefreshing(false), 450);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchPage, refreshMeta, handleAuthError, toast]);

  useEffect(() => {
    const id = window.setInterval(() => document.visibilityState === 'visible' && poll(), POLL_MS);
    const onVis = () => document.visibilityState === 'visible' && poll();
    document.addEventListener('visibilitychange', onVis);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [poll]);

  const loadMore = useCallback(async (limit = PAGE) => {
    if (loadingMore || loading || total == null || mails.length >= total) return;
    setLoadingMore(true);
    const seq = reqSeq.current;
    try {
      const page = await fetchPageSized(mails.length + pending.current.size, limit);
      const parsed = await parseRows(page.results);
      if (seq !== reqSeq.current) return;
      setMails((cur) => {
        const ids = new Set(cur.map((m) => m.id));
        return [...cur, ...parsed.filter((m) => !ids.has(m.id))];
      });
    } catch (e) {
      handleAuthError(e);
    } finally {
      setLoadingMore(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingMore, loading, total, mails.length, fetchPageSized]);

  // flush pending deletes if the tab closes during the undo window
  useEffect(() => {
    const onHide = () => flushers.current.forEach((f) => f());
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, []);

  // ---------- search & filter ----------
  const q = query.trim().toLowerCase();
  const searching = q !== '' || filter !== 'all';
  const visible = useMemo(() => (searching ? mails.filter((m) => matches(m, q, filter)) : mails), [mails, q, filter, searching]);
  const scanning = searching && total != null && mails.length < Math.min(total, SCAN_CAP);
  // While searching, pull in older pages so results cover the whole folder (up to SCAN_CAP).
  useEffect(() => {
    if (scanning && !loadingMore && !loading) loadMore(SCAN_PAGE);
  }, [scanning, loadingMore, loading, loadMore]);
  useEffect(() => { setQuery(''); setFilter('all'); }, [key]);

  // ---------- actions ----------
  const selected = useMemo(() => mails.find((m) => m.id === selectedId) ?? null, [mails, selectedId]);

  const setUnread = (m: Mail, unread: boolean) => {
    setMails((xs) => xs.map((x) => (x.id === m.id ? { ...x, unread } : x)));
    if (session.role === 'address') api.myMarkRead(session, m.id, unread).catch(() => {});
    else if (unread) consoleRead.remove(m); else consoleRead.add(m);
  };

  const markAllRead = () => {
    const targets = (searching ? visible : mails).filter((m) => m.unread);
    if (!targets.length) { toast.show({ message: '没有未读邮件', icon: <Icon.Check size={16} /> }); return; }
    const ids = new Set(targets.map((m) => m.id));
    setMails((xs) => xs.map((x) => (ids.has(x.id) ? { ...x, unread: false } : x)));
    if (session.role === 'address') targets.forEach((m) => api.myMarkRead(session, m.id).catch(() => {}));
    else targets.forEach((m) => consoleRead.add(m));
    toast.show({ message: <>已将 <b className="tnum">{targets.length}</b> 封标为已读</>, icon: <Icon.Check size={16} /> });
  };

  const go = (v: MobileView) => {
    const order: MobileView[] = ['side', 'list', 'read'];
    setViewDir(order.indexOf(v) >= order.indexOf(view) ? 1 : -1);
    setView(v);
  };

  const open = (m: Mail) => {
    setSelectedId(m.id);
    if (mobile) go('read');
    if (m.unread) {
      setMails((xs) => xs.map((x) => (x.id === m.id ? { ...x, unread: false } : x)));
      if (session.role === 'address') api.myMarkRead(session, m.id).catch(() => {});
      else consoleRead.add(m);
    }
  };

  const toggleCheck = (id: number) => {
    setSelectMode(true);
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  };

  const exitSelect = () => { setSelectMode(false); setChecked(new Set()); };

  /** Takes mails out of the list (moving the selection along) and returns a function that puts them back. */
  const removeFromList = (targets: Mail[]) => {
    const ids = new Set(targets.map((m) => m.id));
    const prevSelected = selectedId;
    const idx = mails.findIndex((m) => m.id === selectedId);
    const remaining = mails.filter((m) => !ids.has(m.id));
    if (selectedId != null && ids.has(selectedId)) {
      const next = remaining[Math.min(idx, remaining.length - 1)];
      setSelectedId(!mobile && next ? next.id : null);
      if (mobile) go('list');
    }
    setMails(remaining);
    setTotal((t) => (t == null ? t : Math.max(0, t - targets.length)));
    exitSelect();
    return () => {
      setMails((xs) => [...xs, ...targets].sort((a, b) => b.id - a.id));
      setTotal((t) => (t == null ? t : t + targets.length));
      if (prevSelected != null && ids.has(prevSelected) && !mobile) setSelectedId(prevSelected);
    };
  };

  /** Normal accounts: move to the recycle bin after a short undo window. */
  const deleteMails = (targets: Mail[]) => {
    if (!targets.length) return;
    if (isBin) { setConfirm({ kind: 'purge', targets }); return; }
    const ids = new Set(targets.map((m) => m.id));
    ids.forEach((id) => pending.current.add(id));
    const putBack = removeFromList(targets);

    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      flushers.current.delete(timer);
      api.moveToBin(session, [...ids])
        .catch(() => toast.show({ message: '移到回收站失败，请刷新后重试', icon: <Icon.Alert size={16} /> }))
        .finally(() => { ids.forEach((id) => pending.current.delete(id)); refreshMeta(); });
    };
    const timer = window.setTimeout(commit, UNDO_MS);
    flushers.current.set(timer, commit);
    toast.show({
      message: <>已将 <b className="tnum">{targets.length}</b> 封移到回收站</>,
      icon: <Icon.Bin size={16} />,
      duration: UNDO_MS,
      undo: () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        flushers.current.delete(timer);
        ids.forEach((id) => pending.current.delete(id));
        putBack();
      },
    });
  };

  // ---------- recycle bin actions ----------
  const [confirm, setConfirm] = useState<{ kind: 'purge' | 'empty'; targets: Mail[] } | null>(null);

  const restoreMails = async (targets: Mail[]) => {
    if (!targets.length) return;
    const putBack = removeFromList(targets);
    try {
      const { restored } = await api.binRestore(session, targets.map((m) => m.id));
      toast.show({ message: <>已恢复 <b className="tnum">{restored}</b> 封邮件到原邮箱</>, icon: <Icon.Restore size={16} /> });
    } catch (e) {
      putBack();
      if (!handleAuthError(e)) toast.show({ message: `恢复失败：${(e as Error).message}`, icon: <Icon.Alert size={16} /> });
    }
  };

  const runConfirm = async () => {
    if (!confirm) return;
    const { kind, targets } = confirm;
    setConfirm(null);
    if (kind === 'empty') {
      const prev = mails;
      const prevTotal = total;
      setMails([]); setTotal(0); setSelectedId(null); exitSelect();
      try {
        const { purged } = await api.binPurge(session, 'all');
        toast.show({ message: <>回收站已清空（<b className="tnum">{purged}</b> 封）</>, icon: <Icon.Check size={16} /> });
      } catch (e) {
        setMails(prev); setTotal(prevTotal);
        if (!handleAuthError(e)) toast.show({ message: `清空失败：${(e as Error).message}`, icon: <Icon.Alert size={16} /> });
      }
      return;
    }
    const putBack = removeFromList(targets);
    try {
      const { purged } = await api.binPurge(session, targets.map((m) => m.id));
      toast.show({ message: <>已彻底删除 <b className="tnum">{purged}</b> 封邮件</>, icon: <Icon.Check size={16} /> });
    } catch (e) {
      putBack();
      if (!handleAuthError(e)) toast.show({ message: `删除失败：${(e as Error).message}`, icon: <Icon.Alert size={16} /> });
    }
  };

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input,textarea,select,[role="dialog"]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape' && selectMode) { exitSelect(); return; }
      if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); return; }
      const i = visible.findIndex((m) => m.id === selectedId);
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        const n = visible[Math.min(visible.length - 1, i + 1)];
        if (n) open(n);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        const n = visible[Math.max(0, i - 1)];
        if (n) open(n);
      } else if (e.key === 'u' && selected && !isBin) {
        setUnread(selected, !selected.unread);
      } else if (e.key === 'Delete' || e.key === '#') {
        if (checked.size) deleteMails(mails.filter((m) => checked.has(m.id)));
        else if (selected) deleteMails([selected]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---------- render ----------
  const folderTitle = isBin ? '回收站' : !isConsole ? '收件箱'
    : folder.kind === 'all' ? '全部邮件'
      : folder.kind === 'unknown' ? '未分配前缀'
        : folder.name.split('@')[0];
  const folderSub = isBin ? '已删除的邮件，可恢复到原邮箱或彻底删除' : session.role === 'address' ? session.address : !isConsole ? ''
    : folder.kind === 'unknown' ? '发给尚未创建前缀的地址'
      : folder.kind === 'address' ? folder.name : `所有地址 · ${domains.join('、')}`;
  const showTo = isBin || (isConsole && folder.kind !== 'address');

  const sidePane = isConsole && (
    <Sidebar
      session={session}
      domains={domains}
      folder={folder}
      onFolder={(f) => { setFolder(f); if (mobile) go('list'); }}
      addresses={addresses}
      counts={counts}
      onAddressesChanged={refreshMeta}
    />
  );

  const listPane = (
    <div className="pane" style={{ height: '100%' }}>
      <ListHeader
        title={folderTitle}
        sub={folderSub}
        total={total}
        selectMode={selectMode}
        checkedCount={checked.size}
        allChecked={visible.length > 0 && visible.every((m) => checked.has(m.id))}
        refreshing={refreshing}
        onRefresh={() => poll(true)}
        onSelectMode={() => (selectMode ? exitSelect() : setSelectMode(true))}
        onToggleAll={() => setChecked(visible.every((m) => checked.has(m.id)) ? new Set() : new Set(visible.map((m) => m.id)))}
        onDeleteChecked={() => deleteMails(mails.filter((m) => checked.has(m.id)))}
        onMarkAllRead={markAllRead}
        bin={isBin ? {
          onRestoreChecked: () => restoreMails(mails.filter((m) => checked.has(m.id))),
          onEmpty: () => total ? setConfirm({ kind: 'empty', targets: [] }) : toast.show({ message: '回收站已经是空的', icon: <Icon.Check size={16} /> }),
        } : undefined}
        onBack={isConsole && mobile ? () => go('side') : undefined}
        folderKey={key}
      />
      <SearchBar
        inputRef={searchRef}
        query={query}
        onQuery={setQuery}
        filter={filter}
        onFilter={setFilter}
        searching={searching}
        resultCount={visible.length}
        scanned={mails.length}
        total={total}
        scanning={scanning}
        disabled={loading || (mails.length === 0 && !searching)}
      />
      <div className="scroll" style={{ paddingBottom: 6 }}>
        {loading ? <SkeletonRows /> : mails.length === 0 ? (
          <EmptyList isConsole={isConsole} isBin={isBin} folder={folder} address={session.role === 'address' ? session.address : ''} />
        ) : (
          <LayoutGroup id={`list-${key}`}>
            <AnimatePresence initial={false}>
              {visible.map((m, i) => (
                <MailRow
                  key={m.id}
                  mail={m}
                  index={i}
                  stagger={firstBatch.current.has(m.id) && !searching}
                  active={!mobile && m.id === selectedId}
                  checked={checked.has(m.id)}
                  selectMode={selectMode}
                  showTo={showTo}
                  query={q}
                  onOpen={() => (selectMode ? toggleCheck(m.id) : open(m))}
                  onToggle={() => toggleCheck(m.id)}
                />
              ))}
            </AnimatePresence>
            <AnimatePresence>
              {searching && visible.length === 0 && !scanning && (
                <NoResults key="none" q={query.trim()} filter={filter} onClear={() => { setQuery(''); setFilter('all'); }} />
              )}
            </AnimatePresence>
            {searching ? (
              !scanning && visible.length > 8 && <div className="list-end">已显示全部 {visible.length} 条结果</div>
            ) : total != null && mails.length < total ? (
              <LoadMore loading={loadingMore} onVisible={() => loadMore()} />
            ) : (
              mails.length > 8 && <div className="list-end">没有更多了</div>
            )}
          </LayoutGroup>
        )}
      </div>
    </div>
  );

  const readPane = (
    <div className="pane" style={{ height: '100%' }}>
      <Reader
        mail={selected}
        showTo={isConsole || isBin}
        onDelete={(m) => deleteMails([m])}
        onToggleUnread={(m) => setUnread(m, !m.unread)}
        onRestore={isBin ? (m) => restoreMails([m]) : undefined}
        onBack={mobile ? () => go('list') : undefined}
      />
    </div>
  );

  return (
    <motion.div
      className="shell"
      initial={{ opacity: 0, filter: 'blur(10px)', scale: 0.99 }}
      animate={{ opacity: 1, filter: 'blur(0px)', scale: 1 }}
      transition={{ duration: 0.5, ease }}
    >
      <TopBar session={session} title={title} onLogout={onLogout} />
      <Dialog open={!!confirm} onClose={() => setConfirm(null)}>
        {confirm && (
          <>
            <h3>{confirm.kind === 'empty' ? '清空回收站？' : `彻底删除 ${confirm.targets.length} 封邮件？`}</h3>
            <p style={{ marginTop: 6 }}>
              {confirm.kind === 'empty'
                ? <>回收站里的 <b style={{ color: 'var(--text)' }}>{total ?? 0}</b> 封邮件将被永久删除，无法恢复。</>
                : '删除后无法恢复。'}
            </p>
            <div className="dialog-actions">
              <button className="btn btn-outline" onClick={() => setConfirm(null)}>取消</button>
              <button className="btn btn-primary" style={{ background: 'var(--red)', color: '#fff' }} onClick={runConfirm} autoFocus>
                {confirm.kind === 'empty' ? '清空' : '彻底删除'}
              </button>
            </div>
          </>
        )}
      </Dialog>
      {mobile ? (
        <div className="workspace">
          <AnimatePresence mode="popLayout" initial={false} custom={viewDir}>
            <motion.div
              key={view}
              className="card pane"
              custom={viewDir}
              variants={{
                enter: (d: number) => ({ x: d * 48, opacity: 0, filter: 'blur(6px)' }),
                center: { x: 0, opacity: 1, filter: 'blur(0px)' },
                exit: (d: number) => ({ x: d * -48, opacity: 0, filter: 'blur(6px)' }),
              }}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ ...spring, opacity: { duration: 0.2 } }}
              style={{ flex: 1 }}
            >
              {view === 'side' && isConsole ? sidePane : view === 'read' ? readPane : listPane}
            </motion.div>
          </AnimatePresence>
        </div>
      ) : (
        <div className="workspace">
          {isConsole && <Panel className="pane-side" delay={0.05}>{sidePane}</Panel>}
          <Panel className="pane-list" delay={0.1}>{listPane}</Panel>
          <Panel className="pane-read" delay={0.15}>{readPane}</Panel>
        </div>
      )}
    </motion.div>
  );
}

function Panel({ className, delay, children }: { className: string; delay: number; children: ReactNode }) {
  return (
    <motion.div
      className={`card pane ${className}`}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...spring, delay }}
    >
      {children}
    </motion.div>
  );
}

// ---------- top bar ----------
export function TopBar({ session, title, onLogout }: { session: Session; title: string; onLogout: () => void }) {
  const [menu, setMenu] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const name = session.role === 'console' ? '管理员' : session.role === 'bin' ? '回收站' : session.role === 'records' ? '登录记录' : session.address;
  return (
    <div className="topbar">
      <div className="brand">
        <span className="brand-mark"><Icon.Mail size={16} /></span>
        <span>{title}</span>
      </div>
      <div className="topbar-spacer" />
      <div style={{ position: 'relative' }}>
        <motion.button className="who" onClick={() => setMenu((m) => !m)} whileTap={{ scale: 0.97 }} aria-haspopup="menu">
          {session.role === 'console' ? <Icon.Shield size={15} style={{ color: 'var(--text-2)' }} />
            : session.role === 'bin' ? <Icon.Bin size={15} style={{ color: 'var(--text-2)' }} />
            : session.role === 'records' ? <Icon.Key size={15} style={{ color: 'var(--text-2)' }} />
              : <Avatar name={initials(session.address)} hue={hueFor(session.address.split('@')[0])} size={22} />}
          <span className="addr-text">{name}</span>
          <span className="btn-icon" style={{ width: 24, height: 24, display: 'grid', placeItems: 'center' }}>
            <motion.span animate={{ rotate: menu ? 180 : 0 }} transition={spring} style={{ display: 'grid' }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="m6 9 6 6 6-6" /></svg>
            </motion.span>
          </span>
        </motion.button>
        <Menu open={menu} onClose={() => setMenu(false)} top={42}>
          <div style={{ padding: '8px 10px 10px' }}>
            <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{session.role === 'address' ? '当前邮箱' : '已登录为'}</div>
            <div style={{ fontWeight: 500, wordBreak: 'break-all' }}>{name}</div>
          </div>
          {session.role === 'address' && (
            <>
              <div style={{ padding: '0 6px 6px' }}><CopyButton text={session.address} label="复制地址" /></div>
              <button className="menu-item" onClick={() => { setMenu(false); setPwOpen(true); }}>
                <Icon.Key size={15} />修改密码
              </button>
            </>
          )}
          <div className="menu-sep" />
          <button className="menu-item" onClick={onLogout}><Icon.Logout size={15} />退出登录</button>
        </Menu>
      </div>
      {session.role === 'address' && <ChangePasswordDialog open={pwOpen} onClose={() => setPwOpen(false)} session={session} />}
    </div>
  );
}

function ChangePasswordDialog({ open, onClose, session }: { open: boolean; onClose: () => void; session: Session }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [err, setErr] = useState('');
  useEffect(() => { if (open) { setA(''); setB(''); setState('idle'); setErr(''); } }, [open]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (a.length < 6) { setErr('至少 6 位'); return; }
    if (a !== b) { setErr('两次输入不一致'); return; }
    setState('busy');
    try {
      await api.myChangePassword(session, a);
      setState('done');
      window.setTimeout(onClose, 900);
    } catch (e) {
      setErr((e as Error).message);
      setState('idle');
    }
  };
  return (
    <Dialog open={open} onClose={onClose}>
      <form onSubmit={submit}>
        <h3>修改密码</h3>
        <p style={{ marginTop: 4 }}>下次登录使用新密码</p>
        <div style={{ display: 'grid', gap: 10, marginTop: 18 }}>
          <input className={`input ${err ? 'invalid' : ''}`} type="password" placeholder="新密码" value={a} autoFocus
            autoComplete="new-password" onChange={(e) => { setA(e.target.value); setErr(''); }} />
          <input className={`input ${err ? 'invalid' : ''}`} type="password" placeholder="再输入一次" value={b}
            autoComplete="new-password" onChange={(e) => { setB(e.target.value); setErr(''); }} />
          <AnimatePresence>
            {err && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
                style={{ color: 'var(--red-text)', fontSize: 13 }}>{err}</motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>取消</button>
          <button type="submit" className={`btn ${state === 'done' ? 'btn-success' : 'btn-primary'} ${state === 'busy' ? 'shimmer' : ''}`}
            disabled={state !== 'idle'} style={{ minWidth: 88, opacity: 1 }}>
            <SwapText k={state}>{state === 'done' ? <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}><Icon.Check size={14} />已更新</span> : state === 'busy' ? '保存中…' : '保存'}</SwapText>
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// ---------- list pieces ----------
function ListHeader(p: {
  title: string; sub: string; total: number | null; selectMode: boolean; checkedCount: number; allChecked: boolean;
  refreshing: boolean; onRefresh: () => void; onSelectMode: () => void; onToggleAll: () => void;
  onDeleteChecked: () => void; onMarkAllRead: () => void; onBack?: () => void; folderKey: string;
  /** Present in the recycle bin: swaps actions for restore / permanent delete / empty. */
  bin?: { onRestoreChecked: () => void; onEmpty: () => void };
}) {
  const [menu, setMenu] = useState(false);
  return (
    <div className="pane-head" style={{ position: 'relative' }}>
      <AnimatePresence mode="popLayout" initial={false}>
        {p.selectMode ? (
          <motion.div key="sel" {...headSwap} style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
            <button onClick={p.onToggleAll} aria-label="全选" style={{ display: 'grid' }}><Checkbox on={p.allChecked} /></button>
            <div className="pane-title" style={{ flex: 1 }}>
              {p.checkedCount ? <>已选 <NumberRoll value={p.checkedCount} /> 封</> : '选择邮件'}
            </div>
            {p.bin && (
              <motion.button
                className="btn btn-sm btn-outline"
                onClick={p.bin.onRestoreChecked}
                disabled={!p.checkedCount}
                animate={{ opacity: p.checkedCount ? 1 : 0.45 }}
                whileTap={{ scale: 0.96 }}
              >
                <Icon.Restore size={14} />恢复
              </motion.button>
            )}
            <motion.button
              className="btn btn-sm btn-danger-soft"
              onClick={p.onDeleteChecked}
              disabled={!p.checkedCount}
              animate={{ opacity: p.checkedCount ? 1 : 0.45 }}
              whileTap={{ scale: 0.96 }}
            >
              <Icon.Bin size={14} />{p.bin ? '彻底删除' : '删除'}
            </motion.button>
            <button className="btn btn-sm btn-ghost" onClick={p.onSelectMode}>取消</button>
          </motion.div>
        ) : (
          <motion.div key="norm" {...headSwap} style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
            {p.onBack && (
              <button className="btn-icon" onClick={p.onBack} aria-label="返回" style={{ display: 'grid', placeItems: 'center', marginLeft: -8 }}>
                <Icon.Back size={18} />
              </button>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="pane-title" style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <SwapText k={p.folderKey}>{p.title}</SwapText>
                {p.total != null && <span className="faint" style={{ fontWeight: 500, fontSize: 13 }}><NumberRoll value={p.total} /></span>}
              </div>
              <div className="pane-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                <SwapText k={p.folderKey}>{p.sub}</SwapText>
              </div>
            </div>
            <motion.button className="btn-icon" onClick={p.onRefresh} aria-label="刷新" title="刷新"
              style={{ display: 'grid', placeItems: 'center' }} whileTap={{ scale: 0.9 }}>
              <motion.span
                animate={{ rotate: p.refreshing ? 360 : 0 }}
                transition={p.refreshing ? { duration: 0.7, ease: 'linear', repeat: Infinity } : { duration: 0 }}
                style={{ display: 'grid' }}
              >
                <Icon.Refresh size={16} />
              </motion.span>
            </motion.button>
            <button className="btn-icon" onClick={p.onSelectMode} aria-label="多选" title="多选" style={{ display: 'grid', placeItems: 'center' }}>
              <Icon.Select size={16} />
            </button>
            <div style={{ position: 'relative' }}>
              <button className="btn-icon" onClick={() => setMenu((m) => !m)} aria-label="更多" title="更多"
                aria-haspopup="menu" style={{ display: 'grid', placeItems: 'center' }}>
                <Icon.More size={16} />
              </button>
              <Menu open={menu} onClose={() => setMenu(false)} top={36}>
                {p.bin ? (
                  <button className="menu-item danger" onClick={() => { setMenu(false); p.bin?.onEmpty(); }}>
                    <Icon.Bin size={15} />清空回收站
                  </button>
                ) : (
                  <button className="menu-item" onClick={() => { setMenu(false); p.onMarkAllRead(); }}>
                    <Icon.Check size={15} />全部标为已读
                  </button>
                )}
                <button className="menu-item" onClick={() => { setMenu(false); p.onSelectMode(); }}>
                  <Icon.Select size={15} />批量选择
                </button>
                <div className="menu-sep" />
                <div style={{ padding: '6px 10px 8px', fontSize: 12, color: 'var(--text-3)', lineHeight: 1.7 }}>
                  快捷键：<span className="kbd">/</span> 搜索 · <span className="kbd">↑</span><span className="kbd">↓</span> 切换<br />
                  {p.bin ? <><span className="kbd">Del</span> 彻底删除</> : <><span className="kbd">u</span> 标为未读 · <span className="kbd">Del</span> 删除</>}
                </div>
              </Menu>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const headSwap = {
  initial: { opacity: 0, y: 8, filter: 'blur(4px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
  exit: { opacity: 0, y: -8, filter: 'blur(4px)' },
  transition: { duration: 0.22, ease },
};

function MailRow({ mail, index, stagger, active, checked, selectMode, showTo, query, onOpen, onToggle }: {
  mail: Mail; index: number; stagger: boolean; active: boolean; checked: boolean; selectMode: boolean;
  showTo: boolean; query: string; onOpen: () => void; onToggle: () => void;
}) {
  const sender = mail.fromName || mail.fromAddr;
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 60000); return () => window.clearInterval(t); }, []);
  return (
    <motion.div
      layout="position"
      initial={stagger ? { opacity: 0, y: 10 } : { opacity: 0, height: 0, filter: 'blur(4px)' }}
      animate={{ opacity: 1, y: 0, height: 'auto', filter: 'blur(0px)' }}
      exit={{ opacity: 0, height: 0, filter: 'blur(4px)', transition: { duration: 0.22, ease } }}
      transition={stagger ? { ...spring, delay: Math.min(index, 12) * 0.028 } : { ...spring, opacity: { duration: 0.25 } }}
      style={{ overflow: 'hidden' }}
    >
      <div
        className={`mail-row ${mail.unread ? 'unread' : ''}`}
        data-active={active}
        onClick={onOpen}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && onOpen()}
        style={{ marginTop: 2 }}
      >
        <span className="row-bg" />
        {active && <motion.span layoutId="row-active" className="row-active" transition={spring} />}
        <AnimatePresence>
          {checked && !active && (
            <motion.span className="row-checked" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} />
          )}
        </AnimatePresence>
        <AnimatePresence>
          {mail.unread && (
            <motion.span className="unread-dot" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring} />
          )}
        </AnimatePresence>
        <span
          className="row-lead"
          onClick={(e) => { e.stopPropagation(); onToggle(); }}
          role="checkbox"
          aria-checked={checked}
          aria-label="选择"
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {selectMode ? (
              <motion.span key="cb" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} transition={spring} style={{ display: 'grid' }}>
                <Checkbox on={checked} />
              </motion.span>
            ) : (
              <motion.span key="av" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }} transition={spring} style={{ display: 'grid' }}>
                <Avatar name={initials(sender)} hue={hueFor(mail.fromAddr)} />
              </motion.span>
            )}
          </AnimatePresence>
        </span>
        <div className="row-body">
          <div className="row-top">
            <span className="row-from"><Highlight text={sender} q={query} /></span>
            <span className="row-time tnum">{relativeTime(mail.date, now)}</span>
          </div>
          <div className="row-subject"><Highlight text={mail.subject} q={query} /></div>
          <div className="row-snippet"><Highlight text={snippetAround(mail.snippet, query) || '（无正文）'} q={query} /></div>
          {(showTo || mail.attachments.length > 0 || mail.code || mail.deletedAt) && (
            <div className="row-meta">
              {mail.deletedAt && <span className="deleted-chip">{relativeTime(mail.deletedAt, now)}删除</span>}
              {mail.code && <CodeChip code={mail.code} />}
              {showTo && <span className="to-chip"><Highlight text={mail.prefix} q={query} /></span>}
              {mail.attachments.length > 0 && (
                <span className="faint" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 12 }}>
                  <Icon.Paperclip size={12} />{mail.attachments.length}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}

/** Wraps each search term match in <mark>. */
function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const terms = q.split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!terms.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(${terms.join('|')})`, 'gi'));
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <mark key={i} className="hl">{p}</mark> : p))}
    </>
  );
}

/** When the match is deep in the body, show the snippet around it. */
function snippetAround(snippet: string, q: string) {
  const t = q.split(/\s+/)[0];
  if (!t) return snippet;
  const i = snippet.toLowerCase().indexOf(t);
  return i > 40 ? '…' + snippet.slice(i - 20) : snippet;
}

function CodeChip({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <motion.button
      className="code-chip"
      data-copied={copied}
      whileTap={{ scale: 0.94 }}
      onClick={async (e) => {
        e.stopPropagation();
        try { await navigator.clipboard.writeText(code); } catch { /* ignore */ }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1400);
      }}
      title="复制验证码"
    >
      <SwapText k={copied ? 'y' : 'n'}>
        {copied ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon.Check size={11} />已复制</span> : <span className="tnum">{code}</span>}
      </SwapText>
    </motion.button>
  );
}

function SearchBar(p: {
  inputRef: RefObject<HTMLInputElement | null>;
  query: string; onQuery: (q: string) => void;
  filter: MailFilter; onFilter: (f: MailFilter) => void;
  searching: boolean; resultCount: number; scanned: number; total: number | null; scanning: boolean; disabled: boolean;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <div className="searchbar">
      <motion.div
        className="search-field"
        data-focused={focused}
        animate={{ boxShadow: focused ? 'inset 0 0 0 1.5px var(--ink), 0 0 0 4px rgba(127,127,120,.12)' : 'inset 0 0 0 0px transparent' }}
        transition={{ duration: 0.18 }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ color: 'var(--text-3)', flex: 'none' }}>
          <circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" />
        </svg>
        <input
          ref={p.inputRef}
          value={p.query}
          onChange={(e) => p.onQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => { if (e.key === 'Escape') { p.onQuery(''); (e.target as HTMLInputElement).blur(); } }}
          placeholder="搜索主题、发件人、正文、附件"
          aria-label="搜索邮件"
          disabled={p.disabled}
        />
        <AnimatePresence initial={false} mode="popLayout">
          {p.query ? (
            <motion.button
              key="x"
              className="btn-icon"
              style={{ width: 22, height: 22, display: 'grid', placeItems: 'center', borderRadius: 6 }}
              initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }}
              transition={spring}
              onClick={() => { p.onQuery(''); p.inputRef.current?.focus(); }}
              aria-label="清空搜索"
            >
              <Icon.Close size={13} />
            </motion.button>
          ) : (
            !focused && (
              <motion.span key="k" className="kbd desktop-only" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>/</motion.span>
            )
          )}
        </AnimatePresence>
      </motion.div>
      <div className="filter-row">
        <Segmented<MailFilter>
          value={p.filter}
          onChange={p.onFilter}
          size="sm"
          options={[
            { value: 'all', label: '全部' },
            { value: 'unread', label: '未读' },
            { value: 'attach', label: '附件' },
            { value: 'code', label: '验证码' },
          ]}
        />
        <AnimatePresence initial={false}>
          {p.searching && (
            <motion.span
              className="result-count"
              initial={{ opacity: 0, x: 6, filter: 'blur(3px)' }}
              animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
              exit={{ opacity: 0, x: 6, filter: 'blur(3px)' }}
              transition={{ duration: 0.2 }}
            >
              {p.scanning ? <span className="spinner" style={{ width: 11, height: 11 }} /> : null}
              <NumberRoll value={p.resultCount} /> 条
            </motion.span>
          )}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {p.scanning && p.total ? (
          <motion.div className="scan-track" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { delay: 0.2 } }}>
            <motion.div
              className="scan-bar"
              initial={false}
              animate={{ scaleX: Math.min(1, p.scanned / Math.min(p.total, SCAN_CAP)) }}
              transition={softSpringT}
            />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

const softSpringT = { type: 'spring' as const, stiffness: 200, damping: 30 };

function NoResults({ q, filter, onClear }: { q: string; filter: MailFilter; onClear: () => void }) {
  const label = { all: '', unread: '未读', attach: '带附件', code: '含验证码' }[filter];
  return (
    <motion.div
      initial={{ opacity: 0, y: 8, filter: 'blur(4px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      exit={{ opacity: 0, filter: 'blur(4px)' }}
      transition={{ duration: 0.3, ease }}
      style={{ textAlign: 'center', padding: '48px 24px', color: 'var(--text-3)' }}
    >
      <div style={{ color: 'var(--text-2)', fontWeight: 500 }}>
        {q ? <>没有找到「{q}」</> : `没有${label}邮件`}
      </div>
      <div style={{ fontSize: 13, marginTop: 2 }}>{q && label ? `在${label}邮件中` : '换个关键词试试'}</div>
      <button className="btn btn-sm btn-outline" style={{ marginTop: 14 }} onClick={onClear}>清除筛选</button>
    </motion.div>
  );
}

function SkeletonRows() {
  return (
    <div style={{ padding: '4px 8px' }}>
      {Array.from({ length: 7 }).map((_, i) => (
        <motion.div
          key={i}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 - i * 0.11 }}
          transition={{ delay: i * 0.04 }}
          style={{ display: 'flex', gap: 12, padding: '12px 12px' }}
        >
          <span className="skeleton" style={{ width: 36, height: 36, borderRadius: '50%', flex: 'none' }} />
          <div style={{ flex: 1, display: 'grid', gap: 7, paddingTop: 2 }}>
            <span className="skeleton" style={{ height: 10, width: '45%' }} />
            <span className="skeleton" style={{ height: 10, width: '80%' }} />
            <span className="skeleton" style={{ height: 10, width: '62%' }} />
          </div>
        </motion.div>
      ))}
    </div>
  );
}

function EmptyList({ isConsole, isBin, folder, address }: { isConsole: boolean; isBin: boolean; folder: Folder; address: string }) {
  const text = isBin ? '删除的邮件会先放在这里，可以随时恢复' : !isConsole ? '发往这个地址的邮件会自动出现在这里'
    : folder.kind === 'unknown' ? '发给未创建前缀的邮件会出现在这里'
      : folder.kind === 'address' ? `还没有发给 ${folder.name} 的邮件` : '域名下收到的所有邮件都会出现在这里';
  return (
    <motion.div {...{ initial: { opacity: 0, y: 8, filter: 'blur(4px)' }, animate: { opacity: 1, y: 0, filter: 'blur(0px)' } }}
      transition={{ duration: 0.35, ease }}
      style={{ textAlign: 'center', padding: '56px 24px', color: 'var(--text-3)' }}>
      <div style={{ width: 52, height: 52, borderRadius: 16, background: 'var(--surface)', display: 'grid', placeItems: 'center', margin: '0 auto 12px' }}>
        <Icon.Inbox size={22} />
      </div>
      <div style={{ color: 'var(--text-2)', fontWeight: 500 }}>{isBin ? '回收站是空的' : '还没有邮件'}</div>
      <div style={{ fontSize: 13, marginTop: 2 }}>{text}</div>
      {address && <div style={{ marginTop: 14, display: 'flex', justifyContent: 'center' }}><CopyButton text={address} label="复制我的地址" /></div>}
    </motion.div>
  );
}

function LoadMore({ loading, onVisible }: { loading: boolean; onVisible: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver((es) => es[0].isIntersecting && onVisible(), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [onVisible]);
  return (
    <div ref={ref} className="load-more">
      <button className="btn btn-sm btn-ghost" onClick={onVisible} disabled={loading}>
        {loading ? <><span className="spinner" />加载中</> : '加载更多'}
      </button>
    </div>
  );
}

/** Ids the console has opened, persisted per browser. Keyed by id + receive time (ids can be reused). */
const consoleRead = (() => {
  const KEY = 'dm.consoleRead';
  const keyOf = (m: Mail) => `${m.id}:${m.date.getTime()}`;
  let set = new Set<string>();
  try { set = new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { /* storage unavailable */ }
  return {
    has: (m: Mail) => set.has(keyOf(m)),
    add: (m: Mail) => {
      set.add(keyOf(m));
      const list = [...set].slice(-3000);
      set = new Set(list);
      try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* ignore */ }
    },
    remove: (m: Mail) => {
      set.delete(keyOf(m));
      try { localStorage.setItem(KEY, JSON.stringify([...set])); } catch { /* ignore */ }
    },
  };
})();

function useMedia(q: string) {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}
