/**
 * Credit Service
 *
 * Handles all credit-related operations with atomic transactions.
 * Ensures credit deduction and attendance records are always synchronized.
 */

import * as admin from 'firebase-admin';
import {
  User,
  Attendance,
  MakeupVoucher,
  RecordAttendanceInput,
  createAttendanceDocument,
  createMakeupVoucherDocument,
  shouldDeductCredits,
  validateAttendanceInput,
  COLLECTIONS,
} from '../models';

export interface DeductCreditsInput {
  userId: string;
  amount: number;
  reason: string;
  referenceId?: string;
  referenceType?: 'session' | 'booking' | 'penalty';
}

export interface DeductCreditsResult {
  success: boolean;
  previousBalance: number;
  newBalance: number;
  amountDeducted: number;
}

export interface AddCreditsInput {
  userId: string;
  amount: number;
  reason: string;
  referenceId?: string;
  referenceType?: 'purchase' | 'refund' | 'voucher' | 'adjustment';
}

export interface ProcessAttendanceResult {
  attendanceId: string;
  creditsDeducted: number;
  voucherId?: string;
  insufficientCredits: boolean;
  previousBalance: number;
  newBalance: number;
}

/**
 * Credit Service Class
 *
 * All credit operations use Firestore transactions to ensure atomicity.
 */
export class CreditService {
  private db: admin.firestore.Firestore;

  constructor() {
    this.db = admin.firestore();
  }

  /**
   * Deducts credits from user account (atomic transaction)
   *
   * INPUT: User ID, amount, reason
   * PROCESS:
   *   1. Verify user exists
   *   2. Check sufficient balance
   *   3. Atomically deduct credits
   *   4. Log transaction
   * OUTPUT: Previous/new balance, success status
   */
  async deductCredits(input: DeductCreditsInput): Promise<DeductCreditsResult> {
    const userRef = this.db.collection(COLLECTIONS.USERS).doc(input.userId);

    return this.db.runTransaction(async (transaction) => {
      const userDoc = await transaction.get(userRef);

      if (!userDoc.exists) {
        throw new Error(`User ${input.userId} not found`);
      }

      const user = userDoc.data() as User;
      const previousBalance = user.credits;

      if (previousBalance < input.amount) {
        return {
          success: false,
          previousBalance,
          newBalance: previousBalance,
          amountDeducted: 0,
        };
      }

      const newBalance = previousBalance - input.amount;
      const now = admin.firestore.Timestamp.now();

      // Update user credits
      transaction.update(userRef, {
        credits: newBalance,
        updatedAt: now,
      });

      // Log credit transaction
      const logRef = this.db.collection('creditLogs').doc();
      transaction.set(logRef, {
        userId: input.userId,
        type: 'deduct',
        amount: -input.amount,
        previousBalance,
        newBalance,
        reason: input.reason,
        referenceId: input.referenceId,
        referenceType: input.referenceType,
        createdAt: now,
      });

      return {
        success: true,
        previousBalance,
        newBalance,
        amountDeducted: input.amount,
      };
    });
  }

  /**
   * Adds credits to user account (atomic transaction)
   *
   * INPUT: User ID, amount, reason
   * PROCESS: Atomically add credits and log
   * OUTPUT: Previous/new balance
   */
  async addCredits(input: AddCreditsInput): Promise<DeductCreditsResult> {
    const userRef = this.db.collection(COLLECTIONS.USERS).doc(input.userId);

    return this.db.runTransaction(async (transaction) => {
      const userDoc = await transaction.get(userRef);

      if (!userDoc.exists) {
        throw new Error(`User ${input.userId} not found`);
      }

      const user = userDoc.data() as User;
      const previousBalance = user.credits;
      const newBalance = previousBalance + input.amount;
      const now = admin.firestore.Timestamp.now();

      // Update user credits
      transaction.update(userRef, {
        credits: newBalance,
        updatedAt: now,
      });

      // Log credit transaction
      const logRef = this.db.collection('creditLogs').doc();
      transaction.set(logRef, {
        userId: input.userId,
        type: 'add',
        amount: input.amount,
        previousBalance,
        newBalance,
        reason: input.reason,
        referenceId: input.referenceId,
        referenceType: input.referenceType,
        createdAt: now,
      });

      return {
        success: true,
        previousBalance,
        newBalance,
        amountDeducted: 0,
      };
    });
  }

