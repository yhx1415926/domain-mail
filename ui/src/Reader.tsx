import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import {
  buildSrcDoc, downloadAttachment, downloadRaw, fileKind, formatSize, fullTime, hueFor, initials, type Mail,
} from './mail';
import { Avatar, CopyButton, ease, Icon, Menu, spring, useToast } from './ui';

export function Reader({ mail, showTo, onDelete, onToggleUnread, onRestore, onBack }: {
  mail: Mail | null;
  showTo: boolean;
  onDelete: (m: Mail) => void;
  onToggleUnread: (m: Mail) => void;
  /** Recycle bin only. */
  onRestore?: (m: Mail) => void;
  onBack?: () => void;
}) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      {mail ? (
        <motion.div
          key={mail.id}
          className="scroll"
          initial={{ opacity: 0, filter: 'blur(8px)', y: 10 }}
          animate={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
          exit={{ opacity: 0, filter: 'blur(8px)', y: -6, transition: { duration: 0.16 } }}
          transition={{ duration: 0.34, ease }}
          style={{ display: 'flex', flexDirection: 'column' }}
        >
          <ReaderContent mail={mail} showTo={showTo} onDelete={onDelete} onToggleUnread={onToggleUnread} onRestore={onRestore} onBack={onBack} />
        </motion.div>
      ) : (
        <motion.div
          key="empty"
          className="reader-empty"
          initial={{ opacity: 0, filter: 'blur(6px)' }}
          animate={{ opacity: 1, filter: 'blur(0px)' }}
          exit={{ opacity: 0, filter: 'blur(6px)' }}
          transition={{ duration: 0.3 }}
        >
          <div>
            <div className="ico"><Icon.Mail size={22} /></div>
            <div style={{ color: 'var(--text-2)', fontWeight: 500 }}>选择一封邮件</div>
            <div style={{ fontSize: 13, marginTop: 2 }}>内容会显示在这里</div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function ReaderContent({ mail, showTo, onDelete, onToggleUnread, onRestore, onBack }: {
  mail: Mail;
  showTo: boolean;
  onDelete: (m: Mail) => void;
  onToggleUnread: (m: Mail) => void;
  onRestore?: (m: Mail) => void;
  onBack?: () => void;
}) {
  const sender = mail.fromName || mail.fromAddr;
  const [menu, setMenu] = useState(false);
  const [plain, setPlain] = useState(false);
  const toast = useToast();
  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); } catch { /* ignore */ }
    toast.show({ message: `已复制${what}`, icon: <Icon.Check size={16} />, duration: 1800 });
  };
  return (
    <>
      <div className="reader-head">
        {onBack && (
          <button className="btn btn-ghost btn-sm mobile-only" onClick={onBack} style={{ marginLeft: -8, marginBottom: 10 }}>
            <Icon.Back size={15} />返回
          </button>
        )}
        <h2 className="reader-subject">{mail.subject}</h2>
        <div className="reader-from">
          <Avatar name={initials(sender)} hue={hueFor(mail.fromAddr)} size={40} />
          <div className="names">
            <div className="n1">{sender}</div>
            <div className="n2">
              {mail.fromName ? `${mail.fromAddr} · ` : ''}
              {showTo ? <>发给 <span style={{ color: 'var(--text)' }}>{mail.address}</span> · </> : null}
              {fullTime(mail.date)}
            </div>
          </div>
          <div className="reader-actions">
            {onRestore && (
              <motion.button className="btn btn-sm btn-outline" whileTap={{ scale: 0.95 }} onClick={() => onRestore(mail)}
                title="恢复到原邮箱" style={{ marginRight: 4 }}>
                <Icon.Restore size={14} />恢复
              </motion.button>
            )}
            {!onRestore && <motion.button
              className="btn-icon"
              whileTap={{ scale: 0.9 }}
              onClick={() => onToggleUnread(mail)}
              aria-label={mail.unread ? '标为已读' : '标为未读'}
              title={mail.unread ? '标为已读 (u)' : '标为未读 (u)'}
              style={{ display: 'grid', placeItems: 'center', position: 'relative' }}
            >
              <Icon.Mail size={17} />
              <AnimatePresence>
                {mail.unread && (
                  <motion.span
                    initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring}
                    style={{ position: 'absolute', top: 6, right: 6, width: 7, height: 7, borderRadius: '50%', background: 'var(--blue)', boxShadow: '0 0 0 2px var(--card)' }}
                  />
                )}
              </AnimatePresence>
            </motion.button>}
            <motion.button
              className="btn-icon"
              whileTap={{ scale: 0.9 }}
              onClick={() => onDelete(mail)}
              aria-label={onRestore ? '彻底删除' : '删除'}
              title={onRestore ? '彻底删除 (Del)' : '移到回收站 (Del)'}
              style={{ display: 'grid', placeItems: 'center' }}
            >
              <Icon.Bin size={17} />
            </motion.button>
            <div style={{ position: 'relative' }}>
              <button className="btn-icon" onClick={() => setMenu((m) => !m)} aria-label="更多" aria-haspopup="menu"
                style={{ display: 'grid', placeItems: 'center' }}>
                <Icon.More size={17} />
              </button>
              <Menu open={menu} onClose={() => setMenu(false)} top={36}>
                <button className="menu-item" onClick={() => { setMenu(false); copy(mail.fromAddr, '发件人地址'); }}>
                  <Icon.Copy size={15} />复制发件人地址
                </button>
                {mail.html && mail.text && (
                  <button className="menu-item" onClick={() => { setMenu(false); setPlain((v) => !v); }}>
                    <Icon.Eye size={15} />{plain ? '显示原始排版' : '显示纯文本'}
                  </button>
                )}
                <button className="menu-item" onClick={() => { setMenu(false); downloadRaw(mail); }}>
                  <Icon.Download size={15} />下载原始邮件 (.eml)
                </button>
              </Menu>
            </div>
          </div>
        </div>
      </div>
      <div className="reader-body">
        {mail.deletedAt && (
          <motion.div className="bin-banner" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={spring}>
            <Icon.Bin size={15} />
            <span>
              {fullTime(mail.deletedAt)} 被 <b>{mail.deletedBy?.includes('@') ? mail.deletedBy : '管理员'}</b> 删除 · 原邮箱 <b>{mail.address}</b>
            </span>
          </motion.div>
        )}
        {mail.code && <CodeCard code={mail.code} />}
        {mail.attachments.length > 0 && (
          <div className="attach-grid">
            {mail.attachments.map((a, i) => {
              const k = fileKind(a.filename, a.mimeType);
              return (
                <motion.button
                  key={i}
                  className="attach"
                  onClick={() => downloadAttachment(a)}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...spring, delay: 0.05 + i * 0.04 }}
                  whileTap={{ scale: 0.98 }}
                  title={`下载 ${a.filename}`}
                >
                  <span className={`file-chip tone-${k.tone}`}>{k.label}</span>
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <div className="t1">{a.filename}</div>
                    <div className="t2">{formatSize(a.size)}</div>
                  </span>
                  <Icon.Download size={15} style={{ color: 'var(--text-3)', flex: 'none' }} />
                </motion.button>
              );
            })}
          </div>
        )}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={plain ? 'plain' : 'rich'}
            initial={{ opacity: 0, filter: 'blur(4px)' }}
            animate={{ opacity: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, filter: 'blur(4px)' }}
            transition={{ duration: 0.2 }}
          >
            {mail.html && !plain ? <MailFrame html={mail.html} /> : <pre className="reader-text">{mail.text || '（无正文）'}</pre>}
          </motion.div>
        </AnimatePresence>
      </div>
    </>
  );
}

