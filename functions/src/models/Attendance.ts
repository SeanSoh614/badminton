/**
 * Attendance Model Definition
 *
 * Tracks session attendance with automatic credit deduction.
 * Generates makeup vouchers for excused absences.
 *
 * Collection: attendance
 * Document ID: Auto-generated
 */

import { firestore } from 'firebase-admin';

export type AttendanceStatus = 'attended' | 'absent' | 'excused' | 'late';

export interface Attendance {
  /** Auto-generated document ID */
  id: string;

  /** Reference to session */
  sessionId: string;

  /** Session title (denormalized) */
  sessionTitle: string;

  /** Session date (denormalized for queries) */
  sessionDate: firestore.Timestamp;

  /** Student ID */
  studentId: string;

  /** Student name (denormalized) */
  studentName: string;

  /** Parent UID (for credit operations) */
  parentId: string;

  /** Attendance status */
  status: AttendanceStatus;

  /** Check-in timestamp */
  checkedInAt?: firestore.Timestamp;

  /** Coach who recorded attendance */
  recordedBy: string;

  /** Whether credits were deducted */
  creditsDeducted: boolean;

  /** Number of credits deducted */
  creditsAmount: number;

  /** Previous credit balance (audit trail) */
  previousCredits?: number;

  /** New credit balance (audit trail) */
  newCredits?: number;

  /** Notes from coach */
  notes?: string;

  /** Reason (for excused/late) */
  reason?: string;

  /** Reference to makeup voucher (if excused) */
  makeupVoucherId?: string;

  /** Timestamp when created */
  createdAt: firestore.Timestamp;

  /** Timestamp of last update */
  updatedAt: firestore.Timestamp;
}

/**
 * Makeup Voucher for excused absences
 *
 * Collection: makeupVouchers
 * Document ID: Auto-generated
 */
export type VoucherStatus = 'active' | 'redeemed' | 'expired';

export interface MakeupVoucher {
  /** Auto-generated document ID */
  id: string;

  /** Parent UID */
  parentId: string;

  /** Student ID */
  studentId: string;

  /** Student name (denormalized) */
  studentName: string;

  /** Original session that was missed */
  originalSessionId: string;

  /** Original session title */
  originalSessionTitle: string;

  /** Original session date */
  originalSessionDate: firestore.Timestamp;

  /** Original attendance record */
  originalAttendanceId: string;

  /** Voucher status */
  status: VoucherStatus;

  /** Session where voucher was redeemed */
  redeemedSessionId?: string;

  /** When voucher was redeemed */
  redeemedAt?: firestore.Timestamp;

  /** User/coach who redeemed the voucher */
  redeemedBy?: string;

  /** Voucher expiration date */
  expiresAt: firestore.Timestamp;

  /** Reason for excused absence */
  reason: string;

  /** Coach who approved the excuse */
  approvedBy: string;

  /** Timestamp when created */
  createdAt: firestore.Timestamp;

  /** Timestamp of last update */
  updatedAt: firestore.Timestamp;
}

/** Voucher validity: 30 days */
export const VOUCHER_VALIDITY_DAYS = 30;

/**
 * Input for recording attendance
 */
export interface RecordAttendanceInput {
  sessionId: string;
  sessionTitle: string;
  sessionDate: Date;
  studentId: string;
  studentName: string;
  parentId: string;
  status: AttendanceStatus;
  recordedBy: string;
  notes?: string;
  reason?: string;
}

/**
 * Creates an Attendance document
 */
export function createAttendanceDocument(
  input: RecordAttendanceInput
): Omit<Attendance, 'id' | 'createdAt' | 'updatedAt' | 'sessionDate'> & { sessionDate: Date } {
  return {
    sessionId: input.sessionId,
    sessionTitle: input.sessionTitle,
    sessionDate: input.sessionDate,
    studentId: input.studentId,
    studentName: input.studentName,
    parentId: input.parentId,
    status: input.status,
    recordedBy: input.recordedBy,
    creditsDeducted: false,
    creditsAmount: 0,
    notes: input.notes,
    reason: input.reason,
  };
}

/**
 * Creates a MakeupVoucher document
 */
export function createMakeupVoucherDocument(
  attendance: Attendance,
  reason: string,
  approvedBy: string
): Omit<MakeupVoucher, 'id' | 'createdAt' | 'updatedAt' | 'expiresAt' | 'originalSessionDate'> & {
  expiresAt: Date;
  originalSessionDate: Date;
} {
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + VOUCHER_VALIDITY_DAYS);

  return {
    parentId: attendance.parentId,
    studentId: attendance.studentId,
    studentName: attendance.studentName,
    originalSessionId: attendance.sessionId,
    originalSessionTitle: attendance.sessionTitle,
    originalSessionDate: attendance.sessionDate.toDate(),
    originalAttendanceId: attendance.id,
    status: 'active',
    reason,
    approvedBy,
    expiresAt,
  };
}

/**
 * Validates attendance input
 */
export function validateAttendanceInput(input: Partial<RecordAttendanceInput>): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!input.sessionId) errors.push('Session ID is required');
  if (!input.studentId) errors.push('Student ID is required');
  if (!input.parentId) errors.push('Parent ID is required');
  if (!input.recordedBy) errors.push('Recorded by (coach ID) is required');
  if (!input.status || !['attended', 'absent', 'excused', 'late'].includes(input.status)) {
    errors.push('Valid status is required');
  }
  if (input.status === 'excused' && !input.reason?.trim()) {
    errors.push('Reason is required for excused absences');
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Determines if credits should be deducted
 *
 * - attended: YES (used the session)
 * - absent: YES (no-show penalty)
 * - late: YES (still attended)
 * - excused: NO (voucher issued instead)
 */
export function shouldDeductCredits(status: AttendanceStatus): boolean {
  return status === 'attended' || status === 'absent' || status === 'late';
}

/**
 * Checks if voucher is redeemable
 */
export function isVoucherRedeemable(voucher: MakeupVoucher, now: Date): boolean {
  if (voucher.status !== 'active') return false;
  return now < voucher.expiresAt.toDate();
}

/** Firestore collection names */
export const ATTENDANCE_COLLECTION = 'attendance';
export const MAKEUP_VOUCHERS_COLLECTION = 'makeupVouchers';