  /**
   * Processes attendance with atomic credit deduction
   *
   * INPUT: Attendance record details
   * PROCESS:
   *   1. Validate input
   *   2. Check for duplicate attendance
   *   3. Get session credit requirements
   *   4. In single transaction:
   *      - Create attendance record
   *      - Deduct credits (if applicable)
   *      - Create makeup voucher (if excused)
   *   5. Return results
   * OUTPUT: Attendance ID, credits deducted, voucher ID
   *
   * CRITICAL: This is an atomic operation - either all succeed or all fail
   */
  async processAttendanceWithCredits(
    input: RecordAttendanceInput,
    creditsRequired: number
  ): Promise<ProcessAttendanceResult> {
    // Validate input
    const validation = validateAttendanceInput(input);
    if (!validation.valid) {
      throw new Error(validation.errors.join(', '));
    }

    const userRef = this.db.collection(COLLECTIONS.USERS).doc(input.parentId);

    return this.db.runTransaction(async (transaction) => {
      // Check for existing attendance record
      const existingQuery = await this.db
        .collection(COLLECTIONS.ATTENDANCE)
        .where('sessionId', '==', input.sessionId)
        .where('studentId', '==', input.studentId)
        .limit(1)
        .get();

      if (!existingQuery.empty) {
        throw new Error('Attendance already recorded for this student');
      }

      // Get user for credit operations
      const userDoc = await transaction.get(userRef);
      if (!userDoc.exists) {
        throw new Error('User not found');
      }

      const user = { uid: userDoc.id, ...userDoc.data() } as User;
      const previousBalance = user.credits;
      const now = admin.firestore.Timestamp.now();

      let creditsDeducted = 0;
      let newBalance = previousBalance;
      let voucherId: string | undefined;
      let insufficientCredits = false;

      // Create attendance document
      const attendanceRef = this.db.collection(COLLECTIONS.ATTENDANCE).doc();
      const attendanceData = createAttendanceDocument(input);

      if (shouldDeductCredits(input.status)) {
        // Check if user has sufficient credits
        if (previousBalance < creditsRequired) {
          insufficientCredits = true;
          // Still record attendance but flag insufficient credits
          transaction.set(attendanceRef, {
            ...attendanceData,
            sessionDate: admin.firestore.Timestamp.fromDate(input.sessionDate),
            creditsDeducted: false,
            creditsAmount: 0,
            previousCredits: previousBalance,
            newCredits: previousBalance,
            notes: `${attendanceData.notes || ''} [INSUFFICIENT CREDITS]`.trim(),
            createdAt: now,
            updatedAt: now,
          });
        } else {
          // Deduct credits
          creditsDeducted = creditsRequired;
          newBalance = previousBalance - creditsDeducted;

          // Update user credits
          transaction.update(userRef, {
            credits: newBalance,
            updatedAt: now,
          });

          // Create attendance with credit info
          transaction.set(attendanceRef, {
            ...attendanceData,
            sessionDate: admin.firestore.Timestamp.fromDate(input.sessionDate),
            creditsDeducted: true,
            creditsAmount: creditsDeducted,
            previousCredits: previousBalance,
            newCredits: newBalance,
            createdAt: now,
            updatedAt: now,
          });

          // Log credit deduction
          const creditLogRef = this.db.collection('creditLogs').doc();
          transaction.set(creditLogRef, {
            userId: input.parentId,
            type: 'deduct',
            amount: -creditsDeducted,
            previousBalance,
            newBalance,
            reason: `Attendance: ${input.sessionTitle}`,
            referenceId: attendanceRef.id,
            referenceType: 'session',
            createdAt: now,
          });
        }
      } else if (input.status === 'excused') {
        // Create makeup voucher for excused absence
        const voucherRef = this.db.collection(COLLECTIONS.MAKEUP_VOUCHERS).doc();
        voucherId = voucherRef.id;

        // Create attendance without credit deduction
        transaction.set(attendanceRef, {
          ...attendanceData,
          sessionDate: admin.firestore.Timestamp.fromDate(input.sessionDate),
          creditsDeducted: false,
          creditsAmount: 0,
          previousCredits: previousBalance,
          newCredits: previousBalance,
          makeupVoucherId: voucherId,
          createdAt: now,
          updatedAt: now,
        });

        // Create voucher
        const voucherData = createMakeupVoucherDocument(
          {
            ...attendanceData,
            id: attendanceRef.id,
            sessionDate: admin.firestore.Timestamp.fromDate(input.sessionDate),
          } as Attendance,
          input.reason || 'Excused absence',
          input.recordedBy
        );

        transaction.set(voucherRef, {
          ...voucherData,
          originalSessionDate: admin.firestore.Timestamp.fromDate(voucherData.originalSessionDate),
          expiresAt: admin.firestore.Timestamp.fromDate(voucherData.expiresAt),
          createdAt: now,
          updatedAt: now,
        });
      }

      return {
        attendanceId: attendanceRef.id,
        creditsDeducted,
        voucherId,
        insufficientCredits,
        previousBalance,
        newBalance,
      };
    });
  }

