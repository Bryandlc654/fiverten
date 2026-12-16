import Link from 'next/link';

/** Aviso de función no incluida en el plan, con acceso a la mejora. */
export default function PlanNotice({ plan, feature }: { plan?: string; feature: string }) {
  return (
    <div className="rounded-lg border border-blue-100 bg-blue-50/70 px-4 py-3 text-sm text-blue-900">
      Tu plan {plan ?? 'actual'} no incluye {feature}.{' '}
      <Link href="/app/facturacion" className="font-semibold underline underline-offset-2">
        Ver planes
      </Link>
    </div>
  );
}
