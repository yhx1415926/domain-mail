import { useState, type FormEvent } from 'react';
import type { Address, AddressGroup } from './api';
import { Checkbox, Dialog, Icon } from './ui';

export const groupOf = (groups: AddressGroup[], address: string) =>
  groups.find((g) => g.addresses.includes(address.toLowerCase()));

/** `previous` is the name of the group being edited, or null for a new one. */
export interface GroupDraft extends AddressGroup { previous: string | null }

/** New groups do not forward, so whatever is added to them stays out of the external mailbox. */
export const newGroup = (addresses: string[] = []): GroupDraft => ({ previous: null, name: '', forward: false, addresses });

/** Creates or edits a group: its name, whether it forwards, and which prefixes belong to it. */
export function GroupDialog({ draft, onClose, ...rest }: {
  draft: GroupDraft | null;
  addresses: Address[];
  groups: AddressGroup[];
  targets: string[];
  onClose: () => void;
  onSave: (draft: GroupDraft) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const save = async (next: GroupDraft) => {
    setBusy(true);
    await rest.onSave(next);
    setBusy(false);
  };
  return (
    <Dialog open={!!draft} onClose={() => !busy && onClose()}>
      {draft && <GroupForm draft={draft} {...rest} busy={busy} onClose={onClose} onSave={save} />}
    </Dialog>
  );
}

function GroupForm({ draft, addresses, groups, targets, busy, onClose, onSave }: {
  draft: GroupDraft;
  addresses: Address[];
  groups: AddressGroup[];
  targets: string[];
  busy: boolean;
  onClose: () => void;
  onSave: (draft: GroupDraft) => void;
}) {
  const [name, setName] = useState(draft.name);
  const [forward, setForward] = useState(draft.forward);
  const [members, setMembers] = useState(() => new Set(draft.addresses));
  const trimmed = name.trim();
  const taken = trimmed !== draft.previous && groups.some((g) => g.name === trimmed);
  const manyDomains = new Set(addresses.map((a) => a.name.split('@')[1])).size > 1;

  const toggle = (address: string) => setMembers((cur) => {
    const next = new Set(cur);
    if (!next.delete(address)) next.add(address);
    return next;
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (trimmed && !taken && !busy) onSave({ previous: draft.previous, name: trimmed, forward, addresses: [...members] });
  };

  return (
    <form onSubmit={submit}>
      <h3>{draft.previous === null ? '新建分组' : '编辑分组'}</h3>
      <input className={`input ${taken ? 'invalid' : ''}`} style={{ marginTop: 12 }} autoFocus maxLength={30}
        placeholder="分组名称，例如 购物" aria-label="分组名称" value={name} onChange={(e) => setName(e.target.value)} />
      {taken && <div style={{ color: 'var(--red-text)', fontSize: 12.5, margin: '6px 2px 0' }}>已经有同名的分组</div>}
      <button type="button" role="checkbox" aria-checked={!forward} className="menu-item group-switch" onClick={() => setForward((f) => !f)}>
        <Checkbox on={!forward} />
        <span>
          不转发这个分组的邮件
          <span className="group-note">
            {targets.length ? `只存在平台里，不发到 ${targets.join('、')}` : '目前没有设置转发地址，设置后生效'}
          </span>
        </span>
      </button>
      <div className="label" style={{ margin: '14px 0 4px 2px' }}>选择前缀 · 已选 {members.size}</div>
      <div className="group-picker">
        {addresses.map((a) => {
          const key = a.name.toLowerCase();
          const on = members.has(key);
          const other = groupOf(groups, key)?.name;
          return (
            <button key={a.id} type="button" role="checkbox" aria-checked={on} className="menu-item" onClick={() => toggle(key)}>
              <Checkbox on={on} />
              <span className="grow">{manyDomains ? a.name : a.name.split('@')[0]}</span>
              {other && other !== draft.previous && (
                <span className="group-hint">{on ? `从「${other}」移过来` : `在「${other}」`}</span>
              )}
            </button>
          );
        })}
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>取消</button>
        <button type="submit" className={`btn btn-primary ${busy ? 'shimmer' : ''}`} disabled={!trimmed || taken || busy}>
          {busy ? '保存中…' : '保存'}
        </button>
      </div>
    </form>
  );
}

/** Moves one prefix to another group, out of its group, or into a new one. */
export function MoveDialog({ address, groups, onClose, onMove, onCreate }: {
  address: Address | null;
  groups: AddressGroup[];
  onClose: () => void;
  onMove: (a: Address, group: AddressGroup | null) => void;
  onCreate: (a: Address) => void;
}) {
  const current = address && groupOf(groups, address.name);
  return (
    <Dialog open={!!address} onClose={onClose}>
      {address && (
        <>
          <h3>把 {address.name.split('@')[0]} 移到</h3>
          <div className="group-picker" style={{ marginTop: 10 }}>
            {groups.map((g) => (
              <button key={g.name} className="menu-item" disabled={g === current} onClick={() => onMove(address, g)}>
                <Icon.Folder size={15} />
                <span className="grow">{g.name}</span>
                <span className="group-hint">{g === current ? '当前分组' : g.forward ? '' : '不转发'}</span>
              </button>
            ))}
            {current && (
              <button className="menu-item" onClick={() => onMove(address, null)}><Icon.Close size={15} />移出分组</button>
            )}
            <button className="menu-item" onClick={() => onCreate(address)}><Icon.Plus size={15} />新建分组…</button>
          </div>
          <div className="dialog-actions">
            <button className="btn btn-outline" onClick={onClose}>取消</button>
          </div>
        </>
      )}
    </Dialog>
  );
}
