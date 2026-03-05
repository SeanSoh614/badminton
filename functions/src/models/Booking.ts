/**
 * Booking Model Definition
 *
 * Represents session reservations with state machine workflow.
 * States: PENDING -> PAID -> (COMPLETED | CANCELLED)
 *
 * Collection: bookings
 * Document ID: Auto-generated
 */

import { firestore } from 'firebase-admin';

/**
 * Booking Status State Machine:
 *
 * PENDING ──────┬──────> PAID ──────> COMPLETED
 *               │          │
 *               │          └──────> CANCELLED (refund)
 *               │
 *               └──────> EXPIRED (lock timeout)
 *               │
 *               └──────> CANCELLED (user cancel)
 */
export type BookingStatus = 'PENDING' | 'PAID' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';

export type PaymentMethod = 'stripe' | 'credits' | 'cash' | 'bank_transfer';

/**
 * Valid status transitions
 */
export const BOOKING_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  PENDING: ['PAID', 'CANCELLED', 'EXPIRED'],
  PAID: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  EXPIRED: [],
};

export interface Booking {
  /** Auto-generated document ID */
  id: string;

  /** Reference to session */
  sessionId: string;

  /** Session title (denormalized) */
  sessionTitle: string;

  /** Session start time (denormalized for queries) */
  sessionStartTime: firestore.Timestamp;

  /** Parent/guardian UID */
  parentId: string;

  /** Parent name (denormalized) */
  parentName: string;

  /** Student information */
  student: BookingStudent;

  /** Current booking status */
  status: BookingStatus;

  /** Payment method used */
  paymentMethod?: PaymentMethod;

  /** Stripe payment intent ID */
  stripePaymentIntentId?: string;

  /** Stripe checkout session ID */
  stripeCheckoutSessionId?: string;

  /** Amount to pay in cents */
  amount: number;

  /** Currency */
  currency: string;

  /** Amount paid (after payment) */
  amountPaid?: number;

  /** Credits used (if credit payment) */
  creditsUsed?: number;

  /** Slot lock expiration (15 min from creation) */
  lockExpiresAt?: firestore.Timestamp;

  /** Notes from parent */
  notes?: string;

  /** Cancellation details */
  cancellation?: CancellationInfo;

  /** Timestamp when created */
  createdAt: firestore.Timestamp;

  /** Timestamp of last update */
  updatedAt: firestore.Timestamp;

  /** Timestamp when paid */
  paidAt?: firestore.Timestamp;

  /** Timestamp when completed */
  completedAt?: firestore.Timestamp;
}

export interface BookingStudent {
  id: string;
  name: string;
  age?: number;
}

export interface CancellationInfo {
  reason: string;
  cancelledBy: 'parent' | 'coach' | 'system';
  cancelledAt: firestore.Timestamp;
  refundAmount?: number;
  refundStatus?: 'pending' | 'processed' | 'failed';
}

/**
 * Slot lock for race condition prevention
 *
 * Collection: slotLocks
 * Document ID: {sessionId}_{parentId}
 */
export interface SlotLock {
  id: string;
  sessionId: string;
  parentId: string;
  bookingId: string;
  expiresAt: firestore.Timestamp;
  createdAt: firestore.Timestamp;
}

/** Lock duration: 15 minutes */
export const SLOT_LOCK_DURATION_MS = 15 * 60 * 1000;

/**
 * Input for creating a booking
 */
export interface CreateBookingInput {
  sessionId: string;
  sessionTitle: string;
  sessionStartTime: Date;
  parentId: string;
  parentName: string;
  student: BookingStudent;
  paymentMethod: PaymentMethod;
  amount: number;
  currency?: string;
  notes?: string;
}

/**
 * Creates a new Booking document
 */
export function createBookingDocument(
  input: CreateBookingInput,
  lockExpiresAt: Date
): Omit<Booking, 'id' | 'createdAt' | 'updatedAt' | 'sessionStartTime' | 'lockExpiresAt'> & {
  sessionStartTime: Date;
  lockExpiresAt: Date;
} {
  return {
    sessionId: input.sessionId,
    sessionTitle: input.sessionTitle,
    sessionStartTime: input.sessionStartTime,
    parentId: input.parentId,
    parentName: input.parentName,
    student: input.student,
    status: 'PENDING',
    paymentMethod: input.paymentMethod,
    amount: input.amount,
    currency: input.currency || 'MYR',
    notes: input.notes,
    lockExpiresAt,
  };
}

/**
 * Creates a slot lock document
 */
export function createSlotLockDocument(
  sessionId: string,
  parentId: string,
  bookingId: string
): Omit<SlotLock, 'createdAt' | 'expiresAt'> & { expiresAt: Date } {
  return {
    id: `${sessionId}_${parentId}`,
    sessionId,
    parentId,
    bookingId,
    expiresAt: new Date(Date.now() + SLOT_LOCK_DURATION_MS),
  };
}

/**
 * Validates booking status transition
 */
export function isValidTransition(currentStatus: BookingStatus, newStatus: BookingStatus): boolean {
  return BOOKING_TRANSITIONS[currentStatus].includes(newStatus);
}

/**
 * Validates booking input
 */
export function validateBookingInput(input: Partial<CreateBookingInput>): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!input.sessionId) errors.push('Session ID is required');
  if (!input.parentId) errors.push('Parent ID is required');
  if (!input.student?.name) errors.push('Student name is required');
  if (!input.paymentMethod || !['stripe', 'credits', 'cash', 'bank_transfer'].includes(input.paymentMethod)) {
    errors.push('Valid payment method is required');
  }
  if (typeof input.amount !== 'number' || input.amount < 0) {
    errors.push('Amount must be a non-negative number');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Checks if booking is still valid for payment
 */
export function isBookingPayable(booking: Booking, now: Date): boolean {
  if (booking.status !== 'PENDING') return false;
  if (!booking.lockExpiresAt) return false;
  return now < booking.lockExpiresAt.toDate();
}

/** Firestore collection names */
export const BOOKINGS_COLLECTION = 'bookings';
export const SLOT_LOCKS_COLLECTION = 'slotLocks';
