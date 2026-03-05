/**
 * Booking Service
 *
 * Handles booking lifecycle including:
 * - Slot locking (race condition prevention)
 * - Booking creation with validation
 * - Status transitions
 * - Cancellation with refunds
 */

import * as admin from 'firebase-admin';
import {
  Booking,
  Session,
  User,
  CreateBookingInput,
  createBookingDocument,
  createSlotLockDocument,
  validateBookingInput,
  isValidTransition,
  SLOT_LOCK_DURATION_MS,
  COLLECTIONS,
  BookingStatus,
} from '../models';
import { paymentService } from './PaymentService';

export interface CreateBookingResult {
  bookingId: string;
  lockExpiresAt: Date;
  checkoutUrl?: string;
}

export interface CancelBookingResult {
  success: boolean;
  refundAmount?: number;
  message: string;
}

/**
 * Booking Service Class
 */
export class BookingService {
  private db: admin.firestore.Firestore;

  constructor() {
    this.db = admin.firestore();
  }

  /**
   * Creates a new booking with slot lock
   *
   * INPUT: Booking details, session info
   * PROCESS:
   *   1. Validate input and session availability
   *   2. Check for existing bookings/locks
   *   3. Atomically create booking and lock
   *   4. Generate payment link (if Stripe)
   * OUTPUT: Booking ID, lock expiration, checkout URL
   */
  async createBooking(
    input: CreateBookingInput,
    generatePaymentLink = true
  ): Promise<CreateBookingResult> {
    // Validate input
    const validation = validateBookingInput(input);
    if (!validation.valid) {
      throw new Error(validation.errors.join(', '));
    }

    const sessionRef = this.db.collection(COLLECTIONS.SESSIONS).doc(input.sessionId);
    const lockId = `${input.sessionId}_${input.parentId}`;
    const lockRef = this.db.collection(COLLECTIONS.SLOT_LOCKS).doc(lockId);

    const result = await this.db.runTransaction(async (transaction) => {
      // Get session
      const sessionDoc = await transaction.get(sessionRef);
      if (!sessionDoc.exists) {
        throw new Error('Session not found');
      }

      const session = { id: sessionDoc.id, ...sessionDoc.data() } as Session;

      // Validate session status
      if (session.status === 'cancelled') {
        throw new Error('Session has been cancelled');
      }
      if (session.status === 'completed') {
        throw new Error('Session has already completed');
      }

      // Check for existing booking
      const existingBooking = await this.db
        .collection(COLLECTIONS.BOOKINGS)
        .where('sessionId', '==', input.sessionId)
        .where('parentId', '==', input.parentId)
        .where('status', 'in', ['PENDING', 'PAID'])
        .limit(1)
        .get();

      if (!existingBooking.empty) {
        const existing = existingBooking.docs[0];
        return {
          bookingId: existing.id,
          lockExpiresAt: (existing.data() as Booking).lockExpiresAt?.toDate() || new Date(),
          isExisting: true,
        };
      }

      // Check for existing valid lock
      const existingLock = await transaction.get(lockRef);
      const now = admin.firestore.Timestamp.now();

      if (existingLock.exists) {
        const lock = existingLock.data();
        if (lock && lock.expiresAt.toMillis() > now.toMillis()) {
          return {
            bookingId: lock.bookingId,
            lockExpiresAt: lock.expiresAt.toDate(),
            isExisting: true,
          };
        }
      }

      // Check slot availability (including active locks)
      const activeLocksQuery = await this.db
        .collection(COLLECTIONS.SLOT_LOCKS)
        .where('sessionId', '==', input.sessionId)
        .where('expiresAt', '>', now)
        .get();

      const effectiveAttendees = session.attendeeCount + activeLocksQuery.size;
      if (effectiveAttendees >= session.capacity) {
        throw new Error('No available slots for this session');
      }

      // Create booking
      const lockExpiresAt = new Date(Date.now() + SLOT_LOCK_DURATION_MS);
      const bookingRef = this.db.collection(COLLECTIONS.BOOKINGS).doc();
      const bookingData = createBookingDocument(input, lockExpiresAt);

      transaction.set(bookingRef, {
        ...bookingData,
        sessionStartTime: admin.firestore.Timestamp.fromDate(input.sessionStartTime),
        lockExpiresAt: admin.firestore.Timestamp.fromDate(lockExpiresAt),
        createdAt: now,
        updatedAt: now,
      });

      // Create slot lock
      const slotLockData = createSlotLockDocument(input.sessionId, input.parentId, bookingRef.id);
      transaction.set(lockRef, {
        ...slotLockData,
        expiresAt: admin.firestore.Timestamp.fromDate(slotLockData.expiresAt),
        createdAt: now,
      });

      return {
        bookingId: bookingRef.id,
        lockExpiresAt,
        isExisting: false,
      };
    });

    // Generate payment link if requested and not existing booking
    let checkoutUrl: string | undefined;
    if (generatePaymentLink && !result.isExisting && input.paymentMethod === 'stripe') {
      const userDoc = await this.db.collection(COLLECTIONS.USERS).doc(input.parentId).get();
      const user = userDoc.data() as User;

      const checkoutResult = await paymentService.createCheckoutSession({
        bookingId: result.bookingId,
        sessionTitle: input.sessionTitle,
        amount: input.amount,
        currency: input.currency || 'MYR',
        customerEmail: user.email,
        customerId: user.stripeCustomerId,
      });

      checkoutUrl = checkoutResult.checkoutUrl;
    }

    return {
      bookingId: result.bookingId,
      lockExpiresAt: result.lockExpiresAt,
      checkoutUrl,
    };
  }

