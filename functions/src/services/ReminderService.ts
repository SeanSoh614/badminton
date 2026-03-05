/**
 * Reminder Service
 *
 * Handles automated reminders for:
 * - Low credit balance alerts
 * - Upcoming session reminders
 * - Payment pending reminders
 */

import * as admin from 'firebase-admin';
import { User, Booking, Session, COLLECTIONS } from '../models';

export interface ReminderTask {
  id: string;
  type: 'low_credits' | 'upcoming_session' | 'payment_pending';
  userId: string;
  userName: string;
  phone: string;
  email: string;
  message: string;
  metadata?: Record<string, unknown>;
  status: 'pending' | 'sent' | 'failed';
  scheduledFor: admin.firestore.Timestamp;
  createdAt: admin.firestore.Timestamp;
  sentAt?: admin.firestore.Timestamp;
  error?: string;
}

export interface CreateReminderInput {
  type: ReminderTask['type'];
  userId: string;
  userName: string;
  phone: string;
  email: string;
  message: string;
  metadata?: Record<string, unknown>;
  scheduledFor?: Date;
}

/**
 * Reminder Service Class
 */
export class ReminderService {
  private db: admin.firestore.Firestore;

  constructor() {
    this.db = admin.firestore();
  }

  /**
   * Scans for users with low credits and creates reminder tasks
   *
   * INPUT: Credit threshold (default: 1)
   * PROCESS:
   *   1. Query users with credits <= threshold
   *   2. Filter active parent accounts
   *   3. Generate personalized reminder messages
   *   4. Create reminder task documents
   * OUTPUT: Number of reminders created
   */
  async generateLowCreditReminders(threshold = 1): Promise<number> {
    const usersSnapshot = await this.db
      .collection(COLLECTIONS.USERS)
      .where('credits', '<=', threshold)
      .where('isActive', '==', true)
      .where('role', '==', 'parent')
      .get();

    if (usersSnapshot.empty) {
      console.log('No users with low credits found');
      return 0;
    }

    const batch = this.db.batch();
    let count = 0;
    const now = admin.firestore.Timestamp.now();

    for (const doc of usersSnapshot.docs) {
      const user = { uid: doc.id, ...doc.data() } as User;

      // Skip users without phone
      if (!user.phone) continue;

      // Check if reminder was already sent today
      const existingReminder = await this.db
        .collection(COLLECTIONS.REMINDER_TASKS)
        .where('userId', '==', user.uid)
        .where('type', '==', 'low_credits')
        .where('scheduledFor', '>=', this.getStartOfDay())
        .limit(1)
        .get();

      if (!existingReminder.empty) continue;

      // Create reminder task
      const message = this.composeLowCreditMessage(user.name, user.credits);
      const reminderRef = this.db.collection(COLLECTIONS.REMINDER_TASKS).doc();

      batch.set(reminderRef, {
        type: 'low_credits',
        userId: user.uid,
        userName: user.name,
        phone: user.phone,
        email: user.email,
        message,
        metadata: { credits: user.credits, threshold },
        status: 'pending',
        scheduledFor: now,
        createdAt: now,
      });

      count++;
    }

    if (count > 0) {
      await batch.commit();
    }

    console.log(`Created ${count} low credit reminders`);
    return count;
  }

  /**
   * Generates upcoming session reminders (24h before)
   */
  async generateUpcomingSessionReminders(): Promise<number> {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStart = new Date(tomorrow.setHours(0, 0, 0, 0));
    const tomorrowEnd = new Date(tomorrow.setHours(23, 59, 59, 999));

    // Get sessions happening tomorrow
    const sessionsSnapshot = await this.db
      .collection(COLLECTIONS.SESSIONS)
      .where('startTime', '>=', admin.firestore.Timestamp.fromDate(tomorrowStart))
      .where('startTime', '<=', admin.firestore.Timestamp.fromDate(tomorrowEnd))
      .where('status', '==', 'scheduled')
      .get();

    if (sessionsSnapshot.empty) {
      return 0;
    }

    let count = 0;
    const batch = this.db.batch();
    const now = admin.firestore.Timestamp.now();

    for (const sessionDoc of sessionsSnapshot.docs) {
      const session = { id: sessionDoc.id, ...sessionDoc.data() } as Session;

      // Get confirmed bookings for this session
      const bookingsSnapshot = await this.db
        .collection(COLLECTIONS.BOOKINGS)
        .where('sessionId', '==', session.id)
        .where('status', '==', 'PAID')
        .get();

      for (const bookingDoc of bookingsSnapshot.docs) {
        const booking = bookingDoc.data() as Booking;

        // Get user info
        const userDoc = await this.db.collection(COLLECTIONS.USERS).doc(booking.parentId).get();
        if (!userDoc.exists) continue;

        const user = userDoc.data() as User;
        if (!user.phone) continue;

        // Check if reminder already exists
        const existingReminder = await this.db
          .collection(COLLECTIONS.REMINDER_TASKS)
          .where('userId', '==', booking.parentId)
          .where('type', '==', 'upcoming_session')
          .where('metadata.sessionId', '==', session.id)
          .limit(1)
          .get();

        if (!existingReminder.empty) continue;

        const message = this.composeUpcomingSessionMessage(
          user.name,
          session.title,
          session.startTime.toDate(),
          session.location.name
        );

        const reminderRef = this.db.collection(COLLECTIONS.REMINDER_TASKS).doc();
        batch.set(reminderRef, {
          type: 'upcoming_session',
          userId: booking.parentId,
          userName: user.name,
          phone: user.phone,
          email: user.email,
          message,
          metadata: {
            sessionId: session.id,
            sessionTitle: session.title,
            startTime: session.startTime,
          },
          status: 'pending',
          scheduledFor: now,
          createdAt: now,
        });

        count++;
      }
    }

    if (count > 0) {
      await batch.commit();
    }

    console.log(`Created ${count} upcoming session reminders`);
    return count;
  }

