import { motion, useInView } from 'framer-motion';
import { useRef } from 'react';
import type { ReactNode } from 'react';
import { stagger, fadeUp } from '../ui/motion';

export function Section({ id, eyebrow, title, aside, children }: {
  id: string;
  eyebrow: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  // Revealed once, when it first scrolls into view. The state goes through `animate`, not
  // `whileInView`: a gesture only reaches the children present when it fires, so a tile or list
  // item mounted later (data that arrives, a tab switched to) stayed at opacity 0 — the old
  // "Ma stack" bug. Through `animate`, a late child inherits "show" and fades in like the others.
  const ref = useRef<HTMLElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.05 });
  return (
    <motion.section
      ref={ref}
      id={id}
      aria-labelledby={`${id}-title`}
      variants={stagger}
      initial="hidden"
      animate={inView ? 'show' : 'hidden'}
    >
      <motion.header variants={fadeUp} className="mb-6 flex items-end gap-4">
        <div className="shrink-0">
          <p className="eyebrow flex items-center gap-2">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-linear-to-br/srgb from-cyan-400 to-violet-500" />
            {eyebrow}
          </p>
          <h2 id={`${id}-title`} className="mt-1.5 font-display text-[1.75rem] font-semibold leading-tight tracking-tight text-white">{title}</h2>
        </div>
        <span aria-hidden className="mb-3 hidden h-px flex-1 bg-linear-to-r/srgb from-white/10 to-transparent sm:block" />
        {aside && <div className="mb-2 ml-auto shrink-0 rounded-full border border-line bg-surface-1 px-3 py-1 text-xs text-slate-400 sm:ml-0">{aside}</div>}
      </motion.header>
      {children}
    </motion.section>
  );
}
