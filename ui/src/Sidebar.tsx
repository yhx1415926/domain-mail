import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, randomPassword, type Address, type AddressGroup, type Session } from './api';
import { GroupDialog, groupOf, MoveDialog, newGroup, type GroupDraft } from './Groups';
import { hueFor } from './mail';
import {
  Collapse, CopyButton, Dialog, Icon, Menu, NumberRoll, Spinner, spring, useToast,
} from './ui';

export type Folder = { kind: 'all' } | { kind: 'unknown' } | { kind: 'address'; name: string };

export const folderKey = (f: Folder) => (f.kind === 'address' ? `a:${f.name}` : f.kind);

const COLLAPSED_KEY = 'dm.collapsedGroups';
const loadCollapsed = (): Set<string> => {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
};

const rowMotion = {
  layout: true,
  initial: { opacity: 0, height: 0, filter: 'blur(4px)' },
  animate: { opacity: 1, height: 'auto', filter: 'blur(0px)' },
  exit: { opacity: 0, height: 0, filter: 'blur(4px)' },
  transition: { ...spring, opacity: { duration: 0.2 } },
} as const;

export function Sidebar({
  session, domains, folder, onFolder, addresses, counts, onAddressesChanged,
}: {
  session: Session;
  domains: string[];
  folder: Folder;
  onFolder: (f: Folder) => void;
  addresses: Address[] | null;
  counts: { all: number | null; unknown: number | null };
  onAddressesChanged: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const [createIn, setCreateIn] = useState('');
  const [cred, setCred] = useState<{ address: string; password: string; title: string } | null>(null);
  /** An address id, or the name of a group. */
  const [menuFor, setMenuFor] = useState<number | string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Address | null>(null);
  const [resetting, setResetting] = useState<Address | null>(null);
  const [prefixFilter, setPrefixFilter] = useState('');
  /** Null until loaded; everything about groups stays hidden until then. */
  const [groupInfo, setGroupInfo] = useState<{ targets: string[]; groups: AddressGroup[] } | null>(null);
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const [groupDraft, setGroupDraft] = useState<GroupDraft | null>(null);
  const [moving, setMoving] = useState<Address | null>(null);
  const toast = useToast();
  const { show: showToast } = toast; // stable, unlike the toast object itself
  const current = folderKey(folder);
  const groups = groupInfo?.groups ?? [];
  const targets = groupInfo?.targets ?? [];

  const loadGroups = useCallback(async () => setGroupInfo(await api.addressGroups(session)), [session]);
  useEffect(() => {
    loadGroups().catch((e) => showToast({ message: `分组加载失败：${(e as Error).message}`, icon: <Icon.Alert size={16} /> }));
  }, [loadGroups, showToast]);

  /** Runs a change and reports the result; returns whether it succeeded. */
  const apply = async (change: () => Promise<unknown>, message: string, undo?: () => void) => {
    setMenuFor(null);
    try {
      await change();
      toast.show({ message, icon: <Icon.Check size={16} />, undo, duration: undo ? 6000 : undefined });
      return true;
    } catch (e) {
      toast.show({ message: `设置失败：${(e as Error).message}`, icon: <Icon.Alert size={16} /> });
      return false;
    }
  };

  const saveGroup = async (draft: GroupDraft, message: string) => apply(async () => {
    await api.saveGroup(session, draft, draft.previous);
    await loadGroups();
  }, message);

  const moveToGroup = (address: string, group: AddressGroup | null) => apply(async () => {
    await api.moveToGroup(session, address, group?.name ?? null);
    await loadGroups();
  }, !group ? `已移出分组${targets.length ? '，新邮件会转发' : ''}`
    : `已移到「${group.name}」${targets.length ? (group.forward ? '，新邮件会转发' : '，新邮件不转发') : ''}`);

  const dissolveGroup = (group: AddressGroup) => apply(async () => {
    await api.deleteGroup(session, group.name);
    await loadGroups();
  }, `已解散「${group.name}」${targets.length && !group.forward ? '，这些前缀会恢复转发' : ''}`,
  () => saveGroup({ ...group, previous: null }, `已恢复分组「${group.name}」`));

  const startCreating = (group: string) => {
    setMenuFor(null);
    setCred(null);
    setCreateIn(group);
    setCreating(true);
  };

  const toggleCollapsed = (name: string) => setCollapsed((cur) => {
    const next = new Set(cur);
    if (!next.delete(name)) next.add(name);
    try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next])); } catch { /* storage unavailable */ }
    return next;
  });

  const resetPassword = async (a: Address) => {
    setMenuFor(null);
    setResetting(a);
    try {
      const pw = randomPassword();
      await api.consoleResetPassword(session, a.id, pw);
      setCred({ address: a.name, password: pw, title: '密码已重置' });
    } catch (e) {
      toast.show({ message: `重置失败：${(e as Error).message}`, icon: <Icon.Alert size={16} /> });
    } finally {
      setResetting(null);
    }
  };

  const renderAddress = (a: Address) => {
    const prefix = a.name.split('@')[0];
    const hue = hueFor(prefix);
    const group = groupOf(groups, a.name);
    return (
      <motion.div
        key={a.id}
        {...rowMotion}
        className="prefix-row"
        style={{ position: 'relative', paddingLeft: group ? 14 : 0, zIndex: menuFor === a.id ? 20 : undefined }}
      >
        <NavItem
          active={current === `a:${a.name}`}
          onClick={() => onFolder({ kind: 'address', name: a.name })}
          icon={
            <span className="prefix-dot" style={{ background: `hsl(${hue} 60% 92%)`, color: `hsl(${hue} 45% 34%)` }}>
              {prefix.slice(0, 1).toUpperCase()}
            </span>
          }
          label={prefix}
          title={a.name}
          count={a.mail_count}
        />
        <button
          className="btn-icon row-more"
          data-open={menuFor === a.id || resetting?.id === a.id}
          onClick={() => setMenuFor(menuFor === a.id ? null : a.id)}
          aria-label={`${prefix} 的更多操作`}
          aria-haspopup="menu"
        >
          {resetting?.id === a.id ? <Spinner /> : <Icon.More size={15} />}
        </button>
        <Menu open={menuFor === a.id} onClose={() => setMenuFor(null)} top={36}>
          <div style={{ padding: '6px 10px 8px', fontSize: 12, color: 'var(--text-3)' }}>{a.name}</div>
          {groupInfo && (
            <button className="menu-item" onClick={() => {
              setMenuFor(null);
              if (groups.length) setMoving(a);
              else setGroupDraft(newGroup([a.name.toLowerCase()]));
            }}>
              <Icon.Folder size={15} />移到分组
            </button>
          )}
          <button className="menu-item" onClick={() => resetPassword(a)}>
            <Icon.Key size={15} />重置密码
          </button>
          <div className="menu-sep" />
          <button className="menu-item danger" onClick={() => { setMenuFor(null); setConfirmDelete(a); }}>
            <Icon.Bin size={15} />删除前缀
          </button>
        </Menu>
      </motion.div>
    );
  };

  const renderGroup = (group: AddressGroup, members: Address[], open: boolean) => {
    const { name } = group;
    return (
      <motion.div key={`g:${name}`} {...rowMotion} className="prefix-row group-row"
        style={{ position: 'relative', zIndex: menuFor === name ? 20 : undefined }}>
        <button className="nav-item" aria-expanded={open} onClick={() => toggleCollapsed(name)}
          title={group.forward ? name : `${name}（不转发）`}>
          <span className="nav-hover" />
          <motion.span className="nav-icon" style={{ width: 22 }} initial={false} animate={{ rotate: open ? 90 : 0 }} transition={spring}>
            <Icon.Chevron size={14} />
          </motion.span>
          <span className="grow">{name}</span>
          {!group.forward && <span className="nav-mark"><Icon.ForwardOff size={13} role="img" aria-label="不转发" /></span>}
          <NumberRoll value={members.reduce((sum, a) => sum + a.mail_count, 0)} className="nav-count" />
        </button>
        <button className="btn-icon row-more" data-open={menuFor === name} aria-haspopup="menu"
          onClick={() => setMenuFor(menuFor === name ? null : name)} aria-label={`分组 ${name} 的更多操作`}>
          <Icon.More size={15} />
        </button>
        <Menu open={menuFor === name} onClose={() => setMenuFor(null)} top={36}>
          <div style={{ padding: '6px 10px 8px', fontSize: 12, color: 'var(--text-3)' }}>{name} · {group.addresses.length} 个前缀</div>
          <button className="menu-item" onClick={() => startCreating(name)}>
            <Icon.Plus size={15} />在分组里新建前缀
          </button>
          <button className="menu-item" onClick={() => { setMenuFor(null); setGroupDraft({ ...group, previous: name }); }}>
            <Icon.Edit size={15} />编辑分组
          </button>
          <button className="menu-item" onClick={() => saveGroup({ ...group, forward: !group.forward, previous: name },
            group.forward ? `「${name}」的新邮件不再转发` : `「${name}」的新邮件会转发`)}>
            {group.forward ? <><Icon.ForwardOff size={15} />停止转发</> : <><Icon.Forward size={15} />恢复转发</>}
          </button>
          <div className="menu-sep" />
          <button className="menu-item" onClick={() => dissolveGroup(group)}>
            <Icon.Close size={15} />解散分组
          </button>
        </Menu>
      </motion.div>
    );
  };

  const filterText = prefixFilter.trim().toLowerCase();
  const shown = addresses?.filter((a) => a.name.includes(filterText)) ?? [];

  return (
    <div className="pane" style={{ height: '100%' }}>
      <div className="pane-head" style={{ paddingLeft: 20 }}>
        <div>
          <div className="pane-title">邮箱</div>
          <div className="pane-sub">{domains.join('、')}</div>
        </div>
      </div>
      <div className="scroll">
        <LayoutGroup id="nav">
          <div className="side-section">
            <NavItem active={current === 'all'} onClick={() => onFolder({ kind: 'all' })}
              icon={<Icon.Inbox size={17} />} label="全部邮件" count={counts.all} />
          </div>

          <div className="side-label" style={{ padding: '14px 12px 4px 20px' }}>
            <span>前缀{addresses ? ` · ${addresses.length}` : ''}</span>
            <span style={{ display: 'flex', gap: 2 }}>
              {groupInfo && (
                <button className="btn-icon" style={{ width: 26, height: 26, display: 'grid', placeItems: 'center' }}
                  onClick={() => setGroupDraft(newGroup())} aria-label="新建分组" title="新建分组">
                  <Icon.FolderPlus size={15} />
                </button>
              )}
              <motion.button
                className="btn-icon"
                style={{ width: 26, height: 26, display: 'grid', placeItems: 'center' }}
                onClick={() => (creating ? setCreating(false) : startCreating(''))}
                animate={{ rotate: creating ? 45 : 0 }}
                transition={spring}
                aria-label="新建前缀"
                title="新建前缀"
              >
                <Icon.Plus size={15} />
              </motion.button>
            </span>
          </div>

          <Collapse open={creating && !cred}>
            <CreateForm
              session={session}
              domains={domains}
              groups={groups}
              group={createIn}
              onGroup={setCreateIn}
              onCancel={() => setCreating(false)}
              onCreated={async (address, password) => {
                // Show the password first: it cannot be shown again if a later step fails.
                setCred({ address, password, title: '前缀已创建' });
                const group = groups.find((g) => g.name === createIn);
                if (group) await moveToGroup(address, group);
                onAddressesChanged();
              }}
            />
          </Collapse>
          <Collapse open={!!cred}>
            {cred && <CredentialCard {...cred} onDone={() => { setCred(null); setCreating(false); }} />}
          </Collapse>

          <div className="side-section" style={{ paddingTop: 2 }}>
            {addresses && addresses.length > 6 && (
              <div style={{ padding: '0 0 6px' }}>
                <input className="input input-sm" placeholder="筛选前缀" value={prefixFilter}
                  onChange={(e) => setPrefixFilter(e.target.value)} style={{ height: 32 }} />
              </div>
            )}
            <NavItem
              active={current === 'unknown'}
              onClick={() => onFolder({ kind: 'unknown' })}
              icon={<span className="prefix-dot" style={{ background: 'var(--surface-2)', color: 'var(--text-2)' }}>?</span>}
              label="未分配前缀"
              title="发给尚未创建前缀的地址"
              count={counts.unknown}
            />
            {addresses === null && [0, 1, 2].map((i) => (
              <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', height: 38, padding: '0 10px' }}>
                <span className="skeleton" style={{ width: 22, height: 22, borderRadius: 7 }} />
                <span className="skeleton" style={{ height: 10, flex: 1, maxWidth: 110 - i * 18 }} />
              </div>
            ))}
            {addresses?.length === 0 && !creating && (
              <motion.button
                initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                className="nav-item" onClick={() => setCreating(true)}
                style={{ color: 'var(--text-3)', fontWeight: 400 }}
              >
                <span className="nav-icon"><Icon.Plus size={15} /></span>
                <span className="grow">创建第一个前缀</span>
              </motion.button>
            )}
            <AnimatePresence initial={false}>
              {groups.flatMap((group) => {
                const members = shown.filter((a) => groupOf(groups, a.name) === group);
                if (filterText && !members.length) return [];
                const open = !!filterText || !collapsed.has(group.name);
                return [renderGroup(group, members, open), ...(open ? members.map(renderAddress) : [])];
              })}
              {shown.filter((a) => !groupOf(groups, a.name)).map(renderAddress)}
            </AnimatePresence>
          </div>
        </LayoutGroup>
      </div>

      <GroupDialog draft={groupDraft} addresses={addresses ?? []} groups={groups} targets={targets}
        onClose={() => setGroupDraft(null)}
        onSave={async (draft) => {
          if (await saveGroup(draft, draft.previous === null ? `已新建分组「${draft.name}」` : `分组「${draft.name}」已保存`)) setGroupDraft(null);
        }} />
      <MoveDialog address={moving} groups={groups} onClose={() => setMoving(null)}
        onMove={(a, group) => { setMoving(null); moveToGroup(a.name, group); }}
        onCreate={(a) => { setMoving(null); setGroupDraft(newGroup([a.name.toLowerCase()])); }} />
      <DeleteAddressDialog
        address={confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={async (a) => {
          try {
            // Keep the prefix's mail recoverable: move it to the recycle bin first.
            const { moved } = await api.binAddressMails(session, a.name);
            await api.consoleDeleteAddress(session, a.id);
            if (current === `a:${a.name}`) onFolder({ kind: 'all' });
            toast.show({ message: moved ? `已删除 ${a.name}，${moved} 封邮件已移到回收站` : `已删除 ${a.name}`, icon: <Icon.Check size={16} /> });
            onAddressesChanged();
          } catch (e) {
            toast.show({ message: `删除失败：${(e as Error).message}`, icon: <Icon.Alert size={16} /> });
          }
          setConfirmDelete(null);
        }}
      />
    </div>
  );
}