function CodeCard({ code }: { code: string }) {
  return (
    <motion.div
      className="code-card"
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ ...spring, delay: 0.05 }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="lbl">验证码</div>
        <div className="val" aria-label={code}>
          {code.split('').map((c, i) => (
            <motion.span
              key={i}
              className="code-digit"
              initial={{ opacity: 0, y: 10, filter: 'blur(4px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              transition={{ ...spring, delay: 0.12 + i * 0.045 }}
            >
              {c}
            </motion.span>
          ))}
        </div>
      </div>
      <CopyButton text={code} dark />
    </motion.div>
  );
}

/** Renders email HTML inert (no scripts) and grows to fit its content. */
function MailFrame({ html }: { html: string }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(160);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let ro: ResizeObserver | null = null;
    const measure = () => {
      const doc = frame.contentDocument;
      if (!doc?.documentElement) return;
      setHeight(Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0) + 2);
    };
    const onLoad = () => {
      measure();
      setReady(true);
      const doc = frame.contentDocument;
      if (doc?.body && 'ResizeObserver' in window) {
        ro = new ResizeObserver(measure);
        ro.observe(doc.body);
      }
      doc?.querySelectorAll('img').forEach((img) => img.addEventListener('load', measure));
    };
    frame.addEventListener('load', onLoad);
    return () => { frame.removeEventListener('load', onLoad); ro?.disconnect(); };
  }, [html]);

  return (
    <motion.div className="mail-frame-wrap" animate={{ opacity: ready ? 1 : 0 }} transition={{ duration: 0.25 }}>
      <iframe
        ref={ref}
        className="mail-frame"
        title="邮件正文"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={buildSrcDoc(html, false)}
        style={{ height }}
      />
    </motion.div>
  );
}
