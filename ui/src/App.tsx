import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { api, sessionStore, type Session } from './api';
import { SignIn } from './SignIn';
import { Records } from './Records';
import { ToastProvider } from './ui';
import { Workspace } from './Workspace';

export default function App() {
  const [session, setSession] = useState<Session | null>(() => sessionStore.load());
  const [settings, setSettings] = useState<{ title: string; domains: string[] } | null>(null);

  useEffect(() => {
    // The app has a single page: any other path lands on the normal sign-in form.
    if (location.pathname !== '/') history.replaceState(null, '', '/');
    api.settings()
      .then((s) => {
        const domains = s.defaultDomains?.length ? s.defaultDomains : s.domains ?? [];
        const title = s.title || '域名邮箱';
        document.title = title;
        setSettings({ title, domains });
      })
      .catch(() => setSettings({ title: '域名邮箱', domains: [] }));
  }, []);

  const signIn = useCallback((s: Session) => {
    sessionStore.clear();
    sessionStore.save(s);
    setSession(s);
  }, []);
  const update = useCallback((s: Session) => { sessionStore.save(s); setSession(s); }, []);
  const logout = useCallback(() => {
    sessionStore.clear();
    setSession(null);
  }, []);

  return (
    <ToastProvider>
      <AnimatePresence mode="wait">
        {!settings ? (
          <motion.div key="boot" exit={{ opacity: 0 }} style={{ height: '100%' }} />
        ) : session ? (
          <motion.div key="app" style={{ height: '100%' }} exit={{ opacity: 0, filter: 'blur(8px)', transition: { duration: 0.25 } }}>
            {session.role === 'records'
              ? <Records session={session} title={settings.title} onLogout={logout} />
              : <Workspace session={session} domains={settings.domains} title={settings.title} onLogout={logout} onSession={update} />}
          </motion.div>
        ) : (
          <motion.div key="sign-in" style={{ height: '100%' }} exit={{ opacity: 0, scale: 0.98, filter: 'blur(10px)', transition: { duration: 0.3 } }}>
            <SignIn domains={settings.domains} title={settings.title} onSuccess={signIn} />
          </motion.div>
        )}
      </AnimatePresence>
    </ToastProvider>
  );
}
