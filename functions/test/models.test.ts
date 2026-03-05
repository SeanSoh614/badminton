import { firestore } from 'firebase-admin';

import {
  BOOKING_TRANSITIONS,
  createBookingDocument,
  createSlotLockDocument,
  isBookingPayable,
  isValidTransition,
  SLOT_LOCK_DURATION_MS,
  validateBookingInput,
} from '../src/models/Booking';
import {
  createSessionDocument,
  getAvailableSlots,
  hasAvailableSlots,
  validateSessionInput,
} from '../src/models/Session';
import {
  createAttendanceDocument,
  createMakeupVoucherDocument,
  isVoucherRedeemable,
  shouldDeductCredits,
  validateAttendanceInput,
  VOUCHER_VALIDITY_DAYS,
} from '../src/models/Attendance';
import { createUserDocument, validateUserInput } from '../src/models/User';

describe('Session model', () => {
  const startTime = new Date('2026-03-05T10:00:00.000Z');
  const endTime = new Date('2026-03-05T11:30:00.000Z');

  it('creates 1on1 session with enforced capacity = 1', () => {
    const session = createSessionDocument({
      coachId: 'coach_1',
      coachName: 'Coach Chen',
      title: 'Private Lesson',
      type: '1on1',
      price: 12000,
      capacity: 8,
      startTime,
      endTime,
      location: { name: 'Court 1', address: 'Sports Hall' },
    });

    expect(session.capacity).toBe(1);
    expect(session.durationMinutes).toBe(90);
    expect(session.status).toBe('scheduled');
    expect(session.creditsRequired).toBe(1);
  });

  it('validates session input with useful errors', () => {
    const result = validateSessionInput({
      coachId: '',
      title: '  ',
      type: 'group',
      price: -1,
      capacity: 0,
      startTime: new Date('2026-03-05T12:00:00.000Z'),
      endTime: new Date('2026-03-05T11:00:00.000Z'),
      location: { name: '', address: 'A' },
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Coach ID is required');
    expect(result.errors).toContain('Title is required');
    expect(result.errors).toContain('Price must be a non-negative number');
    expect(result.errors).toContain('Capacity must be at least 1');
    expect(result.errors).toContain('End time must be after start time');
    expect(result.errors).toContain('Location name is required');
  });

  it('computes slot availability correctly', () => {
    const session = {
      attendeeCount: 6,
      capacity: 8,
    } as const;

    expect(hasAvailableSlots(session as unknown as Parameters<typeof hasAvailableSlots>[0])).toBe(true);
    expect(getAvailableSlots(session as unknown as Parameters<typeof getAvailableSlots>[0])).toBe(2);
  });
});

describe('Booking model', () => {
  it('keeps booking transitions strict', () => {
    expect(isValidTransition('PENDING', 'PAID')).toBe(true);
    expect(isValidTransition('PAID', 'COMPLETED')).toBe(true);
    expect(isValidTransition('COMPLETED', 'PAID')).toBe(false);
    expect(BOOKING_TRANSITIONS.PENDING).toEqual(['PAID', 'CANCELLED', 'EXPIRED']);
  });

  it('creates booking and lock with defaults', () => {
    const lockExpiresAt = new Date(Date.now() + SLOT_LOCK_DURATION_MS);
    const booking = createBookingDocument(
      {
        sessionId: 'session_1',
        sessionTitle: 'Morning Group',
        sessionStartTime: new Date('2026-03-05T10:00:00.000Z'),
        parentId: 'parent_1',
        parentName: 'Parent One',
        student: { id: 'stu_1', name: 'Student One' },
        paymentMethod: 'stripe',
        amount: 3500,
      },
      lockExpiresAt
    );

    expect(booking.status).toBe('PENDING');
    expect(booking.currency).toBe('MYR');
    expect(booking.lockExpiresAt).toEqual(lockExpiresAt);

    const slotLock = createSlotLockDocument('session_1', 'parent_1', 'booking_1');
    expect(slotLock.id).toBe('session_1_parent_1');
    expect(slotLock.bookingId).toBe('booking_1');
  });

  it('marks payable booking correctly', () => {
    const future = firestore.Timestamp.fromDate(new Date(Date.now() + 60_000));
    const past = firestore.Timestamp.fromDate(new Date(Date.now() - 60_000));

    const base = {
      status: 'PENDING',
      lockExpiresAt: future,
    };

    expect(
      isBookingPayable(
        base as unknown as Parameters<typeof isBookingPayable>[0],
        new Date()
      )
    ).toBe(true);

    expect(
      isBookingPayable(
        { ...base, lockExpiresAt: past } as unknown as Parameters<typeof isBookingPayable>[0],
        new Date()
      )
    ).toBe(false);

    expect(
      isBookingPayable(
        { ...base, status: 'PAID' } as unknown as Parameters<typeof isBookingPayable>[0],
        new Date()
      )
    ).toBe(false);
  });

  it('validates booking input', () => {
    const result = validateBookingInput({
      sessionId: '',
      parentId: '',
      student: { id: 's', name: '' },
      paymentMethod: 'stripe',
      amount: -1,
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Session ID is required');
    expect(result.errors).toContain('Parent ID is required');
    expect(result.errors).toContain('Student name is required');
    expect(result.errors).toContain('Amount must be a non-negative number');
  });
});

describe('Attendance model', () => {
  it('creates attendance document with safe defaults', () => {
    const document = createAttendanceDocument({
      sessionId: 'session_1',
      sessionTitle: 'Group Class',
      sessionDate: new Date('2026-03-05T10:00:00.000Z'),
      studentId: 'stu_1',
      studentName: 'Student One',
      parentId: 'parent_1',
      status: 'attended',
      recordedBy: 'coach_1',
      notes: 'On time',
    });

    expect(document.creditsDeducted).toBe(false);
    expect(document.creditsAmount).toBe(0);
    expect(document.notes).toBe('On time');
  });

  it('validates attendance and excused reason rule', () => {
    const result = validateAttendanceInput({
      sessionId: 'session_1',
      studentId: 'stu_1',
      parentId: 'parent_1',
      recordedBy: 'coach_1',
      status: 'excused',
      reason: ' ',
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toContain('Reason is required for excused absences');
  });

  it('deducts credits only for chargeable statuses', () => {
    expect(shouldDeductCredits('attended')).toBe(true);
    expect(shouldDeductCredits('absent')).toBe(true);
    expect(shouldDeductCredits('late')).toBe(true);
    expect(shouldDeductCredits('excused')).toBe(false);
  });

  it('creates redeemable voucher with 30-day validity', () => {
    const now = new Date();
    const attendance = {
      id: 'att_1',
      sessionId: 'session_1',
      sessionTitle: 'Morning Group',
      sessionDate: firestore.Timestamp.fromDate(now),
      studentId: 'stu_1',
      studentName: 'Student One',
      parentId: 'parent_1',
    };

    const voucher = createMakeupVoucherDocument(
      attendance as unknown as Parameters<typeof createMakeupVoucherDocument>[0],
      'Medical reason',
      'coach_1'
    );

    const diffDays = Math.round((voucher.expiresAt.getTime() - now.getTime()) / 86_400_000);
    expect(diffDays).toBeGreaterThanOrEqual(VOUCHER_VALIDITY_DAYS - 1);
    expect(voucher.status).toBe('active');
    expect(voucher.reason).toBe('Medical reason');

    const redeemableVoucher = {
      status: 'active',
      expiresAt: firestore.Timestamp.fromDate(new Date(Date.now() + 10_000)),
    };
    const expiredVoucher = {
      status: 'active',
      expiresAt: firestore.Timestamp.fromDate(new Date(Date.now() - 10_000)),
    };

    expect(
      isVoucherRedeemable(
        redeemableVoucher as unknown as Parameters<typeof isVoucherRedeemable>[0],
        new Date()
      )
    ).toBe(true);
    expect(
      isVoucherRedeemable(
        expiredVoucher as unknown as Parameters<typeof isVoucherRedeemable>[0],
        new Date()
      )
    ).toBe(false);
  });
});

describe('User model', () => {
  it('creates user with default preferences', () => {
    const user = createUserDocument({
      uid: 'user_1',
      name: 'Test Parent',
      email: 'parent@example.com',
      role: 'parent',
      phone: '+6599990000',
    });

    expect(user.credits).toBe(0);
    expect(user.isActive).toBe(true);
    expect(user.preferences?.language).toBe('en');
    expect(user.preferences?.timezone).toBe('Asia/Singapore');
  });

  it('validates user input', () => {
    const result = validateUserInput({
      uid: '',
      name: '  ',
      email: 'invalid',
      role: 'coach',
      phone: '',
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toContain('UID is required');
    expect(result.errors).toContain('Name is required');
    expect(result.errors).toContain('Valid email is required');
    expect(result.errors).toContain('Phone number is required');
  });
});
