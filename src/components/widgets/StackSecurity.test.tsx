import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StackSecurity } from './StackSecurity';
import { polled } from '../../test/sources';
import type { StackAdvisory, StackReport, StackSoftware } from '../../types';

const advisory = (id: string, severity: StackAdvisory['severity'], status: StackAdvisory['status'] = 'affected', fixedIn: string | null = '2.0.0'): StackAdvisory =>
  ({ id, summary: `Faille ${id}`, severity, published: '2026-12-01', url: `https://github.com/advisories/${id}`, range: '< 2.0.0', fixedIn, status });
const software = (name: string, status: StackSoftware['status'], advisories: StackAdvisory[] = [], version: string | null = '1.0.0'): StackSoftware =>
  ({ name, repo: `org/${name.toLowerCase()}`, container: name.toLowerCase(), version, status, worst: advisories.find((a) => a.status === 'affected')?.severity ?? null, advisories });
const show = (software: StackSoftware[]) =>
  render(<StackSecurity stack={polled<StackReport>({ checkedAt: new Date().toISOString(), software })} />);

describe('StackSecurity ("Me concerne")', () => {
  it('everything checked and fine: says so', () => {
    show([software('Jellyfin', 'ok'), software('Seerr', 'ok')]);
    expect(screen.getByText('2 logiciels vérifiés')).toBeTruthy();
    expect(screen.getByText('aucun touché')).toBeTruthy();
    expect(screen.getByText('Aucune faille publiée ne touche les versions installées')).toBeTruthy();
  });

  it('GitHub down is never shown as "none affected"', () => {
    show([software('Jellyfin', 'ok'), software('Sonarr', 'error'), software('Radarr', 'error')]);
    expect(screen.queryByText('aucun touché')).toBeNull();
    expect(screen.queryByText('Aucune faille publiée ne touche les versions installées')).toBeNull();
    expect(screen.getByText('2 sans avis (GitHub indisponible)')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toMatch(/indisponibles pour 2 logiciels/);
    expect(screen.getByText('Sonarr : avis indisponibles')).toBeTruthy();
  });

  it('an affected program: its flaws, the worst first, the rest linked to GitHub', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => advisory(id, i === 4 ? 'critical' : 'medium'));
    show([software('Bazarr', 'affected', [...many, advisory('fixed', 'high', 'not-affected')]), software('Jellyfin', 'ok')]);
    expect(screen.getByText('1 touché')).toBeTruthy();
    const card = screen.getByRole('region', { name: 'Logiciels touchés' });
    const links = within(card).getAllByRole('link');
    expect(links[0].textContent).toMatch(/Faille e/);                      // the critical one first
    expect(within(card).queryByText(/Faille fixed/)).toBeNull();           // not affected: not listed
    expect(within(card).getByText(/et 2 autres avis sur GitHub/)).toBeTruthy();   // 7 affected, 5 shown
  });

  it('no fix yet is said; an unknown version asks for a manual check', () => {
    show([software('FlareSolverr', 'affected', [advisory('f', 'medium', 'affected', null)]), software('Maintainerr', 'unknown', [advisory('m', 'high', 'unknown')], null)]);
    expect(screen.getByText('pas encore de correctif')).toBeTruthy();
    expect(screen.getByText('1 à vérifier')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Versions inconnues' }).textContent).toMatch(/version inconnue/);
  });
});
