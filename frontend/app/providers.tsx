'use client';

import type { ReactNode } from 'react';
import MaintenanceNotice from '../components/MaintenanceNotice';
import { AuthProvider } from '../lib/auth-context';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <MaintenanceNotice />
      {children}
    </AuthProvider>
  );
}
