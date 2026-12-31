export const ROLES = ['OWNER', 'MANAGER', 'RECEPTIONIST', 'STAFF'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'appointments.read',
  'appointments.write',
  'appointments.own',
  'customers.read',
  'customers.write',
  'catalog.write',
  'staff.write',
  'members.manage',
  'queue.prioritize',
  'payments.write',
  'payments.refund',
  'reports.read',
  'commission.manage',
  'commission.own',
  'settings.write',
  'subscription.read',
  'data.export',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** What an owner may hand to a manager. Members, subscription and export stay with the owner. */
export const MANAGER_GRANTABLE: Permission[] = [
  'appointments.read',
  'appointments.write',
  'customers.read',
  'customers.write',
  'catalog.write',
  'staff.write',
  'queue.prioritize',
  'payments.write',
  'payments.refund',
  'reports.read',
  'commission.manage',
  'settings.write',
];

const BY_ROLE: Record<Exclude<Role, 'MANAGER'>, readonly Permission[]> = {
  OWNER: PERMISSIONS,
  RECEPTIONIST: ['appointments.read', 'appointments.write', 'customers.read', 'customers.write', 'queue.prioritize', 'payments.write'],
  STAFF: ['appointments.own', 'commission.own'],
};

export function permissionsFor(role: Role, granted: readonly string[] = []): Permission[] {
  if (role === 'MANAGER') return MANAGER_GRANTABLE.filter((p) => granted.includes(p));
  return [...BY_ROLE[role]];
}

/** Workspace access as the backend sees it. */
export type AccessState = 'draft' | 'trialing' | 'active' | 'past_due' | 'grace_period' | 'cancelled' | 'expired' | 'suspended';
export const WORKING_STATES: AccessState[] = ['trialing', 'active', 'past_due', 'grace_period'];