  /**
   * Confirms booking with credit payment
   *
   * INPUT: Booking ID, user credits
   * PROCESS: Deduct credits, confirm booking
   * OUTPUT: Success status
   */
  async confirmWithCredits(
    bookingId: string,
    userId: string
  ): Promise<{ success: boolean; creditsUsed: number }> {
    const bookingRef = this.db.collection(COLLECTIONS.BOOKINGS).doc(bookingId);
    const userRef = this.db.collection(COLLECTIONS.USERS).doc(userId);

    return this.db.runTransaction(async (transaction) => {
      const bookingDoc = await transaction.get(bookingRef);
      if (!bookingDoc.exists) {
        throw new Error('Booking not found');
      }

      const booking = { id: bookingDoc.id, ...bookingDoc.data() } as Booking;

      // Validate booking state
      if (booking.status !== 'PENDING') {
        throw new Error(`Cannot confirm booking with status: ${booking.status}`);
      }
      if (booking.parentId !== userId) {
        throw new Error('Unauthorized: Not your booking');
      }
      if (booking.paymentMethod !== 'credits') {
        throw new Error('This booking is not set for credit payment');
      }

      // Get session for credit requirement
      const sessionDoc = await transaction.get(
        this.db.collection(COLLECTIONS.SESSIONS).doc(booking.sessionId)
      );
      if (!sessionDoc.exists) {
        throw new Error('Session not found');
      }

      const session = sessionDoc.data() as Session;
      const creditsRequired = session.creditsRequired;

      // Get user and check credits
      const userDoc = await transaction.get(userRef);
      if (!userDoc.exists) {
        throw new Error('User not found');
      }

      const user = userDoc.data() as User;
      if (user.credits < creditsRequired) {
        throw new Error(`Insufficient credits. Required: ${creditsRequired}, Available: ${user.credits}`);
      }

      const now = admin.firestore.Timestamp.now();

      // Deduct credits
      transaction.update(userRef, {
        credits: admin.firestore.FieldValue.increment(-creditsRequired),
        updatedAt: now,
      });

      // Update booking to PAID
      transaction.update(bookingRef, {
        status: 'PAID',
        creditsUsed: creditsRequired,
        paidAt: now,
        updatedAt: now,
      });

      // Add attendee to session
      transaction.update(this.db.collection(COLLECTIONS.SESSIONS).doc(booking.sessionId), {
        attendees: admin.firestore.FieldValue.arrayUnion(userId),
        attendeeCount: admin.firestore.FieldValue.increment(1),
        updatedAt: now,
      });

      // Delete slot lock
      const lockId = `${booking.sessionId}_${userId}`;
      transaction.delete(this.db.collection(COLLECTIONS.SLOT_LOCKS).doc(lockId));

      // Log credit transaction
      const creditLogRef = this.db.collection('creditLogs').doc();
      transaction.set(creditLogRef, {
        userId,
        type: 'deduct',
        amount: -creditsRequired,
        previousBalance: user.credits,
        newBalance: user.credits - creditsRequired,
        reason: `Booking: ${booking.sessionTitle}`,
        referenceId: bookingId,
        referenceType: 'booking',
        createdAt: now,
      });

      return { success: true, creditsUsed: creditsRequired };
    });
  }

