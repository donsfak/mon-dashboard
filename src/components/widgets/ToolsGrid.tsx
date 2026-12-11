import { motion } from 'framer-motion';
import { ArrowUpRight, MonitorUp } from 'lucide-react';
import { launcherHref, tools } from '../../config/tools';
import type { ToolConfig } from '../../config/tools';
import { fadeUp } from '../ui/motion';
import { IconChip } from '../ui/Tile';

function ToolTile({ tool }: { tool: ToolConfig }) {
  return (
    <motion.a
      variants={fadeUp}
      href={launcherHref(tool.id)}
      className={`tile tile-interactive group flex flex-col gap-5 ${tool.featured ? 'sm:col-span-2' : ''}`}
      aria-label={`Ouvrir ${tool.title} sur le PC`}
    >
      {tool.featured && <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-cyan-500/15 blur-3xl" />}

      <div className="relative flex items-start justify-between gap-3">
        <IconChip icon={tool.icon} accent={tool.accent} size="lg" />
        <ArrowUpRight className="h-5 w-5 -translate-x-1 translate-y-1 text-violet-300 opacity-0 transition-all group-hover:translate-x-0 group-hover:translate-y-0 group-hover:opacity-100" aria-hidden />
      </div>

      <div className="relative">
        <h3 className={`font-display font-semibold tracking-tight text-white ${tool.featured ? 'text-2xl' : 'text-lg'}`}>{tool.title}</h3>
        <p className="text-sm text-slate-400">{tool.description}</p>
      </div>

      <p className="relative mt-auto flex items-center gap-2 border-t border-white/[0.06] pt-4 text-sm text-slate-500">
        <MonitorUp className="h-4 w-4 shrink-0" aria-hidden />
        {tool.detail ?? 'Ouvrir sur le PC'}
      </p>
    </motion.a>
  );
}

export function ToolsGrid() {
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4">
      {tools.map((tool) => <ToolTile key={tool.id} tool={tool} />)}
    </div>
  );
}
