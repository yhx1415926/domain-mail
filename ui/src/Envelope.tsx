import {
  AnimatePresence, motion, useMotionTemplate, useMotionValue, useReducedMotion, useSpring, useTransform,
} from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { hueFor } from './mail';

/**
 * The letter on the sign-in page. Purely decorative: it only mirrors what the form is doing.
 * The front shows the address being typed; the back takes in the letter as the password is typed.
 * It receives the password's length, never the password.
 */
export type EnvelopeState = 'idle' | 'loading' | 'error' | 'success';

const W = 224;
const H = 140;
const FLAP = 84;
const LETTER_OUT = 44; // the bottom edge must stay below the pocket opening
const FULL_PASSWORD = 8;
const flip = { type: 'spring', stiffness: 170, damping: 21, mass: 0.9 } as const;
const fold = { type: 'spring', stiffness: 210, damping: 24 } as const;

export function Envelope({ address, side, filled, state }: {
  address: string;
  side: 'front' | 'back';
  filled: number;
  state: EnvelopeState;
}) {
  const reduced = useReducedMotion();
  const stage = useRef<HTMLDivElement>(null);
  const [spins, setSpins] = useState(0);

  // Leans toward the pointer, wherever it is on the page.
  const px = useMotionValue(0);
  const py = useMotionValue(0);
  const lean = { stiffness: 120, damping: 16, mass: 0.6 };
  const tiltY = useSpring(useTransform(px, [-1, 1], [-20, 20]), lean);
  const tiltX = useSpring(useTransform(py, [-1, 1], [16, -16]), lean);
  useEffect(() => {
    if (reduced) return;
    const clamp = (n: number) => Math.max(-1, Math.min(1, n));
    const onMove = (e: PointerEvent) => {
      const box = stage.current?.getBoundingClientRect();
      if (!box) return;
      px.set(clamp((e.clientX - box.x - box.width / 2) / 420));
      py.set(clamp((e.clientY - box.y - box.height / 2) / 420));
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [px, py, reduced]);

  // Can be picked up and thrown; it swings back.
  const dragX = useMotionValue(0);
  const dragY = useMotionValue(0);
  const swing = useSpring(useTransform(dragX, [-160, 160], [-16, 16]), { stiffness: 160, damping: 12 });

  const glareX = useTransform(tiltY, [-20, 20], [10, 90]);
  const glareY = useTransform(tiltX, [-16, 16], [90, 10]);
  const glare = useMotionTemplate`radial-gradient(circle at ${glareX}% ${glareY}%, rgba(255,255,255,.55), transparent 55%)`;

  const sealed = state === 'loading' || state === 'success';
  const back = side === 'back' || sealed;
  const open = back && !sealed;
  const out = open ? Math.max(0, 1 - filled / FULL_PASSWORD) : 0;

  return (
    <div className="env-stage" ref={stage} aria-hidden="true">
      <motion.div
        className="env-flight"
        animate={state === 'success' && !reduced ? { y: [0, 14, -620], x: [0, -4, 60], rotate: [0, -3, 10] } : { y: 0, x: 0, rotate: 0 }}
        transition={state === 'success' ? { duration: 0.62, delay: 0.42, times: [0, 0.28, 1], ease: [0.5, 0, 0.75, 0.2] } : fold}
      >
        <motion.div
          className="env-drag"
          drag={!reduced && state !== 'success'}
          dragSnapToOrigin
          dragElastic={0.45}
          dragConstraints={{ left: 0, right: 0, top: 0, bottom: 0 }}
          dragTransition={{ bounceStiffness: 260, bounceDamping: 13 }}
          whileDrag={{ scale: 1.05, cursor: 'grabbing' }}
          onTap={() => setSpins((n) => n + 1)}
          style={{ x: dragX, y: dragY, rotate: swing }}
        >
          <motion.div className="env-3d" style={{ rotateX: tiltX, rotateY: tiltY }}>
            <motion.div className="env-3d" animate={{ rotateY: (back ? 180 : 0) + spins * 360 }} transition={reduced ? { duration: 0 } : flip}>
              <div className="env-front">
                <Front address={address} />
                <motion.div className="env-glare" style={{ background: glare }} />
              </div>
              <div className="env-back">
                <div className="env-inside" />
                <motion.div className="env-letter" style={{ z: 1 }} animate={{ y: -out * LETTER_OUT }} transition={fold}>
                  <i /><i /><i /><i />
                </motion.div>
                <Pocket />
                <motion.div className="env-flap" initial={false} animate={{ rotateX: open ? 180 : 0 }}
                  transition={{ ...fold, delay: sealed ? 0.08 : 0 }}>
                  <FlapFace inside={false} />
                  <FlapFace inside />
                </motion.div>
                <AnimatePresence>
                  {state === 'success' && <Seal key="seal" />}
                </AnimatePresence>
              </div>
            </motion.div>
          </motion.div>
        </motion.div>
      </motion.div>
      <motion.div className="env-shadow" animate={{ opacity: state === 'success' ? 0 : 1, scaleX: open ? 1.08 : 1 }}
        transition={{ duration: 0.4, delay: state === 'success' ? 0.5 : 0 }} />
    </div>
  );
}

function Front({ address }: { address: string }) {
  const [local, domain] = address.split('@');
  const initial = local.slice(0, 1).toUpperCase();
  const hue = hueFor(local.slice(0, 1) || 'a');
  // Keep long addresses on one line instead of cutting them off.
  const size = Math.max(11, Math.min(23, 250 / Math.max(local.length, 1)));
  return (
    <>
      <div className="env-sender"><i /><i /></div>
      <div className="env-stamp">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={initial || 'blank'}
            className="env-stamp-art"
            style={{ background: initial ? `hsl(${hue} 46% 42%)` : '#b9b4a8' }}
            initial={{ scale: 1.7, opacity: 0, rotate: 14 }}
            animate={{ scale: 1, opacity: 1, rotate: 0 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ type: 'spring', stiffness: 480, damping: 24 }}
          >
            {initial || '邮'}
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="env-address">
        <div className="env-line" style={{ fontSize: size }}>
          <AnimatePresence mode="popLayout" initial={false}>
            {[...local].map((ch, i) => (
              <motion.span
                key={`${i}${ch}`}
                initial={{ opacity: 0, y: -9, rotate: -14, scale: 1.5 }}
                animate={{ opacity: 1, y: 0, rotate: 0, scale: 1 }}
                exit={{ opacity: 0, y: 5, scale: 0.7, transition: { duration: 0.12 } }}
                transition={{ type: 'spring', stiffness: 620, damping: 26 }}
              >
                {ch}
              </motion.span>
            ))}
          </AnimatePresence>
        </div>
        <div className="env-line env-domain">{domain ? `@${domain}` : ''}</div>
      </div>
    </>
  );
}

/** The two side folds and the bottom fold that hold the letter. */
function Pocket() {
  return (
    <svg className="env-pocket" viewBox={`0 0 ${W} ${H}`} width={W} height={H}>
      <path d={`M0 4 ${W / 2} 82 0 ${H - 8}z`} fill="#e9e4d8" />
      <path d={`M${W} 4 ${W / 2} 82 ${W} ${H - 8}z`} fill="#e9e4d8" />
      <path d={`M0 ${H - 8}V${H - 10}L${W / 2 - 9} 74q9 -7 18 0L${W} ${H - 10}V${H - 8}q0 8 -8 8H8q-8 0 -8 -8z`} fill="#f6f2e9" stroke="#d9d3c4" strokeWidth=".8" />
    </svg>
  );
}

function FlapFace({ inside }: { inside: boolean }) {
  return (
    <svg className={`env-flap-face ${inside ? 'inside' : ''}`} viewBox={`0 0 ${W} ${FLAP}`} width={W} height={FLAP}>
      <path d={`M0 6Q0 0 6 0H${W - 6}Q${W} 0 ${W} 6L${W / 2 + 10} ${FLAP - 5}q-10 8 -20 0z`}
        fill={inside ? '#d8d1c0' : '#fbf8f1'} stroke="#d3ccbb" strokeWidth=".8" />
    </svg>
  );
}

function Seal() {
  return (
    <motion.div
      className="env-seal"
      style={{ z: 6 }}
      initial={{ scale: 2.6, opacity: 0, rotate: -35 }}
      animate={{ scale: 1, opacity: 1, rotate: -8 }}
      transition={{ type: 'spring', stiffness: 520, damping: 22, delay: 0.16 }}
    >
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="m5 12.5 4.5 4.5L19 7.5" />
      </svg>
    </motion.div>
  );
}
