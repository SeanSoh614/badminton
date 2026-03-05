/**
 * Payment Service
 *
 * Handles all payment operations including:
 * - Stripe checkout session creation
 * - Payment link generation
 * - Webhook processing
 * - Refund handling
 */

import * as functions from 'firebase-functions';
import * as admin from 'firebase-admin';
import Stripe from 'stripe';
import {
  Booking,
  COLLECTIONS,
  isValidTransition,
} from '../models';

// Initialize Stripe with secret key from config
const stripeSecretKey = functions.config().stripe?.secret_key || process.env.STRIPE_SECRET_KEY;
const stripe = stripeSecretKey ? new Stripe(stripeSecretKey, { apiVersion: '2023-10-16' }) : null;

// Base URL for success/cancel redirects
const BASE_URL = functions.config().app?.base_url || 'https://sportflow.app';

export interface CreateCheckoutSessionInput {
  bookingId: string;
  sessionTitle: string;
  amount: number;
  currency: string;
  customerEmail: string;
  customerId?: string;
  metadata?: Record<string, string>;
}

export interface CreateCheckoutSessionResult {
  checkoutUrl: string;
  sessionId: string;
}

export interface PaymentLinkResult {
  paymentLink: string;
  expiresAt: Date;
}

/**
 * Payment Service Class
 */
export class PaymentService {
  private db: admin.firestore.Firestore;

  constructor() {
    this.db = admin.firestore();
  }

