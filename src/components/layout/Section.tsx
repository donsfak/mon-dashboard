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
      <motion.header variants={fadeUp} className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2 id={`${id}-title`} className="mt-1 font-display text-2xl font-semibold tracking-tight text-white">{title}</h2>
        </div>
        {aside && <div className="text-xs text-slate-500">{aside}</div>}
      </motion.header>
      {children}
    </motion.section>
  );
}
