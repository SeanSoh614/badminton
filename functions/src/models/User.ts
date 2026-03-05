/**
 * User Model Definition
 *
 * Represents users in the SportFlow system.
 * Supports Coach, Parent, and Admin roles.
 *
 * Collection: users
 * Document ID: Firebase Auth UID
 */

import { firestore } from 'firebase-admin';

export type UserRole = 'coach' | 'parent' | 'admin';

export interface User {
  /** Firebase Auth UID - serves as document ID */
  uid: string;

  /** User's display name */
  name: string;

  /** User's email address */
  email: string;

  /** User role determining permissions */
  role: UserRole;

  /** Credit balance for session packages */
  credits: number;

  /** Phone number (E.164 format for WhatsApp) */
  phone: string;

  /** Profile image URL */
  avatarUrl?: string;

  /** Emergency contact (for parents) */
  emergencyContact?: string;

  /** Children's information (for parents) */
  children?: ChildInfo[];

  /** Stripe customer ID for payments */
  stripeCustomerId?: string;

  /** Whether user is active */
  isActive: boolean;

  /** User preferences */
  preferences?: UserPreferences;

  /** Timestamp when created */
  createdAt: firestore.Timestamp;

  /** Timestamp of last update */
  updatedAt: firestore.Timestamp;

  /** Last login timestamp */
  lastLoginAt?: firestore.Timestamp;
}

export interface ChildInfo {
  id: string;
  name: string;
  dateOfBirth?: string;
  skillLevel?: 'beginner' | 'intermediate' | 'advanced';
  notes?: string;
}

export interface UserPreferences {
  notifications: {
    email: boolean;
    whatsapp: boolean;
    push: boolean;
  };
  language: 'en' | 'zh' | 'ms';
  timezone: string;
}

/**
 * Input for creating a new user
 */
export interface CreateUserInput {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  phone: string;
  children?: ChildInfo[];
}

/**
 * Input for updating user data
 */
export interface UpdateUserInput {
  name?: string;
  phone?: string;
  credits?: number;
  avatarUrl?: string;
  emergencyContact?: string;
  children?: ChildInfo[];
  stripeCustomerId?: string;
  isActive?: boolean;
  preferences?: Partial<UserPreferences>;
}

/**
 * Creates a new User document with defaults
 */
export function createUserDocument(input: CreateUserInput): Omit<User, 'createdAt' | 'updatedAt'> {
  return {
    uid: input.uid,
    name: input.name,
    email: input.email,
    role: input.role,
    credits: 0,
    phone: input.phone,
    children: input.children || [],
    isActive: true,
    preferences: {
      notifications: {
        email: true,
        whatsapp: true,
        push: true,
      },
      language: 'en',
      timezone: 'Asia/Singapore',
    },
  };
}

/**
 * Validates user input
 */
export function validateUserInput(input: Partial<CreateUserInput>): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!input.uid) errors.push('UID is required');
  if (!input.name?.trim()) errors.push('Name is required');
  if (!input.email?.includes('@')) errors.push('Valid email is required');
  if (!input.role || !['coach', 'parent', 'admin'].includes(input.role)) {
    errors.push('Role must be coach, parent, or admin');
  }
  if (!input.phone) errors.push('Phone number is required');

  return { valid: errors.length === 0, errors };
}

/** Firestore collection name */
export const USERS_COLLECTION = 'users';