  /**
   * Processes pending reminder tasks
   *
   * INPUT: Batch size (default: 100)
   * PROCESS:
   *   1. Get pending reminder tasks
   *   2. Send via WhatsApp/SMS (simulated)
   *   3. Update task status
   * OUTPUT: Processing results
   */
  async processPendingReminders(
    batchSize = 100
  ): Promise<{ sent: number; failed: number }> {
    const pendingSnapshot = await this.db
      .collection(COLLECTIONS.REMINDER_TASKS)
      .where('status', '==', 'pending')
      .where('scheduledFor', '<=', admin.firestore.Timestamp.now())
      .limit(batchSize)
      .get();

    if (pendingSnapshot.empty) {
      return { sent: 0, failed: 0 };
    }

    let sent = 0;
    let failed = 0;
    const now = admin.firestore.Timestamp.now();

    for (const doc of pendingSnapshot.docs) {
      const task = { id: doc.id, ...doc.data() } as ReminderTask;

      try {
        // Simulate sending WhatsApp message
        const success = await this.sendWhatsAppMessage(task.phone, task.message);

        if (success) {
          await doc.ref.update({
            status: 'sent',
            sentAt: now,
          });
          sent++;

          // Log the sent reminder
          console.log('='.repeat(50));
          console.log('REMINDER SENT');
          console.log('='.repeat(50));
          console.log(`To: ${task.phone}`);
          console.log(`User: ${task.userName}`);
          console.log(`Type: ${task.type}`);
          console.log(`Message: ${task.message}`);
          console.log('='.repeat(50));
        } else {
          throw new Error('Send failed');
        }
      } catch (error) {
        await doc.ref.update({
          status: 'failed',
          error: error instanceof Error ? error.message : 'Unknown error',
        });
        failed++;
      }
    }

    return { sent, failed };
  }

  /**
   * Simulates sending WhatsApp message
   * In production, integrate with WhatsApp Business API
   */
  private async sendWhatsAppMessage(phone: string, message: string): Promise<boolean> {
    // TODO: Integrate with WhatsApp Business API
    // For now, simulate with console log
    console.log(`[WhatsApp] To: ${phone}`);
    console.log(`[WhatsApp] Message: ${message}`);
    return true;
  }

  /**
   * Composes low credit reminder message
   */
  private composeLowCreditMessage(userName: string, credits: number): string {
    const firstName = userName.split(' ')[0];

    if (credits <= 0) {
      return `Hi ${firstName}! Your SportFlow credit balance is now 0. ` +
        `Please top up to continue booking sessions. ` +
        `Visit our app or contact us for package deals!`;
    }

    return `Hi ${firstName}! Friendly reminder: Your SportFlow credit balance is running low ` +
      `(${credits} credit${credits !== 1 ? 's' : ''} remaining). ` +
      `Consider topping up soon to ensure uninterrupted training!`;
  }

  /**
   * Composes upcoming session reminder message
   */
  private composeUpcomingSessionMessage(
    userName: string,
    sessionTitle: string,
    startTime: Date,
    location: string
  ): string {
    const firstName = userName.split(' ')[0];
    const timeStr = startTime.toLocaleTimeString('en-SG', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const dateStr = startTime.toLocaleDateString('en-SG', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    });

    return `Hi ${firstName}! Reminder: You have "${sessionTitle}" tomorrow ` +
      `(${dateStr}) at ${timeStr}. Location: ${location}. See you there!`;
  }

  /**
   * Gets start of current day
   */
  private getStartOfDay(): admin.firestore.Timestamp {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return admin.firestore.Timestamp.fromDate(now);
  }

  /**
   * Gets reminder statistics
   */
  async getStats(): Promise<{
    pending: number;
    sentToday: number;
    failedToday: number;
  }> {
    const startOfDay = this.getStartOfDay();

    const [pendingSnapshot, sentSnapshot, failedSnapshot] = await Promise.all([
      this.db
        .collection(COLLECTIONS.REMINDER_TASKS)
        .where('status', '==', 'pending')
        .count()
        .get(),
      this.db
        .collection(COLLECTIONS.REMINDER_TASKS)
        .where('status', '==', 'sent')
        .where('sentAt', '>=', startOfDay)
        .count()
        .get(),
      this.db
        .collection(COLLECTIONS.REMINDER_TASKS)
        .where('status', '==', 'failed')
        .where('createdAt', '>=', startOfDay)
        .count()
        .get(),
    ]);

    return {
      pending: pendingSnapshot.data().count,
      sentToday: sentSnapshot.data().count,
      failedToday: failedSnapshot.data().count,
    };
  }
}

export const reminderService = new ReminderService();