function NavItem({ active, onClick, icon, label, count, title }: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
  count?: number | null;
  title?: string;
}) {
  return (
    <button className="nav-item" aria-current={active} onClick={onClick} title={title}>
      <span className="nav-hover" />
      {active && <motion.span layoutId="nav-active" className="nav-active" transition={spring} />}
      <span className="nav-icon">{icon}</span>
      <span className="grow">{label}</span>
      {count != null && <NumberRoll value={count} className="nav-count" />}
    </button>
  );
}

function CreateForm({ session, domains, groups, group, onGroup, onCancel, onCreated }: {
  session: Session;
  domains: string[];
  groups: AddressGroup[];
  /** Name of the group to create the prefix in, or empty. */
  group: string;
  onGroup: (name: string) => void;
  onCancel: () => void;
  onCreated: (address: string, password: string) => void;
}) {
  const [name, setName] = useState('');
  const [domain, setDomain] = useState(domains[0] ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = name.trim().toLowerCase();
    if (!n || busy) return;
    setBusy(true);
    setErr('');
    try {
      const res = await api.consoleCreateAddress(session, n, domain);
      let password = res.password ?? '';
      if (!password) {
        password = randomPassword();
        await api.consoleResetPassword(session, res.address_id, password);
      }
      setName('');
      onCreated(res.address, password);
    } catch (e) {
      const msg = (e as Error).message;
      setErr(e instanceof ApiError && /exist|已存在|UNIQUE/i.test(msg) ? '这个前缀已经存在' : msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="cred-card" style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          className={`input input-sm ${err ? 'invalid' : ''}`}
          autoFocus
          placeholder="前缀，例如 abc"
          value={name}
          onChange={(e) => { setName(e.target.value); setErr(''); }}
          autoCapitalize="none"
          spellCheck={false}
          style={{ background: 'var(--card)' }}
        />
      </div>
      {domains.length > 1 ? (
        <select className="input input-sm" value={domain} onChange={(e) => setDomain(e.target.value)} style={{ background: 'var(--card)' }}>
          {domains.map((d) => <option key={d} value={d}>@{d}</option>)}
        </select>
      ) : (
        <div style={{ fontSize: 12.5, color: 'var(--text-3)', padding: '0 2px' }}>
          {name.trim() ? <><span style={{ color: 'var(--text)' }}>{name.trim().toLowerCase()}</span>@{domain}</> : `@${domain}`}
        </div>
      )}
      {groups.length > 0 && (
        <select className="input input-sm" aria-label="分组" value={group} onChange={(e) => onGroup(e.target.value)} style={{ background: 'var(--card)' }}>
          <option value="">不分组</option>
          {groups.map((g) => <option key={g.name} value={g.name}>{g.name}{g.forward ? '' : '（不转发）'}</option>)}
        </select>
      )}
      <AnimatePresence>
        {err && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
            style={{ color: 'var(--red-text)', fontSize: 12.5, padding: '0 2px' }}>
            {err}
          </motion.div>
        )}
      </AnimatePresence>
      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>取消</button>
        <button type="submit" className={`btn btn-primary btn-sm ${busy ? 'shimmer' : ''}`} disabled={!name.trim() || busy}>
          {busy ? '创建中…' : '创建'}
        </button>
      </div>
    </form>
  );
}

function CredentialCard({ address, password, title, onDone }: {
  address: string; password: string; title: string; onDone: () => void;
}) {
  return (
    <div className="cred-card">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span className="badge badge-green"><Icon.Check size={12} />{title}</span>
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-3)', margin: '0 0 4px 2px' }}>地址</div>
      <div style={{ fontWeight: 500, fontSize: 13.5, margin: '0 0 10px 2px', wordBreak: 'break-all' }}>{address}</div>
      <div style={{ fontSize: 12, color: 'var(--text-3)', margin: '0 0 4px 2px' }}>密码</div>
      <div className="secret-row" style={{ background: 'var(--card)', height: 40, fontSize: 13.5 }}>
        <span className="v">{password}</span>
        <CopyButton text={password} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, gap: 8 }}>
        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>只显示这一次，请复制给使用者</span>
        <button className="btn btn-outline btn-sm" onClick={onDone}>完成</button>
      </div>
    </div>
  );
}

function DeleteAddressDialog({ address, onClose, onConfirm }: {
  address: Address | null;
  onClose: () => void;
  onConfirm: (a: Address) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={!!address} onClose={() => !busy && onClose()}>
      {address && (
        <>
          <h3>删除前缀 {address.name.split('@')[0]}？</h3>
          <p style={{ marginTop: 6 }}>
            <b style={{ color: 'var(--text)' }}>{address.name}</b> 将无法再登录，
            它已收到的 <b style={{ color: 'var(--text)' }}>{address.mail_count}</b> 封邮件会移到回收站，可以在那里恢复。
          </p>
          <div className="dialog-actions">
            <button className="btn btn-outline" onClick={onClose} disabled={busy}>取消</button>
            <button
              className={`btn btn-primary ${busy ? 'shimmer' : ''}`}
              style={{ background: 'var(--red)', color: '#fff' }}
              disabled={busy}
              onClick={async () => { setBusy(true); await onConfirm(address); setBusy(false); }}
            >
              {busy ? '删除中…' : '删除'}
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
