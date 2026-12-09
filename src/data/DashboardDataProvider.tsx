import type { ReactNode } from 'react';
import { DashboardContext } from './context';
import { useSources } from './sources';

export function DashboardDataProvider({ children }: { children: ReactNode }) {
  const sources = useSources();
  return <DashboardContext.Provider value={sources}>{children}</DashboardContext.Provider>;
}
