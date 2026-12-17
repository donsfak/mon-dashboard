import { ExternalLink, ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { timeAgo } from '../../lib/format';
import type { Polled } from '../../lib/api';
import type { StackAdvisory, StackReport, StackSoftware } from '../../types';
import { StaleBadge } from '../ui/StaleBadge';
import { EmptyMessage, StateMessage } from '../ui/StateMessage';

const SEVERITY: Record<StackAdvisory['severity'], { label: string; className: string }> = {
  critical: { label: 'Critique', className: 'bg-rose-500/15 text-rose-300 ring-rose-400/30' },
  high:     { label: 'Élevée',   className: 'bg-orange-500/15 text-orange-300 ring-orange-400/30' },
  medium:   { label: 'Moyenne',  className: 'bg-amber-500/15 text-amber-300 ring-amber-400/30' },
  low:      { label: 'Faible',   className: 'bg-slate-500/15 text-slate-300 ring-slate-400/30' },
  unknown:  { label: '?',        className: 'bg-slate-500/15 text-slate-400 ring-slate-400/30' },
};

function Severity({ level }: { level: StackAdvisory['severity'] }) {
  const s = SEVERITY[level] ?? SEVERITY.unknown;
  return <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-2xs font-semibold ring-1 ring-inset ${s.className}`}>{s.label}</span>;
}

function Advisory({ a }: { a: StackAdvisory }) {
  return (
    <li className="flex items-start gap-2.5 py-2">
      <Severity level={a.severity} />
      <div className="min-w-0 flex-1">
        <a href={a.url} target="_blank" rel="noreferrer" className="text-sm text-slate-200 transition-colors hover:text-violet-300">
          {a.summary} <ExternalLink className="ml-0.5 inline h-3 w-3 -translate-y-px text-slate-500" aria-hidden />
        </a>
        <p className="text-2xs text-slate-500">
          {a.published && <>publié le {a.published} · </>}
          {a.fixedIn ? <>corrigé en <span className="font-mono text-emerald-300">{a.fixedIn}</span></> : <span className="text-amber-300">pas encore de correctif</span>}
        </p>
      </div>
    </li>
  );
}

const RANK: Record<StackAdvisory['severity'], number> = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 };
const SHOWN = 5;

// A program can have dozens of advisories (File Browser: 43): the worst ones first, the rest on GitHub
function SoftwareCard({ s, advisories }: { s: StackSoftware; advisories: StackAdvisory[] }) {
  const sorted = [...advisories].sort((a, b) => RANK[a.severity] - RANK[b.severity] || (b.published ?? '').localeCompare(a.published ?? ''));
  const hidden = sorted.length - SHOWN;
  return (
    <div className="well p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-display font-semibold text-white">{s.name}</h4>
        <span className="font-mono text-xs text-slate-400">{s.version ?? 'version inconnue'}</span>
        {s.worst && s.status === 'affected' && <Severity level={s.worst} />}
        <span className="ml-auto text-2xs text-slate-500">conteneur {s.container}</span>
      </div>
      <ul className="mt-1 divide-y divide-line">
        {sorted.slice(0, SHOWN).map((a) => <Advisory key={a.id} a={a} />)}
      </ul>
      {hidden > 0 && (
        <a href={`https://github.com/${s.repo}/security/advisories`} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-violet-300 transition-colors hover:text-violet-200">
          et {hidden} autre{hidden > 1 ? 's' : ''} avis sur GitHub <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      )}
    </div>
  );
}

// Veille, "Me concerne": the flaws that touch the software running on this server
export function StackSecurity({ stack }: { stack: Polled<StackReport> }) {
  const report = stack.data;
  if (!report) return <StateMessage state={stack.state} service="Me concerne" />;

  const affected = report.software.filter((s) => s.status === 'affected');
  const unknown = report.software.filter((s) => s.status === 'unknown');
  const failed = report.software.filter((s) => s.status === 'error');
  const fine = report.software.filter((s) => s.status === 'ok');

  return (
    <div className="space-y-4 p-1">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-sm text-slate-400">
        <StaleBadge source={stack} />
        <span>{report.software.length} logiciels vérifiés</span>
        {/* "None affected" only when every program could be checked: an outage is not good news */}
        {(affected.length > 0 || failed.length === 0) && (
          <span className={affected.length ? 'text-rose-300' : 'text-emerald-300'}>
            {affected.length ? `${affected.length} touché${affected.length > 1 ? 's' : ''}` : 'aucun touché'}
          </span>
        )}
        {unknown.length > 0 && <span className="text-amber-300">{unknown.length} à vérifier</span>}
        {failed.length > 0 && <span className="text-amber-300">{failed.length} sans avis (GitHub indisponible)</span>}
        {report.checkedAt && <span className="text-xs text-slate-500">avis GitHub relus {timeAgo(new Date(report.checkedAt))}</span>}
      </p>

      {affected.length > 0 ? (
        <section className="space-y-3" aria-label="Logiciels touchés">
          <h3 className="flex items-center gap-2 px-1 text-sm font-semibold text-rose-300"><ShieldAlert className="h-4 w-4" aria-hidden />À mettre à jour</h3>
          {affected.map((s) => <SoftwareCard key={s.repo} s={s} advisories={s.advisories.filter((a) => a.status === 'affected')} />)}
        </section>
      ) : failed.length > 0 ? (
        <div className="flex items-center gap-3 rounded-2xl border border-dashed border-amber-400/25 bg-amber-500/[0.04] px-4 py-4 text-sm text-amber-200/90" role="status">
          <ShieldQuestion className="h-4 w-4 shrink-0" aria-hidden />
          Avis de sécurité indisponibles pour {failed.length} logiciel{failed.length > 1 ? 's' : ''} : GitHub ne répond pas (quota ou panne). Nouvel essai dans 30 min.
        </div>
      ) : (
        <EmptyMessage>Aucune faille publiée ne touche les versions installées</EmptyMessage>
      )}

      {unknown.length > 0 && (
        <section className="space-y-3" aria-label="Versions inconnues">
          <h3 className="flex items-center gap-2 px-1 text-sm font-semibold text-amber-300"><ShieldQuestion className="h-4 w-4" aria-hidden />Version inconnue : à vérifier à la main</h3>
          {unknown.map((s) => <SoftwareCard key={s.repo} s={s} advisories={s.advisories.slice(0, 3)} />)}
        </section>
      )}

      {(fine.length > 0 || failed.length > 0) && (
        <section aria-label="Logiciels à jour" className="px-1">
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-emerald-300"><ShieldCheck className="h-4 w-4" aria-hidden />Pas de faille connue pour la version installée</h3>
          <ul className="flex flex-wrap gap-2">
            {fine.map((s) => (
              <li key={s.repo} className="rounded-full border border-line bg-surface-1 px-2.5 py-1 text-xs text-slate-300">
                {s.name} <span className="font-mono text-slate-500">{s.version ?? 'version inconnue'}</span>
              </li>
            ))}
            {failed.map((s) => (
              <li key={s.repo} className="rounded-full border border-dashed border-line px-2.5 py-1 text-xs text-slate-500" title="Avis GitHub indisponibles pour le moment">
                {s.name} : avis indisponibles
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
