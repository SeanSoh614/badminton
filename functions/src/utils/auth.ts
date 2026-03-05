/**
 * Authentication Utilities
 *
 * Helper functions for Firebase Auth verification in Cloud Functions.
 * Ensures all write operations validate the caller's identity.
 */

import * as functions from 'firebase-functions';
import * as admin from 'firebase-admin';
import { User, UserRole } from '../models';

/**
 * Verifies the caller is authenticated
 *
 * INPUT: Firebase callable context
 * PROCESS: Checks for valid auth token
 * OUTPUT: Authenticated user's UID or throws error
 */
export function verifyAuthenticated(context: functions.https.CallableContext): string {
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'User must be authenticated to perform this action');
  }
  return context.auth.uid;
}

/**
 * Gets user document from Firestore
 *
 * INPUT: User UID
 * PROCESS: Fetches user document from users collection
 * OUTPUT: User object or null if not found
 */
export async function getUserById(uid: string): Promise<User | null> {
  const db = admin.firestore();
  const userDoc = await db.collection('users').doc(uid).get();

  if (!userDoc.exists) {
    return null;
  }

  return {
    uid: userDoc.id,
    ...userDoc.data(),
  } as User;
}

/**
 * Verifies the caller has a specific role
 *
 * INPUT: User UID, required role
 * PROCESS: Fetches user and checks role
 * OUTPUT: User object or throws error if unauthorized
 */
export async function verifyUserRole(uid: string, requiredRole: UserRole): Promise<User> {
  const user = await getUserById(uid);

  if (!user) {
    throw new functions.https.HttpsError('not-found', 'User not found');
  }

  if (user.role !== requiredRole && user.role !== 'admin') {
    throw new functions.https.HttpsError(
      'permission-denied',
      `This action requires ${requiredRole} role`
    );
  }

  return user;
}

/**
 * Verifies the caller is a coach
 *
 * INPUT: Firebase callable context
 * PROCESS: Validates auth and coach role
 * OUTPUT: User object or throws error
 */
export async function verifyCoach(context: functions.https.CallableContext): Promise<User> {
  const uid = verifyAuthenticated(context);
  return verifyUserRole(uid, 'coach');
}

/**
 * Verifies the caller is a parent
 *
 * INPUT: Firebase callable context
 * PROCESS: Validates auth and parent role
 * OUTPUT: User object or throws error
 */
export async function verifyParent(context: functions.https.CallableContext): Promise<User> {
  const uid = verifyAuthenticated(context);
  return verifyUserRole(uid, 'parent');
}

/**
 * Verifies the caller is either a coach or admin
 *
 * INPUT: Firebase callable context
 * PROCESS: Validates auth and role
 * OUTPUT: User object or throws error
 */
export async function verifyCoachOrAdmin(context: functions.https.CallableContext): Promise<User> {
  const uid = verifyAuthenticated(context);
  const user = await getUserById(uid);

  if (!user) {
    throw new functions.https.HttpsError('not-found', 'User not found');
  }

  if (user.role !== 'coach' && user.role !== 'admin') {
    throw new functions.https.HttpsError(
      'permission-denied',
      'This action requires coach or admin role'
    );
  }

  return user;
}
