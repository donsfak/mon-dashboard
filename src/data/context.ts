import { createContext, useContext } from 'react';
import type { Sources } from './sources';

export const DashboardContext = createContext<Sources | null>(null);

export function useDashboard(): Sources {
  const value = useContext(DashboardContext);
  if (!value) throw new Error('useDashboard must be used inside <DashboardDataProvider>');
  return value;
}