  /**
   * Cancels a booking
   *
   * INPUT: Booking ID, reason, who cancelled
   * PROCESS: Update status, process refund if applicable
   * OUTPUT: Cancellation result
   */
  async cancelBooking(
    bookingId: string,
    reason: string,
    cancelledBy: 'parent' | 'coach' | 'system',
    processRefund = true
  ): Promise<CancelBookingResult> {
    const bookingRef = this.db.collection(COLLECTIONS.BOOKINGS).doc(bookingId);
    const bookingDoc = await bookingRef.get();

    if (!bookingDoc.exists) {
      return { success: false, message: 'Booking not found' };
    }

    const booking = { id: bookingDoc.id, ...bookingDoc.data() } as Booking;

    // Validate transition
    if (!isValidTransition(booking.status, 'CANCELLED')) {
      return { success: false, message: `Cannot cancel booking with status: ${booking.status}` };
    }

    const now = admin.firestore.Timestamp.now();

    // Process refund if booking was paid
    let refundAmount: number | undefined;
    if (booking.status === 'PAID' && processRefund) {
      if (booking.stripePaymentIntentId) {
        const refund = await paymentService.processRefund(bookingId);
        refundAmount = refund.amount;
      } else if (booking.creditsUsed) {
        // Refund credits
        await this.db.collection(COLLECTIONS.USERS).doc(booking.parentId).update({
          credits: admin.firestore.FieldValue.increment(booking.creditsUsed),
          updatedAt: now,
        });
        refundAmount = booking.creditsUsed;
      }
    }

    // Update booking
    await bookingRef.update({
      status: 'CANCELLED',
      cancellation: {
        reason,
        cancelledBy,
        cancelledAt: now,
        refundAmount,
        refundStatus: refundAmount ? 'processed' : undefined,
      },
      updatedAt: now,
    });

    // If was PAID, remove from session attendees
    if (booking.status === 'PAID') {
      await this.db.collection(COLLECTIONS.SESSIONS).doc(booking.sessionId).update({
        attendees: admin.firestore.FieldValue.arrayRemove(booking.parentId),
        attendeeCount: admin.firestore.FieldValue.increment(-1),
        updatedAt: now,
      });
    }

    // Delete slot lock if exists
    const lockId = `${booking.sessionId}_${booking.parentId}`;
    await this.db.collection(COLLECTIONS.SLOT_LOCKS).doc(lockId).delete();

    return {
      success: true,
      refundAmount,
      message: `Booking cancelled${refundAmount ? ` with refund of ${refundAmount}` : ''}`,
    };
  }

  /**
   * Gets booking by ID
   */
  async getBooking(bookingId: string): Promise<Booking | null> {
    const doc = await this.db.collection(COLLECTIONS.BOOKINGS).doc(bookingId).get();
    if (!doc.exists) return null;
    return { id: doc.id, ...doc.data() } as Booking;
  }

  /**
   * Gets bookings for a user
   */
  async getUserBookings(userId: string, status?: BookingStatus[]): Promise<Booking[]> {
    let query: admin.firestore.Query = this.db
      .collection(COLLECTIONS.BOOKINGS)
      .where('parentId', '==', userId);

    if (status && status.length > 0) {
      query = query.where('status', 'in', status);
    }

    query = query.orderBy('createdAt', 'desc');

    const snapshot = await query.get();
    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Booking);
  }

  /**
   * Gets bookings for a session
   */
  async getSessionBookings(sessionId: string): Promise<Booking[]> {
    const snapshot = await this.db
      .collection(COLLECTIONS.BOOKINGS)
      .where('sessionId', '==', sessionId)
      .where('status', 'in', ['PENDING', 'PAID'])
      .get();

    return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as Booking);
  }
}

export const bookingService = new BookingService();
