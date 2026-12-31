import type { AccessState, AppointmentStatus, Interval, PaymentMethod, Permission, Role } from '@salon/contracts';
import type { Locale } from '@salon/i18n';

export interface Me {
  user: { id: string; email: string; name: string; locale: Locale; emailVerifiedAt: string | null };
  workspaces: { id: string; name: string; slug: string; status: 'DRAFT' | 'ACTIVE' | 'SUSPENDED'; role: Role }[];
}
export interface Workspace {
  business: {
    id: string; name: string; slug: string; country: string; timezone: string; currency: string; locale: Locale; status: string;
    autoConfirm: boolean; slotStepMin: number; minLeadMin: number; maxAdvanceDays: number; cancelWindowMin: number;
    paymentMethods: PaymentMethod[]; commissionBasis: 'BEFORE_DISCOUNT' | 'AFTER_DISCOUNT'; commissionRefunds: boolean;
  };
  branches: { id: string; name: string }[];
  role: Role;
  permissions: Permission[];
  staffId: string | null;
  access: { state: AccessState; trial: { startedAt: string; expiresAt: string } | null };
}
export interface Category { id: string; name: string; nameUr: string | null }
export interface Service {
  id: string; name: string; nameUr: string | null; description: string | null; categoryId: string | null;
  durationMin: number; bufferMin: number; priceMinor: number; currency: string; visible: boolean; active: boolean; staffIds: string[];
}
export interface Catalog { categories: Category[]; services: Service[] }
export interface Staff {
  id: string; name: string; title: string | null; active: boolean; membershipId: string | null; serviceIds: string[];
  shifts: Interval[]; breaks: Interval[]; leaves: { id: string; startsAt: string; endsAt: string; reason: string | null }[];
}
/** One service within an appointment, with its own person and time. */
export interface BookedService { id: string; serviceId: string; serviceName: string; startsAt: string; endsAt: string; priceMinor: number; staff: { id: string; name: string } }
export interface Appointment {
  id: string; reference: string; source: 'ONLINE' | 'FRONT_DESK' | 'WALK_IN'; status: AppointmentStatus;
  startsAt: string; endsAt: string; priceMinor: number; currency: string; notes: string | null; services: BookedService[];
  customer: { id: string; name: string; phone?: string | null };
}
export interface AppointmentDetail extends Appointment {
  events: {
    id: string; type: string; toStatus: AppointmentStatus | null; reason: string | null; actorKind: 'USER' | 'CUSTOMER' | 'SYSTEM'; actorName: string | null;
    createdAt: string; data: { from: { startsAt: string }; to: { startsAt: string } } | null;
  }[];
}
export interface Customer { id: string; name: string; phone: string | null; email: string | null }
export interface Slot { startsAt: string; staffIds: string[] }
