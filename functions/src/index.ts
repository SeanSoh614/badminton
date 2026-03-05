/**
 * SportFlow Firebase Cloud Functions
 *
 * Main entry point for all Cloud Functions.
 *
 * Architecture: Clean Architecture
 * - /models: Data models and validation
 * - /services: Business logic
 * - /api: Express HTTP routes
 * - /triggers: Firestore triggers and scheduled jobs
 */

import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions';

// Initialize Firebase Admin SDK
admin.initializeApp();

// Export Express API
import api from './api';
export const sportflowApi = functions.https.onRequest(api);

// Export Firestore Triggers
export {
  onSlotLockDeleted,
  cleanupExpiredLocks,
} from './triggers/onBookingExpired';

// Export Scheduled Jobs
export {
  dailyReminderJob,
  morningReminderJob,
  processRemindersNow,
} from './triggers/autoReminder';
