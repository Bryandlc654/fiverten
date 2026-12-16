'use client';

import { useEffect, useState } from 'react';
import { api } from '../lib/api';

/** Aviso general cuando el super admin activa el modo mantenimiento. No bloquea la web. */
export default function MaintenanceNotice() {
  const [active, setActive] = useState(false);

  useEffect(() => {
    api
      .publicConfig()
      .then((config) => setActive(config.maintenanceMode === true))
      .catch(() => undefined);
  }, []);

  if (!active) return null;
  return (
    <div role="status" className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">
      Estamos realizando tareas de mantenimiento. Algunas funciones pueden fallar durante un rato.
    </div>
  );
}
