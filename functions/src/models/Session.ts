/**
 * Session Model Definition
 *
 * Represents training sessions, classes, and tournaments.
 * Supports 1-on-1 private lessons and group classes.
 *
 * Collection: sessions
 * Document ID: Auto-generated
 */

import { firestore } from 'firebase-admin';

export type SessionType = '1on1' | 'group' | 'tournament' | 'workshop';

export type SessionStatus = 'draft' | 'scheduled' | 'in_progress' | 'completed' | 'cancelled';

export interface Session {
  /** Auto-generated document ID */
  id: string;

  /** Coach UID who created/runs this session */
  coachId: string;

  /** Coach name (denormalized for display) */
  coachName: string;

  /** Session title */
  title: string;

  /** Session description */
  description?: string;

  /** Type of session */
  type: SessionType;

  /** Price in cents (to avoid floating point) */
  price: number;

  /** Currency code */
  currency: string;

  /** Maximum capacity */
  capacity: number;

  /** Session start time */
  startTime: firestore.Timestamp;

  /** Session end time */
  endTime: firestore.Timestamp;

  /** Duration in minutes */
  durationMinutes: number;

  /** Array of confirmed attendee UIDs */
  attendees: string[];

  /** Current confirmed attendee count */
  attendeeCount: number;

  /** Location/venue details */
  location: SessionLocation;

  /** Session status */
  status: SessionStatus;

  /** Whether credit payment is allowed */
  allowCredits: boolean;

  /** Credits required for this session */
  creditsRequired: number;

  /** Skill level requirement */
  skillLevel?: 'beginner' | 'intermediate' | 'advanced' | 'all';

  /** Age range (optional) */
  ageRange?: { min: number; max: number };

  /** Recurring session info */
  recurrence?: RecurrenceInfo;

  /** Tags for filtering */
  tags?: string[];

  /** Timestamp when created */
  createdAt: firestore.Timestamp;

  /** Timestamp of last update */
  updatedAt: firestore.Timestamp;
}

export interface SessionLocation {
  name: string;
  address: string;
  courtNumber?: string;
  coordinates?: { lat: number; lng: number };
}

export interface RecurrenceInfo {
  pattern: 'daily' | 'weekly' | 'biweekly' | 'monthly';
  endDate?: firestore.Timestamp;
  exceptions?: string[]; // ISO dates to skip
}

/**
 * Input for creating a new session
 */
export interface CreateSessionInput {
  coachId: string;
  coachName: string;
  title: string;
  description?: string;
  type: SessionType;
  price: number;
  currency?: string;
  capacity: number;
  startTime: Date;
  endTime: Date;
  location: SessionLocation;
  allowCredits?: boolean;
  creditsRequired?: number;
  skillLevel?: Session['skillLevel'];
  ageRange?: Session['ageRange'];
  tags?: string[];
}

/**
 * Input for updating session data
 */
export interface UpdateSessionInput {
  title?: string;
  description?: string;
  price?: number;
  capacity?: number;
  startTime?: Date;
  endTime?: Date;
  location?: SessionLocation;
  status?: SessionStatus;
  allowCredits?: boolean;
  creditsRequired?: number;
  skillLevel?: Session['skillLevel'];
  tags?: string[];
}

/**
 * Creates a new Session document
 */
export function createSessionDocument(
  input: CreateSessionInput
): Omit<Session, 'id' | 'createdAt' | 'updatedAt' | 'startTime' | 'endTime'> & {
  startTime: Date;
  endTime: Date;
} {
  const durationMinutes = Math.round((input.endTime.getTime() - input.startTime.getTime()) / 60000);

  return {
    coachId: input.coachId,
    coachName: input.coachName,
    title: input.title,
    description: input.description,
    type: input.type,
    price: input.price,
    currency: input.currency || 'MYR',
    capacity: input.type === '1on1' ? 1 : input.capacity,
    startTime: input.startTime,
    endTime: input.endTime,
    durationMinutes,
    attendees: [],
    attendeeCount: 0,
    location: input.location,
    status: 'scheduled',
    allowCredits: input.allowCredits ?? true,
    creditsRequired: input.creditsRequired ?? 1,
    skillLevel: input.skillLevel || 'all',
    ageRange: input.ageRange,
    tags: input.tags || [],
  };
}

/**
 * Validates session input
 */
export function validateSessionInput(input: Partial<CreateSessionInput>): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!input.coachId) errors.push('Coach ID is required');
  if (!input.title?.trim()) errors.push('Title is required');
  if (!input.type || !['1on1', 'group', 'tournament', 'workshop'].includes(input.type)) {
    errors.push('Valid session type is required');
  }
  if (typeof input.price !== 'number' || input.price < 0) {
    errors.push('Price must be a non-negative number');
  }
  if (typeof input.capacity !== 'number' || input.capacity < 1) {
    errors.push('Capacity must be at least 1');
  }
  if (input.type === '1on1' && input.capacity !== 1) {
    errors.push('1-on-1 sessions must have capacity of 1');
  }
  if (!input.startTime || !input.endTime) {
    errors.push('Start and end times are required');
  }
  if (input.startTime && input.endTime && input.startTime >= input.endTime) {
    errors.push('End time must be after start time');
  }
  if (!input.location?.name) errors.push('Location name is required');

  return { valid: errors.length === 0, errors };
}

/**
 * Checks if session has available slots
 */
export function hasAvailableSlots(session: Session): boolean {
  return session.attendeeCount < session.capacity;
}

/**
 * Gets number of available slots
 */
export function getAvailableSlots(session: Session): number {
  return Math.max(0, session.capacity - session.attendeeCount);
}

/** Firestore collection name */
export const SESSIONS_COLLECTION = 'sessions';
