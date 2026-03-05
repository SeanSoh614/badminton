/**
 * Auto Reminder Trigger
 *
 * Scheduled function that runs daily at 9 PM to:
 * 1. Generate low credit reminders
 * 2. Generate upcoming session reminders
 * 3. Process pending reminder tasks
 */

import * as functions from 'firebase-functions';
import * as admin from 'firebase-admin';
import { reminderService } from '../services';

/**
 * Daily reminder generation job
 * Runs at 9:00 PM Singapore time
 *
 * PROCESS:
 *   1. Scan users with credits <= 1
 *   2. Filter active parent accounts
 *   3. Create reminder tasks for each
 *   4. Generate upcoming session reminders (24h before)
 *   5. Process all pending reminders
 */
export const dailyReminderJob = functions.pubsub
  .schedule('0 21 * * *') // 9:00 PM daily
  .timeZone('Asia/Singapore')
  .onRun(async () => {
    console.log('='.repeat(60));
    console.log('DAILY REMINDER JOB STARTED');
    console.log(`Execution time: ${new Date().toISOString()}`);
    console.log('='.repeat(60));

    try {
      // Step 1: Generate low credit reminders
      console.log('\n--- Generating Low Credit Reminders ---');
      const lowCreditCount = await reminderService.generateLowCreditReminders(1);
      console.log(`Low credit reminders created: ${lowCreditCount}`);

      // Step 2: Generate upcoming session reminders
      console.log('\n--- Generating Upcoming Session Reminders ---');
      const upcomingCount = await reminderService.generateUpcomingSessionReminders();
      console.log(`Upcoming session reminders created: ${upcomingCount}`);

      // Step 3: Process all pending reminders
      console.log('\n--- Processing Pending Reminders ---');
      const processResult = await reminderService.processPendingReminders(200);
      console.log(`Reminders sent: ${processResult.sent}, failed: ${processResult.failed}`);

      // Step 4: Get final stats
      const stats = await reminderService.getStats();

      console.log('\n' + '='.repeat(60));
      console.log('DAILY REMINDER JOB SUMMARY');
      console.log('='.repeat(60));
      console.log(`Low credit reminders created: ${lowCreditCount}`);
      console.log(`Upcoming session reminders created: ${upcomingCount}`);
      console.log(`Reminders sent this run: ${processResult.sent}`);
      console.log(`Reminders failed this run: ${processResult.failed}`);
      console.log(`Total pending reminders: ${stats.pending}`);
      console.log(`Total sent today: ${stats.sentToday}`);
      console.log(`Total failed today: ${stats.failedToday}`);
      console.log('='.repeat(60));

      return {
        lowCreditReminders: lowCreditCount,
        upcomingSessionReminders: upcomingCount,
        sent: processResult.sent,
        failed: processResult.failed,
        stats,
      };
    } catch (error) {
      console.error('Daily reminder job failed:', error);
      throw error;
    }
  });

/**
 * Morning reminder processing job
 * Runs at 9:00 AM to catch any pending reminders
 */
export const morningReminderJob = functions.pubsub
  .schedule('0 9 * * *') // 9:00 AM daily
  .timeZone('Asia/Singapore')
  .onRun(async () => {
    console.log('Morning reminder processing started');

    try {
      const result = await reminderService.processPendingReminders(100);
      console.log(`Morning processing: ${result.sent} sent, ${result.failed} failed`);

      return result;
    } catch (error) {
      console.error('Morning reminder processing failed:', error);
      throw error;
    }
  });

/**
 * On-demand reminder processing (can be called manually)
 */
export const processRemindersNow = functions.https.onCall(async (data, context) => {
  // Only admin can trigger this
  if (!context.auth) {
    throw new functions.https.HttpsError('unauthenticated', 'Authentication required');
  }

  // Get user role from custom claims or Firestore
  const userDoc = await admin.firestore()
    .collection('users')
    .doc(context.auth.uid)
    .get();

  if (!userDoc.exists || userDoc.data()?.role !== 'admin') {
    throw new functions.https.HttpsError('permission-denied', 'Admin access required');
  }

  const batchSize = data?.batchSize || 100;

  console.log(`Manual reminder processing triggered by ${context.auth.uid}`);

  const result = await reminderService.processPendingReminders(batchSize);
  const stats = await reminderService.getStats();

  return {
    processed: result,
    stats,
  };
});
