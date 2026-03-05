/**
 * Booking Expired Trigger
 *
 * Firestore trigger that handles expired bookings.
 * Runs when a slot lock document is deleted or expires.
 */

import * as functions from 'firebase-functions';
import * as admin from 'firebase-admin';
import { SlotLock, Booking, COLLECTIONS } from '../models';

/**
 * Triggered when a slot lock is deleted
 * Checks if associated booking should be expired
 */
export const onSlotLockDeleted = functions.firestore
  .document(`${COLLECTIONS.SLOT_LOCKS}/{lockId}`)
  .onDelete(async (snapshot, context) => {
    const lock = snapshot.data() as SlotLock;
    const { lockId } = context.params;

    console.log(`Slot lock deleted: ${lockId}`);

    if (!lock.bookingId) {
      return;
    }

    const db = admin.firestore();
    const bookingRef = db.collection(COLLECTIONS.BOOKINGS).doc(lock.bookingId);
    const bookingDoc = await bookingRef.get();

    if (!bookingDoc.exists) {
      return;
    }

    const booking = bookingDoc.data() as Booking;

    // Only expire if still pending
    if (booking.status === 'PENDING') {
      await bookingRef.update({
        status: 'EXPIRED',
        updatedAt: admin.firestore.Timestamp.now(),
      });

      console.log(`Booking ${lock.bookingId} marked as expired`);
    }
  });

/**
 * Scheduled function to clean up expired locks
 * Runs every 5 minutes
 */
export const cleanupExpiredLocks = functions.pubsub
  .schedule('*/5 * * * *')
  .timeZone('Asia/Singapore')
  .onRun(async () => {
    console.log('Running expired lock cleanup...');

    const db = admin.firestore();
    const now = admin.firestore.Timestamp.now();

    // Get all expired locks
    const expiredLocks = await db
      .collection(COLLECTIONS.SLOT_LOCKS)
      .where('expiresAt', '<', now)
      .limit(500)
      .get();

    if (expiredLocks.empty) {
      console.log('No expired locks found');
      return null;
    }

    console.log(`Found ${expiredLocks.size} expired locks`);

    const batch = db.batch();
    let expiredBookings = 0;

    for (const lockDoc of expiredLocks.docs) {
      const lock = lockDoc.data() as SlotLock;

      // Update associated booking to expired
      if (lock.bookingId) {
        const bookingRef = db.collection(COLLECTIONS.BOOKINGS).doc(lock.bookingId);
        const bookingDoc = await bookingRef.get();

        if (bookingDoc.exists) {
          const booking = bookingDoc.data() as Booking;
          if (booking.status === 'PENDING') {
            batch.update(bookingRef, {
              status: 'EXPIRED',
              updatedAt: now,
            });
            expiredBookings++;
          }
        }
      }

      // Delete the lock
      batch.delete(lockDoc.ref);
    }

    await batch.commit();

    console.log(`Cleanup complete: ${expiredLocks.size} locks deleted, ${expiredBookings} bookings expired`);

    return { locksDeleted: expiredLocks.size, bookingsExpired: expiredBookings };
  });
