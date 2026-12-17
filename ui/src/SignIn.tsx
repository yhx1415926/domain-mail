import { AnimatePresence, motion, useAnimate } from 'motion/react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type Session } from './api';
import { Envelope } from './Envelope';
import { Icon, spring, SwapText, ease } from './ui';

type Phase = 'idle' | 'loading' | 'error' | 'success';

const WELCOME = { console: '正在打开管理后台…', bin: '正在打开回收站…', records: '正在打开登录记录…' };

export function SignIn({ domains, title, onSuccess }: {
  domains: string[];
  title: string;
  onSuccess: (s: Session) => void;
}) {
  const [addr, setAddr] = useState('');
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const [welcome, setWelcome] = useState('');
  const [scope, animate] = useAnimate();
  const addrRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const domain = domains[0] ?? '';
  const [field, setField] = useState<'addr' | 'pw'>('addr');

  useEffect(() => {
    const t = window.setTimeout(() => addrRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, []);

  const fullAddress = () => {
    const a = addr.trim().toLowerCase();
    return a.includes('@') || !domain ? a : `${a}@${domain}`;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (phase === 'loading' || phase === 'success') return;
    if (!addr.trim() || !pw) {
      (!addr.trim() ? addrRef : pwRef).current?.focus();
      return;
    }
    setPhase('loading');
    setError('');
    const started = performance.now();
    try {
      const session = await api.signIn(fullAddress(), pw);
      setWelcome(session.role === 'address' ? `${session.address}，正在打开收件箱…` : WELCOME[session.role]);
      await wait(Math.max(0, 450 - (performance.now() - started)));
      setPhase('success');
      window.setTimeout(() => onSuccess(session), 900);
    } catch (err) {
      await wait(Math.max(0, 380 - (performance.now() - started)));
      setError(err instanceof ApiError ? err.message : '网络异常，请稍后重试');
      setPhase('error');
      animate('.shake', { x: [0, -8, 7, -5, 3, 0] }, { duration: 0.42, ease: 'easeOut' });
      window.setTimeout(() => pwRef.current?.select(), 30);
    }
  };

  const invalid = phase === 'error';
  const titleText = phase === 'success' ? '欢迎回来' : '登录邮箱';
  const subText =
    phase === 'success' ? welcome
      : invalid ? error
        : '使用管理员分配的地址和密码';

  return (
    <div className="sign-in-wrap">
      <motion.form
        ref={scope}
        onSubmit={submit}
        className="card sign-in-card"
        initial={{ opacity: 0, y: 16, scale: 0.98, filter: 'blur(8px)' }}
        animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
        exit={{ opacity: 0, scale: 0.97, filter: 'blur(8px)', transition: { duration: 0.25 } }}
        transition={spring}
        noValidate
      >
        <Envelope address={addr.trim() ? fullAddress() : domain && `@${domain}`} side={field === 'pw' ? 'back' : 'front'} filled={pw.length} state={phase} />

        <h1 className="sign-in-title"><SwapText k={titleText}>{titleText}</SwapText></h1>
        <p className="sign-in-sub" style={{ color: invalid ? 'var(--red-text)' : undefined }}>
          <SwapText k={subText}>{subText}</SwapText>
        </p>

        <div className="shake" style={{ marginTop: 22, display: 'grid', gap: 14 }}>
          <div>
            <label className="label" htmlFor="addr">邮箱地址</label>
            <div className="addr-field">
              <input
                id="addr"
                ref={addrRef}
                onFocus={() => setField('addr')}
                className={`input ${invalid ? 'invalid' : ''}`}
                value={addr}
                onChange={(e) => { setAddr(e.target.value); if (invalid) setPhase('idle'); }}
                placeholder="abc"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                disabled={phase === 'loading' || phase === 'success'}
                style={{ paddingRight: domain && !addr.includes('@') ? 13 + domain.length * 8.2 + 14 : 13 }}
              />
              <AnimatePresence>
                {domain && !addr.includes('@') && (
                  <motion.span
                    className="addr-suffix"
                    initial={{ opacity: 0, x: 6 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 6 }}
                    transition={{ duration: 0.18 }}
                  >
                    @{domain}
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
          </div>

          <div>
            <label className="label" htmlFor="pw">密码</label>
            <div style={{ position: 'relative' }}>
              <input
                id="pw"
                ref={pwRef}
                onFocus={() => setField('pw')}
                className={`input ${invalid ? 'invalid' : ''}`}
                type={show ? 'text' : 'password'}
                value={pw}
                onChange={(e) => { setPw(e.target.value); if (invalid) setPhase('idle'); }}
                placeholder="••••••••"
                autoComplete="current-password"
                disabled={phase === 'loading' || phase === 'success'}
                style={{ paddingRight: 44 }}
              />
              <button
                type="button"
                className="btn-icon"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? '隐藏密码' : '显示密码'}
                style={{ position: 'absolute', right: 5, top: 5, display: 'grid', placeItems: 'center' }}
              >
                {show ? <Icon.EyeOff size={16} /> : <Icon.Eye size={16} />}
              </button>
            </div>
          </div>
        </div>

        <div style={{ marginTop: 20 }}>
          <SubmitButton phase={phase} />
        </div>

        <div className="sign-in-foot">
          忘记密码？请联系管理员重置
        </div>
        <span style={{ position: 'absolute', opacity: 0, pointerEvents: 'none' }}>{title}</span>
      </motion.form>
    </div>
  );
}

function SubmitButton({ phase }: { phase: Phase }) {
  const success = phase === 'success';
  const loading = phase === 'loading';
  return (
    <motion.button
      type="submit"
      className={`btn btn-lg btn-block ${success ? 'btn-success' : 'btn-primary'} ${loading ? 'shimmer' : ''}`}
      animate={{ scale: success ? [1, 0.97, 1.02, 1] : 1 }}
      transition={{ duration: 0.45, ease }}
      disabled={loading}
      style={{ opacity: 1 }}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={phase === 'error' ? 'idle' : phase}
          initial={{ opacity: 0, y: 10, filter: 'blur(4px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, y: -10, filter: 'blur(4px)' }}
          transition={{ duration: 0.22, ease }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
        >
          {success ? (<><Icon.Check size={16} />已验证</>)
            : loading ? '验证中…'
              : (<>登录<Icon.Arrow size={15} /></>)}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