  /**
   * Gets user's current credit balance
   */
  async getBalance(userId: string): Promise<number> {
    const userDoc = await this.db.collection(COLLECTIONS.USERS).doc(userId).get();
    if (!userDoc.exists) {
      throw new Error('User not found');
    }
    return (userDoc.data() as User).credits;
  }

  /**
   * Gets credit transaction history for a user
   */
  async getCreditHistory(
    userId: string,
    limit = 50
  ): Promise<
    Array<{
      type: 'add' | 'deduct';
      amount: number;
      reason: string;
      createdAt: admin.firestore.Timestamp;
    }>
  > {
    const snapshot = await this.db
      .collection('creditLogs')
      .where('userId', '==', userId)
      .orderBy('createdAt', 'desc')
      .limit(limit)
      .get();

    return snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        type: data.type as 'add' | 'deduct',
        amount: data.amount as number,
        reason: data.reason as string,
        createdAt: data.createdAt as admin.firestore.Timestamp,
      };
    });
  }

  /**
   * Gets users with low credits for reminder
   */
  async getUsersWithLowCredits(threshold: number, limit = 100): Promise<User[]> {
    const snapshot = await this.db
      .collection(COLLECTIONS.USERS)
      .where('credits', '<', threshold)
      .where('isActive', '==', true)
      .where('role', '==', 'parent')
      .limit(limit)
      .get();

    return snapshot.docs.map((doc) => ({ uid: doc.id, ...doc.data() }) as User);
  }

  /**
   * Redeems a makeup voucher for a session
   */
  async redeemVoucher(
    voucherId: string,
    sessionId: string,
    redeemedBy: string
  ): Promise<{ success: boolean; message: string }> {
    const voucherRef = this.db.collection(COLLECTIONS.MAKEUP_VOUCHERS).doc(voucherId);

    return this.db.runTransaction(async (transaction) => {
      const voucherDoc = await transaction.get(voucherRef);

      if (!voucherDoc.exists) {
        return { success: false, message: 'Voucher not found' };
      }

      const voucher = voucherDoc.data() as MakeupVoucher;

      if (voucher.status !== 'active') {
        return { success: false, message: `Voucher is ${voucher.status}` };
      }

      const now = admin.firestore.Timestamp.now();
      if (voucher.expiresAt.toMillis() < now.toMillis()) {
        transaction.update(voucherRef, { status: 'expired', updatedAt: now });
        return { success: false, message: 'Voucher has expired' };
      }

      // Mark voucher as redeemed
      transaction.update(voucherRef, {
        status: 'redeemed',
        redeemedSessionId: sessionId,
        redeemedBy,
        redeemedAt: now,
        updatedAt: now,
      });

      return { success: true, message: 'Voucher redeemed successfully' };
    });
  }
}

export const creditService = new CreditService();