  /**
   * Creates a Stripe Checkout Session for a booking
   *
   * INPUT: Booking details, amount, customer info
   * PROCESS: Creates Stripe checkout session with line items
   * OUTPUT: Checkout URL for redirect
   */
  async createCheckoutSession(input: CreateCheckoutSessionInput): Promise<CreateCheckoutSessionResult> {
    if (!stripe) {
      throw new Error('Stripe is not configured. Set stripe.secret_key in Firebase config.');
    }

    // Create or retrieve Stripe customer
    let customerId = input.customerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: input.customerEmail,
        metadata: {
          bookingId: input.bookingId,
        },
      });
      customerId = customer.id;
    }

    // Create checkout session
    const checkoutSession = await stripe.checkout.sessions.create({
      customer: customerId,
      payment_method_types: ['card', 'paynow'], // Singapore payment methods
      line_items: [
        {
          price_data: {
            currency: input.currency.toLowerCase(),
            product_data: {
              name: input.sessionTitle,
              description: `Booking ID: ${input.bookingId}`,
            },
            unit_amount: input.amount, // Amount in cents
          },
          quantity: 1,
        },
      ],
      mode: 'payment',
      success_url: `${BASE_URL}/booking/success?session_id={CHECKOUT_SESSION_ID}&booking_id=${input.bookingId}`,
      cancel_url: `${BASE_URL}/booking/cancel?booking_id=${input.bookingId}`,
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60, // 30 minutes
      metadata: {
        bookingId: input.bookingId,
        ...input.metadata,
      },
    });

    // Update booking with Stripe session ID
    await this.db.collection(COLLECTIONS.BOOKINGS).doc(input.bookingId).update({
      stripeCheckoutSessionId: checkoutSession.id,
      updatedAt: admin.firestore.Timestamp.now(),
    });

    return {
      checkoutUrl: checkoutSession.url!,
      sessionId: checkoutSession.id,
    };
  }

  /**
   * Generates a reusable payment link
   *
   * INPUT: Session/product details
   * PROCESS: Creates Stripe Payment Link
   * OUTPUT: Payment link URL
   */
  async generatePaymentLink(
    productName: string,
    amount: number,
    currency: string,
    metadata?: Record<string, string>
  ): Promise<PaymentLinkResult> {
    if (!stripe) {
      throw new Error('Stripe is not configured');
    }

    // Create a price for the session
    const price = await stripe.prices.create({
      currency: currency.toLowerCase(),
      unit_amount: amount,
      product_data: {
        name: productName,
      },
    });

    // Create payment link
    const paymentLink = await stripe.paymentLinks.create({
      line_items: [
        {
          price: price.id,
          quantity: 1,
        },
      ],
      metadata: metadata || {},
      after_completion: {
        type: 'redirect',
        redirect: {
          url: `${BASE_URL}/payment/complete`,
        },
      },
    });

    return {
      paymentLink: paymentLink.url,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
    };
  }

  /**
   * Processes Stripe webhook events
   *
   * INPUT: Stripe event
   * PROCESS: Updates booking status, triggers fulfillment
   * OUTPUT: Processing result
   */
  async processWebhookEvent(event: Stripe.Event): Promise<{ processed: boolean; bookingId?: string }> {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        return this.handleCheckoutComplete(session);
      }

      case 'checkout.session.expired': {
        const session = event.data.object as Stripe.Checkout.Session;
        return this.handleCheckoutExpired(session);
      }

      case 'payment_intent.payment_failed': {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        return this.handlePaymentFailed(paymentIntent);
      }

      default:
        console.log(`Unhandled event type: ${event.type}`);
        return { processed: false };
    }
  }

  /**
   * Handles successful checkout completion
   */
  private async handleCheckoutComplete(
    session: Stripe.Checkout.Session
  ): Promise<{ processed: boolean; bookingId?: string }> {
    const bookingId = session.metadata?.bookingId;
    if (!bookingId) {
      console.error('No bookingId in session metadata');
      return { processed: false };
    }

    await this.db.runTransaction(async (transaction) => {
      const bookingRef = this.db.collection(COLLECTIONS.BOOKINGS).doc(bookingId);
      const bookingDoc = await transaction.get(bookingRef);

      if (!bookingDoc.exists) {
        throw new Error(`Booking ${bookingId} not found`);
      }

      const booking = { id: bookingDoc.id, ...bookingDoc.data() } as Booking;

      // Idempotency check
      if (booking.status === 'PAID') {
        return;
      }

      // Validate transition
      if (!isValidTransition(booking.status, 'PAID')) {
        throw new Error(`Invalid transition from ${booking.status} to PAID`);
      }

      // Get session to update attendees
      const sessionRef = this.db.collection(COLLECTIONS.SESSIONS).doc(booking.sessionId);
      const sessionDoc = await transaction.get(sessionRef);

      if (!sessionDoc.exists) {
        throw new Error(`Session ${booking.sessionId} not found`);
      }

      const now = admin.firestore.Timestamp.now();

      // Update booking to PAID
      transaction.update(bookingRef, {
        status: 'PAID',
        stripePaymentIntentId: session.payment_intent,
        amountPaid: session.amount_total,
        paidAt: now,
        updatedAt: now,
      });

      // Add attendee to session
      transaction.update(sessionRef, {
        attendees: admin.firestore.FieldValue.arrayUnion(booking.parentId),
        attendeeCount: admin.firestore.FieldValue.increment(1),
        updatedAt: now,
      });

      // Remove slot lock
      const lockId = `${booking.sessionId}_${booking.parentId}`;
      const lockRef = this.db.collection(COLLECTIONS.SLOT_LOCKS).doc(lockId);
      transaction.delete(lockRef);

    });

    // Log payment
    await this.logPayment({
      bookingId,
      event: 'checkout.session.completed',
      stripeSessionId: session.id,
      amount: session.amount_total || 0,
      status: 'success',
    });

    return { processed: true, bookingId };
  }

  /**
   * Handles expired checkout session
   */
  private async handleCheckoutExpired(
    session: Stripe.Checkout.Session
  ): Promise<{ processed: boolean; bookingId?: string }> {
    const bookingId = session.metadata?.bookingId;
    if (!bookingId) {
      return { processed: false };
    }

    await this.db.collection(COLLECTIONS.BOOKINGS).doc(bookingId).update({
      status: 'EXPIRED',
      updatedAt: admin.firestore.Timestamp.now(),
    });

    return { processed: true, bookingId };
  }

  /**
   * Handles failed payment
   */
  private async handlePaymentFailed(
    paymentIntent: Stripe.PaymentIntent
  ): Promise<{ processed: boolean; bookingId?: string }> {
    const bookingId = paymentIntent.metadata?.bookingId;
    if (!bookingId) {
      return { processed: false };
    }

    await this.logPayment({
      bookingId,
      event: 'payment_intent.payment_failed',
      stripePaymentIntentId: paymentIntent.id,
      amount: paymentIntent.amount,
      status: 'failed',
      error: paymentIntent.last_payment_error?.message,
    });

    return { processed: true, bookingId };
  }

  /**
   * Processes refund for a booking
   */
  async processRefund(bookingId: string, amount?: number): Promise<{ refundId: string; amount: number }> {
    if (!stripe) {
      throw new Error('Stripe is not configured');
    }

    const bookingDoc = await this.db.collection(COLLECTIONS.BOOKINGS).doc(bookingId).get();
    if (!bookingDoc.exists) {
      throw new Error('Booking not found');
    }

    const booking = bookingDoc.data() as Booking;
    if (!booking.stripePaymentIntentId) {
      throw new Error('No payment to refund');
    }

    const refundAmount = amount || booking.amountPaid;

    const refund = await stripe.refunds.create({
      payment_intent: booking.stripePaymentIntentId,
      amount: refundAmount,
      metadata: { bookingId },
    });

    // Update booking with refund info
    await this.db.collection(COLLECTIONS.BOOKINGS).doc(bookingId).update({
      'cancellation.refundAmount': refund.amount,
      'cancellation.refundStatus': 'processed',
      updatedAt: admin.firestore.Timestamp.now(),
    });

    return { refundId: refund.id, amount: refund.amount };
  }

  /**
   * Logs payment event for audit trail
   */
  private async logPayment(data: {
    bookingId: string;
    event: string;
    stripeSessionId?: string;
    stripePaymentIntentId?: string;
    amount: number;
    status: 'success' | 'failed' | 'pending';
    error?: string;
  }): Promise<void> {
    await this.db.collection(COLLECTIONS.PAYMENT_LOGS).add({
      ...data,
      createdAt: admin.firestore.Timestamp.now(),
    });
  }

  /**
   * Constructs Stripe webhook event from request
   */
  static constructWebhookEvent(
    payload: string | Buffer,
    signature: string,
    webhookSecret: string
  ): Stripe.Event {
    if (!stripe) {
      throw new Error('Stripe is not configured');
    }
    return stripe.webhooks.constructEvent(payload, signature, webhookSecret);
  }
}

export const paymentService = new PaymentService();
