export const APPOINTMENT_STATUSES = [
  'PENDING_CONFIRMATION',
  'CONFIRMED',
  'CHECKED_IN',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** Statuses that hold a staff member's time. Must match the appointments_no_overlap constraint. */
export const ACTIVE_STATUSES: AppointmentStatus[] = ['PENDING_CONFIRMATION', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS'];

const TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  PENDING_CONFIRMATION: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['CHECKED_IN', 'CANCELLED', 'NO_SHOW'],
  CHECKED_IN: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export const nextStatuses = (from: AppointmentStatus): AppointmentStatus[] => TRANSITIONS[from];
export const canTransition = (from: AppointmentStatus, to: AppointmentStatus): boolean => TRANSITIONS[from].includes(to);
/** Only bookings that have not started can move. */
export const canReschedule = (s: AppointmentStatus): boolean => s === 'PENDING_CONFIRMATION' || s === 'CONFIRMED';
