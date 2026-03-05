/**
 * Sessions API Routes
 *
 * Endpoints for session (class/tournament) management.
 */

import { Router, Response } from 'express';
import * as admin from 'firebase-admin';
import {
  Session,
  CreateSessionInput,
  createSessionDocument,
  validateSessionInput,
  COLLECTIONS,
} from '../models';
import { AuthenticatedRequest, requireCoach } from '../middleware/auth';
import { successResponse, errorResponse, HttpStatus } from '../types/api';

const router = Router();
const db = admin.firestore();

/**
 * GET /sessions
 * List sessions with optional filters
 *
 * Query params:
 *   - coachId: Filter by coach
 *   - status: Filter by status
 *   - type: Filter by session type
 *   - from: Filter sessions from this date (ISO string)
 *   - limit: Number of results (default: 20)
 */
router.get('/', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { coachId, status, type, from, limit = '20' } = req.query;

    let query: admin.firestore.Query = db.collection(COLLECTIONS.SESSIONS);

    if (coachId) {
      query = query.where('coachId', '==', coachId);
    }

    if (status) {
      query = query.where('status', '==', status);
    }

    if (type) {
      query = query.where('type', '==', type);
    }

    if (from) {
      query = query.where('startTime', '>=', admin.firestore.Timestamp.fromDate(new Date(from as string)));
    }

    query = query.orderBy('startTime', 'asc').limit(parseInt(limit as string, 10));

    const snapshot = await query.get();
    const sessions = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));

    res.json(successResponse(sessions));
  } catch (error) {
    console.error('Error listing sessions:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to list sessions')
    );
  }
});

/**
 * GET /sessions/:id
 * Get session by ID
 */
router.get('/:id', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const doc = await db.collection(COLLECTIONS.SESSIONS).doc(id).get();

    if (!doc.exists) {
      res.status(HttpStatus.NOT_FOUND).json(errorResponse('Session not found'));
      return;
    }

    res.json(successResponse({ id: doc.id, ...doc.data() }));
  } catch (error) {
    console.error('Error getting session:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to get session')
    );
  }
});

/**
 * POST /sessions
 * Create a new session (coach only)
 */
router.post('/', requireCoach, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const input: CreateSessionInput = {
      ...req.body,
      coachId: req.user!.uid,
      coachName: req.user!.userData.name,
      startTime: new Date(req.body.startTime),
      endTime: new Date(req.body.endTime),
    };

    const validation = validateSessionInput(input);
    if (!validation.valid) {
      res.status(HttpStatus.BAD_REQUEST).json(errorResponse(validation.errors.join(', ')));
      return;
    }

    const sessionData = createSessionDocument(input);
    const now = admin.firestore.Timestamp.now();

    const docRef = await db.collection(COLLECTIONS.SESSIONS).add({
      ...sessionData,
      startTime: admin.firestore.Timestamp.fromDate(sessionData.startTime),
      endTime: admin.firestore.Timestamp.fromDate(sessionData.endTime),
      createdAt: now,
      updatedAt: now,
    });

    res.status(HttpStatus.CREATED).json(
      successResponse({ id: docRef.id, ...sessionData })
    );
  } catch (error) {
    console.error('Error creating session:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to create session')
    );
  }
});

/**
 * PUT /sessions/:id
 * Update a session (coach/owner only)
 */
router.put('/:id', requireCoach, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const docRef = db.collection(COLLECTIONS.SESSIONS).doc(id);
    const doc = await docRef.get();

    if (!doc.exists) {
      res.status(HttpStatus.NOT_FOUND).json(errorResponse('Session not found'));
      return;
    }

    const session = doc.data() as Session;

    // Verify ownership
    if (session.coachId !== req.user!.uid && req.user!.role !== 'admin') {
      res.status(HttpStatus.FORBIDDEN).json(
        errorResponse('You can only update your own sessions')
      );
      return;
    }

    const updates: Record<string, unknown> = {
      ...req.body,
      updatedAt: admin.firestore.Timestamp.now(),
    };

    // Convert date strings to Timestamps
    if (req.body.startTime) {
      updates.startTime = admin.firestore.Timestamp.fromDate(new Date(req.body.startTime));
    }
    if (req.body.endTime) {
      updates.endTime = admin.firestore.Timestamp.fromDate(new Date(req.body.endTime));
    }

    // Recalculate duration if times changed
    if (updates.startTime || updates.endTime) {
      const updatedStart = updates.startTime as admin.firestore.Timestamp | undefined;
      const updatedEnd = updates.endTime as admin.firestore.Timestamp | undefined;
      const startTime = updatedStart?.toDate() || session.startTime.toDate();
      const endTime = updatedEnd?.toDate() || session.endTime.toDate();
      updates.durationMinutes = Math.round((endTime.getTime() - startTime.getTime()) / 60000);
    }

    await docRef.update(updates);

    res.json(successResponse({ ...session, ...updates, id }));
  } catch (error) {
    console.error('Error updating session:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to update session')
    );
  }
});

/**
 * DELETE /sessions/:id
 * Cancel a session (coach/owner only)
 */
router.delete('/:id', requireCoach, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const docRef = db.collection(COLLECTIONS.SESSIONS).doc(id);
    const doc = await docRef.get();

    if (!doc.exists) {
      res.status(HttpStatus.NOT_FOUND).json(errorResponse('Session not found'));
      return;
    }

    const session = doc.data() as Session;

    // Verify ownership
    if (session.coachId !== req.user!.uid && req.user!.role !== 'admin') {
      res.status(HttpStatus.FORBIDDEN).json(
        errorResponse('You can only cancel your own sessions')
      );
      return;
    }

    // Don't delete, just mark as cancelled
    await docRef.update({
      status: 'cancelled',
      updatedAt: admin.firestore.Timestamp.now(),
    });

    res.json(successResponse({ message: 'Session cancelled successfully' }));
  } catch (error) {
    console.error('Error cancelling session:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to cancel session')
    );
  }
});

/**
 * GET /sessions/:id/attendees
 * Get session attendees (coach only)
 */
router.get('/:id/attendees', requireCoach, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const doc = await db.collection(COLLECTIONS.SESSIONS).doc(id).get();

    if (!doc.exists) {
      res.status(HttpStatus.NOT_FOUND).json(errorResponse('Session not found'));
      return;
    }

    const session = doc.data() as Session;

    // Verify ownership
    if (session.coachId !== req.user!.uid && req.user!.role !== 'admin') {
      res.status(HttpStatus.FORBIDDEN).json(
        errorResponse('You can only view attendees for your own sessions')
      );
      return;
    }

    // Get bookings for this session
    const bookingsSnapshot = await db
      .collection(COLLECTIONS.BOOKINGS)
      .where('sessionId', '==', id)
      .where('status', '==', 'PAID')
      .get();

    const attendees = bookingsSnapshot.docs.map((doc) => ({
      bookingId: doc.id,
      ...doc.data(),
    }));

    res.json(successResponse(attendees));
  } catch (error) {
    console.error('Error getting attendees:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to get attendees')
    );
  }
});

export default router;
