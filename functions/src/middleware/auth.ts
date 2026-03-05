/**
 * Authentication Middleware
 *
 * Validates Firebase Auth tokens and attaches user info to requests.
 */

import { Request, Response, NextFunction } from 'express';
import * as admin from 'firebase-admin';
import { User, COLLECTIONS } from '../models';
import { errorResponse, HttpStatus } from '../types/api';

/**
 * Extended Express Request with authenticated user
 */
export interface AuthenticatedRequest extends Request {
  user?: {
    uid: string;
    email: string;
    role: User['role'];
    userData: User;
  };
}

/**
 * Verifies Firebase ID token and attaches user to request
 */
export async function authMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith('Bearer ')) {
    res.status(HttpStatus.UNAUTHORIZED).json(
      errorResponse('Missing or invalid authorization header')
    );
    return;
  }

  const idToken = authHeader.split('Bearer ')[1];

  try {
    // Verify the ID token
    const decodedToken = await admin.auth().verifyIdToken(idToken);

    // Get user document
    const userDoc = await admin.firestore()
      .collection(COLLECTIONS.USERS)
      .doc(decodedToken.uid)
      .get();

    if (!userDoc.exists) {
      res.status(HttpStatus.NOT_FOUND).json(
        errorResponse('User not found in database')
      );
      return;
    }

    const userData = { uid: userDoc.id, ...userDoc.data() } as User;

    if (!userData.isActive) {
      res.status(HttpStatus.FORBIDDEN).json(
        errorResponse('User account is deactivated')
      );
      return;
    }

    // Attach user info to request
    req.user = {
      uid: decodedToken.uid,
      email: decodedToken.email || '',
      role: userData.role,
      userData,
    };

    next();
  } catch (error) {
    console.error('Auth error:', error);
    res.status(HttpStatus.UNAUTHORIZED).json(
      errorResponse('Invalid or expired token')
    );
  }
}

/**
 * Requires specific role(s) to access the route
 */
export function requireRole(...roles: User['role'][]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(HttpStatus.UNAUTHORIZED).json(
        errorResponse('Authentication required')
      );
      return;
    }

    if (!roles.includes(req.user.role) && req.user.role !== 'admin') {
      res.status(HttpStatus.FORBIDDEN).json(
        errorResponse(`This action requires one of these roles: ${roles.join(', ')}`)
      );
      return;
    }

    next();
  };
}

/**
 * Requires coach or admin role
 */
export const requireCoach = requireRole('coach');

/**
 * Requires parent role
 */
export const requireParent = requireRole('parent');

/**
 * Requires admin role
 */
export const requireAdmin = requireRole('admin');
