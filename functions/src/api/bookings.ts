/**
 * Bookings API Routes
 *
 * Endpoints for booking management.
 */

import { Router, Response } from 'express';
import * as admin from 'firebase-admin';
import {
  Session,
  BookingStatus,
  CreateBookingInput,
  COLLECTIONS,
} from '../models';
import { bookingService } from '../services';
import { AuthenticatedRequest, requireParent } from '../middleware/auth';
import { successResponse, errorResponse, HttpStatus } from '../types/api';

const router = Router();
const db = admin.firestore();
const BOOKING_STATUS_VALUES: BookingStatus[] = ['PENDING', 'PAID', 'COMPLETED', 'CANCELLED', 'EXPIRED'];

/**
 * GET /bookings
 * List user's bookings
 *
 * Query params:
 *   - status: Filter by status (comma-separated)
 *   - limit: Number of results (default: 20)
 */
router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { status, limit = '20' } = req.query;
    const statusFilter = status
      ? (status as string)
          .split(',')
          .filter((value): value is BookingStatus =>
            BOOKING_STATUS_VALUES.includes(value as BookingStatus)
          )
      : undefined;

    const bookings = await bookingService.getUserBookings(
      req.user!.uid,
      statusFilter
    );

    res.json(successResponse(bookings.slice(0, parseInt(limit as string, 10))));
  } catch (error) {
    console.error('Error listing bookings:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to list bookings')
    );
  }
});

/**
 * GET /bookings/:id
 * Get booking by ID
 */
router.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const booking = await bookingService.getBooking(id);

    if (!booking) {
      res.status(HttpStatus.NOT_FOUND).json(errorResponse('Booking not found'));
      return;
    }

    // Verify ownership
    if (booking.parentId !== req.user!.uid && req.user!.role !== 'admin') {
      res.status(HttpStatus.FORBIDDEN).json(errorResponse('Access denied'));
      return;
    }

    res.json(successResponse(booking));
  } catch (error) {
    console.error('Error getting booking:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to get booking')
    );
  }
});

/**
 * POST /bookings
 * Create a new booking
 *
 * Body:
 *   - sessionId: Session to book
 *   - studentId: Student ID
 *   - studentName: Student name
 *   - paymentMethod: 'stripe' | 'credits' | 'cash'
 *   - notes?: Optional notes
 */
router.post('/', requireParent, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { sessionId, studentId, studentName, paymentMethod, notes } = req.body;

    // Get session details
    const sessionDoc = await db.collection(COLLECTIONS.SESSIONS).doc(sessionId).get();
    if (!sessionDoc.exists) {
      res.status(HttpStatus.NOT_FOUND).json(errorResponse('Session not found'));
      return;
    }

    const session = { id: sessionDoc.id, ...sessionDoc.data() } as Session;

    const input: CreateBookingInput = {
      sessionId,
      sessionTitle: session.title,
      sessionStartTime: session.startTime.toDate(),
      parentId: req.user!.uid,
      parentName: req.user!.userData.name,
      student: {
        id: studentId,
        name: studentName,
      },
      paymentMethod,
      amount: session.price,
      currency: session.currency,
      notes,
    };

    const result = await bookingService.createBooking(input, paymentMethod === 'stripe');

    res.status(HttpStatus.CREATED).json(
      successResponse({
        bookingId: result.bookingId,
        lockExpiresAt: result.lockExpiresAt.toISOString(),
        checkoutUrl: result.checkoutUrl,
        message: result.checkoutUrl
          ? 'Complete payment to confirm booking'
          : 'Booking created. Complete payment within 15 minutes.',
      })
    );
  } catch (error) {
    console.error('Error creating booking:', error);

    const status = (error as Error).message.includes('No available slots')
      ? HttpStatus.CONFLICT
      : HttpStatus.INTERNAL_SERVER_ERROR;

    res.status(status).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to create booking')
    );
  }
});

/**
 * POST /bookings/:id/confirm-credits
 * Confirm booking with credit payment
 */
router.post('/:id/confirm-credits', requireParent, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;

    const result = await bookingService.confirmWithCredits(id, req.user!.uid);

    res.json(
      successResponse({
        ...result,
        message: 'Booking confirmed with credits',
      })
    );
  } catch (error) {
    console.error('Error confirming booking:', error);

    const status = (error as Error).message.includes('Insufficient')
      ? HttpStatus.UNPROCESSABLE_ENTITY
      : HttpStatus.INTERNAL_SERVER_ERROR;

    res.status(status).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to confirm booking')
    );
  }
});

/**
 * POST /bookings/:id/cancel
 * Cancel a booking
 *
 * Body:
 *   - reason: Cancellation reason
 */
router.post('/:id/cancel', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { reason } = req.body;

    if (!reason) {
      res.status(HttpStatus.BAD_REQUEST).json(errorResponse('Cancellation reason is required'));
      return;
    }

    // Get booking to verify ownership
    const booking = await bookingService.getBooking(id);
    if (!booking) {
      res.status(HttpStatus.NOT_FOUND).json(errorResponse('Booking not found'));
      return;
    }

    if (booking.parentId !== req.user!.uid && req.user!.role !== 'admin') {
      res.status(HttpStatus.FORBIDDEN).json(errorResponse('Access denied'));
      return;
    }

    const result = await bookingService.cancelBooking(id, reason, 'parent');

    if (!result.success) {
      res.status(HttpStatus.BAD_REQUEST).json(errorResponse(result.message));
      return;
    }

    res.json(successResponse(result));
  } catch (error) {
    console.error('Error cancelling booking:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to cancel booking')
    );
  }
});

export default router;
