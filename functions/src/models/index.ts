/**
 * SportFlow Data Models
 *
 * Central export for all Firestore data models.
 */

export * from './User';
export * from './Session';
export * from './Booking';
export * from './Attendance';

/**
 * Firestore Collection Constants
 */
export const COLLECTIONS = {
  USERS: 'users',
  SESSIONS: 'sessions',
  BOOKINGS: 'bookings',
  ATTENDANCE: 'attendance',
  SLOT_LOCKS: 'slotLocks',
  MAKEUP_VOUCHERS: 'makeupVouchers',
  REMINDER_TASKS: 'reminderTasks',
  PAYMENT_LOGS: 'paymentLogs',
} as const;

export type CollectionName = (typeof COLLECTIONS)[keyof typeof COLLECTIONS];
