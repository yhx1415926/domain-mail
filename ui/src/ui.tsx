import { AnimatePresence, motion, useReducedMotion, type Transition } from 'motion/react';
import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type ReactNode, type SVGProps,
} from 'react';

// ---------- motion presets ----------
export const spring: Transition = { type: 'spring', stiffness: 520, damping: 42, mass: 0.9 };
export const softSpring: Transition = { type: 'spring', stiffness: 300, damping: 32 };
export const ease = [0.22, 1, 0.36, 1] as const;
export const blurIn = {
  initial: { opacity: 0, filter: 'blur(6px)', y: 6 },
  animate: { opacity: 1, filter: 'blur(0px)', y: 0 },
  exit: { opacity: 0, filter: 'blur(6px)', y: -6 },
  transition: { duration: 0.28, ease },
};

// ---------- icons ----------
type IconProps = SVGProps<SVGSVGElement> & { size?: number };
const base = (size = 16) => ({
  width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
});
export const Icon = {
  Mail: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m4 7 8 6 8-6" /></svg>),
  Inbox: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M3 13h5l1.5 2.5h5L16 13h5" /><path d="M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z" /></svg>),
  Question: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="9" /><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8 1c0 1.7-2.4 2.2-2.4 3.7" /><path d="M12 17.2h.01" /></svg>),
  Plus: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M12 5v14M5 12h14" /></svg>),
  Bin: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M4 7h16M9 7V4.8c0-.4.4-.8.8-.8h4.4c.4 0 .8.4.8.8V7M6.5 7l.8 12.2c.1 1 .9 1.8 1.9 1.8h5.6c1 0 1.8-.8 1.9-1.8L17.5 7" /></svg>),
  Check: ({ size, ...p }: IconProps) => (<svg {...base(size)} strokeWidth={2.2} {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>),
  Copy: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-7A2.5 2.5 0 0 0 4 6.5v7A2.5 2.5 0 0 0 6.5 16H8" /></svg>),
  Refresh: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M20 11a8 8 0 0 0-14.6-4.5L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.6 4.5L20 16" /><path d="M20 20v-4h-4" /></svg>),
  Logout: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" /><path d="M10 17l-5-5 5-5M5 12h11" /></svg>),
  Back: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="m15 18-6-6 6-6" /></svg>),
  More: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><circle cx="5" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="19" cy="12" r="1.2" fill="currentColor" /></svg>),
  Key: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2" /></svg>),
  Shield: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M12 3 5 6v5.5c0 4.3 3 7.9 7 9.5 4-1.6 7-5.2 7-9.5V6z" /></svg>),
  At: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="4" /><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" /></svg>),
  Download: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg>),
  Paperclip: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="m20 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9" /></svg>),
  Alert: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="9" /><path d="M12 8v4.5M12 16h.01" /></svg>),
  Eye: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></svg>),
  EyeOff: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M10.6 5.6A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.6 3.3M6.6 6.6C3.9 8.3 2.5 12 2.5 12S6 18.5 12 18.5c1.8 0 3.3-.6 4.6-1.3M3 3l18 18M9.9 9.9a2.8 2.8 0 0 0 4.2 4.2" /></svg>),
  Arrow: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M5 12h14M13 6l6 6-6 6" /></svg>),
  Forward: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="m14 5 6 6-6 6" /><path d="M20 11H10a6 6 0 0 0-6 6v2" /></svg>),
  ForwardOff: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="m14 5 6 6-6 6" /><path d="M20 11h-6M9 11.1A6 6 0 0 0 4 17v2M4 4l16 16" /></svg>),
  Folder: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6l2.4 2.5h7A2.5 2.5 0 0 1 21 10v6.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z" /></svg>),
  FolderPlus: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6l2.4 2.5h7A2.5 2.5 0 0 1 21 10v6.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z" /><path d="M12 10.8v5M9.5 13.3h5" /></svg>),
  Chevron: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="m9 6 6 6-6 6" /></svg>),
  Edit: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13 7 4 4" /></svg>),
  Select: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><rect x="4" y="4" width="16" height="16" rx="4" /><path d="m8.5 12 2.5 2.5 4.5-5" /></svg>),
  Restore: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.6" /><path d="M4 4v4.6h4.6" /><path d="M12 8v4l3 2" /></svg>),
  Close: ({ size, ...p }: IconProps) => (<svg {...base(size)} {...p}><path d="M6 6l12 12M18 6 6 18" /></svg>),
};

