/**
 * Attendance API Routes
 *
 * Endpoints for attendance recording and makeup vouchers.
 */

import { Router, Response } from 'express';
import * as admin from 'firebase-admin';
import {
  Session,
  RecordAttendanceInput,
  COLLECTIONS,
} from '../models';
import { creditService } from '../services';
import { AuthenticatedRequest, requireCoach } from '../middleware/auth';
import { successResponse, errorResponse, HttpStatus } from '../types/api';

const router = Router();
const db = admin.firestore();

/**
 * GET /attendance/session/:sessionId
 * Get attendance records for a session (coach only)
 */
router.get('/session/:sessionId', requireCoach, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { sessionId } = req.params;

    // Get session to verify ownership
    const sessionDoc = await db.collection(COLLECTIONS.SESSIONS).doc(sessionId).get();
    if (!sessionDoc.exists) {
      res.status(HttpStatus.NOT_FOUND).json(errorResponse('Session not found'));
      return;
    }

    const session = sessionDoc.data() as Session;
    if (session.coachId !== req.user!.uid && req.user!.role !== 'admin') {
      res.status(HttpStatus.FORBIDDEN).json(errorResponse('Access denied'));
      return;
    }

    const snapshot = await db
      .collection(COLLECTIONS.ATTENDANCE)
      .where('sessionId', '==', sessionId)
      .get();

    const attendance = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));

    res.json(successResponse(attendance));
  } catch (error) {
    console.error('Error getting attendance:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to get attendance')
    );
  }
});

/**
 * POST /attendance
 * Record attendance for a session (coach only)
 *
 * Body:
 *   - sessionId: Session ID
 *   - records: Array of { studentId, studentName, parentId, status, reason? }
 */
router.post('/', requireCoach, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { sessionId, records } = req.body;

    if (!sessionId || !records || !Array.isArray(records)) {
      res.status(HttpStatus.BAD_REQUEST).json(
        errorResponse('Session ID and records array are required')
      );
      return;
    }

    // Get session to verify ownership and get credit requirement
    const sessionDoc = await db.collection(COLLECTIONS.SESSIONS).doc(sessionId).get();
    if (!sessionDoc.exists) {
      res.status(HttpStatus.NOT_FOUND).json(errorResponse('Session not found'));
      return;
    }

    const session = { id: sessionDoc.id, ...sessionDoc.data() } as Session;

    if (session.coachId !== req.user!.uid && req.user!.role !== 'admin') {
      res.status(HttpStatus.FORBIDDEN).json(errorResponse('Access denied'));
      return;
    }

    const results = [];

    for (const record of records) {
      try {
        const input: RecordAttendanceInput = {
          sessionId,
          sessionTitle: session.title,
          sessionDate: session.startTime.toDate(),
          studentId: record.studentId,
          studentName: record.studentName,
          parentId: record.parentId,
          status: record.status,
          recordedBy: req.user!.uid,
          notes: record.notes,
          reason: record.reason,
        };

        const result = await creditService.processAttendanceWithCredits(
          input,
          session.creditsRequired
        );

        results.push({
          studentId: record.studentId,
          success: true,
          ...result,
        });
      } catch (error) {
        results.push({
          studentId: record.studentId,
          success: false,
          error: error instanceof Error ? error.message : 'Failed to record attendance',
        });
      }
    }

    // Update session status to completed
    await db.collection(COLLECTIONS.SESSIONS).doc(sessionId).update({
      status: 'completed',
      updatedAt: admin.firestore.Timestamp.now(),
    });

    const successful = results.filter((r) => r.success).length;
    const failed = results.filter((r) => !r.success).length;

    res.json(
      successResponse({
        processed: successful,
        failed,
        results,
      })
    );
  } catch (error) {
    console.error('Error recording attendance:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to record attendance')
    );
  }
});

/**
 * GET /attendance/vouchers
 * Get user's makeup vouchers
 *
 * Query params:
 *   - status: Filter by status (active, redeemed, expired)
 */
router.get('/vouchers', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { status } = req.query;

    let query: admin.firestore.Query = db
      .collection(COLLECTIONS.MAKEUP_VOUCHERS)
      .where('parentId', '==', req.user!.uid);

    if (status) {
      query = query.where('status', '==', status);
    }

    query = query.orderBy('createdAt', 'desc');

    const snapshot = await query.get();
    const vouchers = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));

    res.json(successResponse(vouchers));
  } catch (error) {
    console.error('Error getting vouchers:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to get vouchers')
    );
  }
});

/**
 * POST /attendance/vouchers/:id/redeem
 * Redeem a makeup voucher
 *
 * Body:
 *   - sessionId: Session to redeem voucher for
 */
router.post('/vouchers/:id/redeem', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { sessionId } = req.body;

    if (!sessionId) {
      res.status(HttpStatus.BAD_REQUEST).json(errorResponse('Session ID is required'));
      return;
    }

    // Verify voucher ownership
    const voucherDoc = await db.collection(COLLECTIONS.MAKEUP_VOUCHERS).doc(id).get();
    if (!voucherDoc.exists) {
      res.status(HttpStatus.NOT_FOUND).json(errorResponse('Voucher not found'));
      return;
    }

    const voucher = voucherDoc.data();
    if (voucher?.parentId !== req.user!.uid) {
      res.status(HttpStatus.FORBIDDEN).json(errorResponse('Access denied'));
      return;
    }

    const result = await creditService.redeemVoucher(id, sessionId, req.user!.uid);

    if (!result.success) {
      res.status(HttpStatus.BAD_REQUEST).json(errorResponse(result.message));
      return;
    }

    res.json(successResponse(result));
  } catch (error) {
    console.error('Error redeeming voucher:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to redeem voucher')
    );
  }
});

/**
 * GET /attendance/history
 * Get user's attendance history
 *
 * Query params:
 *   - limit: Number of records (default: 50)
 */
router.get('/history', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { limit = '50' } = req.query;

    const snapshot = await db
      .collection(COLLECTIONS.ATTENDANCE)
      .where('parentId', '==', req.user!.uid)
      .orderBy('sessionDate', 'desc')
      .limit(parseInt(limit as string, 10))
      .get();

    const history = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));

    res.json(successResponse(history));
  } catch (error) {
    console.error('Error getting attendance history:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to get attendance history')
    );
  }
});

export default router;
