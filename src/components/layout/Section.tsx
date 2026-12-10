import { motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { stagger, fadeUp } from '../ui/motion';

export function Section({ id, eyebrow, title, aside, children }: {
  id: string;
  eyebrow: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <motion.section
      id={id}
      aria-labelledby={`${id}-title`}
      variants={stagger}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount: 0.05 }}
    >
      <motion.header variants={fadeUp} className="mb-6 flex items-end gap-4">
        <div className="shrink-0">
          <p className="eyebrow flex items-center gap-2">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-gradient-to-br from-cyan-400 to-violet-500" />
            {eyebrow}
          </p>
          <h2 id={`${id}-title`} className="mt-1.5 font-display text-[1.75rem] font-semibold leading-tight tracking-tight text-white">{title}</h2>
        </div>
        <span aria-hidden className="mb-3 hidden h-px flex-1 bg-gradient-to-r from-white/[0.12] to-transparent sm:block" />
        {aside && <div className="mb-2 ml-auto shrink-0 rounded-full border border-white/[0.06] bg-white/[0.03] px-3 py-1 text-xs text-slate-400 sm:ml-0">{aside}</div>}
      </motion.header>
      {children}
    </motion.section>
  );
}
