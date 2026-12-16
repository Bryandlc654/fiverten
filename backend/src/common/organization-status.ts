/** La empresa está dada de baja por FIVERTEN: suspendida, inactiva o sin acceso. */
export function isOrganizationSuspended(organization: {
  status: string;
  isActive: boolean;
}): boolean {
  return (
    !organization.isActive ||
    organization.status === 'suspended' ||
    organization.status === 'inactive'
  );
}