// ---------- segmented control with sliding pill ----------
export function Segmented<T extends string>({
  value, onChange, options, size,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  size?: 'sm';
}) {
  const id = useId();
  return (
    <div className="segmented" role="group" style={size === 'sm' ? { padding: 2 } : undefined}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          style={size === 'sm' ? { height: 28, padding: '0 11px', fontSize: 13 } : undefined}
        >
          {value === o.value && <motion.span layoutId={`seg-${id}`} className="seg-pill" transition={spring} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- rolling number (digits blur-slide on change) ----------
export function NumberRoll({ value, className }: { value: number; className?: string }) {
  const prev = useRef(value);
  const dir = value >= prev.current ? 1 : -1;
  useEffect(() => { prev.current = value; }, [value]);
  const digits = String(value).split('');
  return (
    <span className={`tnum ${className ?? ''}`} style={{ display: 'inline-flex', overflow: 'hidden', verticalAlign: 'bottom' }}>
      {digits.map((d, i) => (
        <span key={digits.length - i} style={{ position: 'relative', display: 'inline-block' }}>
          <AnimatePresence mode="popLayout" initial={false} custom={dir}>
            <motion.span
              key={d}
              custom={dir}
              style={{ display: 'inline-block' }}
              variants={{
                enter: (c: number) => ({ y: c > 0 ? '70%' : '-70%', opacity: 0, filter: 'blur(3px)' }),
                center: { y: '0%', opacity: 1, filter: 'blur(0px)' },
                exit: (c: number) => ({ y: c > 0 ? '-70%' : '70%', opacity: 0, filter: 'blur(3px)' }),
              }}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.32, ease }}
            >
              {d}
            </motion.span>
          </AnimatePresence>
        </span>
      ))}
    </span>
  );
}

// ---------- text that blur-crossfades when it changes ----------
export function SwapText({ children, k, className }: { children: ReactNode; k: string | number; className?: string }) {
  return (
    <span className={className} style={{ display: 'inline-grid' }}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={k}
          style={{ gridArea: '1/1' }}
          initial={{ opacity: 0, filter: 'blur(4px)', y: 4 }}
          animate={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
          exit={{ opacity: 0, filter: 'blur(4px)', y: -4 }}
          transition={{ duration: 0.25, ease }}
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

// ---------- checkbox with drawn check ----------
export function Checkbox({ on }: { on: boolean }) {
  return (
    <span className="checkbox" data-on={on}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round">
        <motion.path
          d="m5 12.5 4.5 4.5L19 7.5"
          initial={false}
          animate={{ pathLength: on ? 1 : 0, opacity: on ? 1 : 0 }}
          transition={{ duration: 0.22, ease }}
        />
      </svg>
    </span>
  );
}

// ---------- copy button that morphs into "已复制" ----------
export function CopyButton({ text, label = '复制', dark }: { text: string; label?: string; dark?: boolean }) {
  const [copied, setCopied] = useState(false);
  const t = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(t.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.clearTimeout(t.current);
    t.current = window.setTimeout(() => setCopied(false), 1800);
  };
  return (
    <motion.button
      type="button"
      layout
      transition={spring}
      onClick={copy}
      className={`btn btn-sm ${copied || dark ? 'btn-primary' : 'btn-outline'}`}
      style={{ borderRadius: 9 }}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={copied ? 'y' : 'n'}
          initial={{ opacity: 0, scale: 0.6, filter: 'blur(3px)' }}
          animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
          exit={{ opacity: 0, scale: 0.6, filter: 'blur(3px)' }}
          transition={{ duration: 0.2 }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          {copied ? <Icon.Check size={14} /> : <Icon.Copy size={14} />}
          {copied ? '已复制' : label}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

// ---------- avatar ----------
export function Avatar({ name, hue, size = 36 }: { name: string; hue: number; size?: number }) {
  return (
    <span
      className="avatar"
      style={{
        width: size, height: size, fontSize: size * 0.4,
        background: `hsl(${hue} 60% 92% / var(--av-a, 1))`,
        color: `hsl(${hue} 45% 34%)`,
      }}
    >
      {name}
    </span>
  );
}

// ---------- toasts with undo ----------
interface ToastItem {
  id: number;
  message: ReactNode;
  icon?: ReactNode;
  undo?: () => void;
  duration: number;
}
interface ToastApi {
  show: (t: { message: ReactNode; icon?: ReactNode; undo?: () => void; duration?: number }) => number;
  dismiss: (id: number) => void;
}
const ToastCtx = createContext<ToastApi | null>(null);
export const useToast = () => {
  const c = useContext(ToastCtx);
  if (!c) throw new Error('ToastProvider missing');
  return c;
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const show = useCallback<ToastApi['show']>((t) => {
    const id = ++seq.current;
    const item: ToastItem = { id, duration: t.duration ?? 3200, ...t };
    setItems((xs) => [...xs.slice(-2), item]);
    window.setTimeout(() => dismiss(id), item.duration);
    return id;
  }, [dismiss]);
  return (
    <ToastCtx.Provider value={{ show, dismiss }}>
      {children}
      <div className="toast-layer" aria-live="polite">
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <motion.div
              key={t.id}
              layout
              className={`toast ${t.undo ? '' : 'plain'}`}
              initial={{ opacity: 0, y: 24, scale: 0.94, filter: 'blur(6px)' }}
              animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
              exit={{ opacity: 0, y: 10, scale: 0.96, filter: 'blur(6px)', transition: { duration: 0.18 } }}
              transition={spring}
            >
              {t.icon && <span className="t-ico">{t.icon}</span>}
              <span>{t.message}</span>
              {t.undo && (
                <button
                  className="btn btn-sm t-undo"
                  onClick={() => { t.undo?.(); dismiss(t.id); }}
                >
                  撤销
                </button>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastCtx.Provider>
  );
}

// ---------- dialog ----------
export function Dialog({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <motion.div
            className="card dialog"
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0, scale: 0.95, y: 10, filter: 'blur(6px)' }}
            animate={{ opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, scale: 0.97, y: 6, filter: 'blur(4px)' }}
            transition={spring}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ---------- popover menu ----------
export function Menu({
  open, onClose, children, align = 'right', top = 38,
}: { open: boolean; onClose: () => void; children: ReactNode; align?: 'left' | 'right'; top?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const id = window.setTimeout(() => document.addEventListener('mousedown', onDown));
    window.addEventListener('keydown', onKey);
    return () => { window.clearTimeout(id); document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={ref}
          className="popover"
          style={{ top, [align]: 0, transformOrigin: align === 'right' ? 'top right' : 'top left' }}
          initial={{ opacity: 0, scale: 0.94, y: -4, filter: 'blur(4px)' }}
          animate={{ opacity: 1, scale: 1, y: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, scale: 0.96, y: -2, filter: 'blur(3px)', transition: { duration: 0.12 } }}
          transition={spring}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ---------- animated height (accordion) ----------
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={reduce ? { duration: 0 } : { height: softSpring, opacity: { duration: 0.2 } }}
          style={{ overflow: 'hidden' }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Spinner() {
  return <span className="spinner" aria-hidden />;
}
