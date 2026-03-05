/**
 * Payments API Routes
 *
 * Endpoints for payment operations and Stripe webhooks.
 */

import { Router, Request, Response } from 'express';
import * as functions from 'firebase-functions';
import { paymentService, PaymentService } from '../services';
import { AuthenticatedRequest, requireParent } from '../middleware/auth';
import { successResponse, errorResponse, HttpStatus } from '../types/api';

const router = Router();

// Stripe webhook secret from config
const STRIPE_WEBHOOK_SECRET = functions.config().stripe?.webhook_secret || process.env.STRIPE_WEBHOOK_SECRET;

/**
 * POST /payments/create-checkout
 * Create Stripe checkout session for a booking
 *
 * Body:
 *   - bookingId: Booking to pay for
 */
router.post('/create-checkout', requireParent, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { bookingId } = req.body;

    if (!bookingId) {
      res.status(HttpStatus.BAD_REQUEST).json(errorResponse('Booking ID is required'));
      return;
    }

    // Get booking details
    const { bookingService } = await import('../services');
    const booking = await bookingService.getBooking(bookingId);

    if (!booking) {
      res.status(HttpStatus.NOT_FOUND).json(errorResponse('Booking not found'));
      return;
    }

    // Verify ownership
    if (booking.parentId !== req.user!.uid) {
      res.status(HttpStatus.FORBIDDEN).json(errorResponse('Access denied'));
      return;
    }

    // Check if booking is payable
    if (booking.status !== 'PENDING') {
      res.status(HttpStatus.BAD_REQUEST).json(
        errorResponse(`Cannot pay for booking with status: ${booking.status}`)
      );
      return;
    }

    const result = await paymentService.createCheckoutSession({
      bookingId,
      sessionTitle: booking.sessionTitle,
      amount: booking.amount,
      currency: booking.currency,
      customerEmail: req.user!.email,
      customerId: req.user!.userData.stripeCustomerId,
    });

    res.json(
      successResponse({
        checkoutUrl: result.checkoutUrl,
        sessionId: result.sessionId,
      })
    );
  } catch (error) {
    console.error('Error creating checkout:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to create checkout')
    );
  }
});

/**
 * POST /payments/generate-link
 * Generate a reusable payment link (coach only)
 *
 * Body:
 *   - productName: Name of the product/session
 *   - amount: Amount in cents
 *   - currency: Currency code (default: MYR)
 */
router.post('/generate-link', async (req: AuthenticatedRequest, res: Response) => {
  try {
    // Only coaches and admins can generate payment links
    if (req.user!.role !== 'coach' && req.user!.role !== 'admin') {
      res.status(HttpStatus.FORBIDDEN).json(errorResponse('Only coaches can generate payment links'));
      return;
    }

    const { productName, amount, currency = 'MYR' } = req.body;

    if (!productName || !amount) {
      res.status(HttpStatus.BAD_REQUEST).json(
        errorResponse('Product name and amount are required')
      );
      return;
    }

    const result = await paymentService.generatePaymentLink(
      productName,
      amount,
      currency,
      { coachId: req.user!.uid }
    );

    res.json(
      successResponse({
        paymentLink: result.paymentLink,
        expiresAt: result.expiresAt.toISOString(),
      })
    );
  } catch (error) {
    console.error('Error generating payment link:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to generate payment link')
    );
  }
});

/**
 * POST /payments/webhook
 * Stripe webhook handler (no auth required - verified by signature)
 */
router.post('/webhook', async (req: Request, res: Response) => {
  try {
    const signature = req.headers['stripe-signature'] as string;

    if (!signature) {
      res.status(HttpStatus.BAD_REQUEST).json(errorResponse('Missing stripe-signature header'));
      return;
    }

    if (!STRIPE_WEBHOOK_SECRET) {
      console.error('Stripe webhook secret not configured');
      res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
        errorResponse('Webhook not configured')
      );
      return;
    }

    // Get raw body for signature verification
    const rawBody = req.body;

    // Construct and verify the event
    const event = PaymentService.constructWebhookEvent(
      rawBody,
      signature,
      STRIPE_WEBHOOK_SECRET
    );

    console.log(`Processing Stripe webhook: ${event.type}`);

    // Process the webhook event
    const result = await paymentService.processWebhookEvent(event);

    if (result.processed) {
      console.log(`Webhook processed successfully: ${event.type}`, result);
    }

    res.json({ received: true });
  } catch (error) {
    console.error('Webhook error:', error);
    res.status(HttpStatus.BAD_REQUEST).json(
      errorResponse(error instanceof Error ? error.message : 'Webhook processing failed')
    );
  }
});

/**
 * GET /payments/credits
 * Get current user's credit balance
 */
router.get('/credits', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { creditService } = await import('../services');
    const balance = await creditService.getBalance(req.user!.uid);

    res.json(
      successResponse({
        credits: balance,
        userId: req.user!.uid,
      })
    );
  } catch (error) {
    console.error('Error getting credits:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to get credits')
    );
  }
});

/**
 * GET /payments/credits/history
 * Get credit transaction history
 *
 * Query params:
 *   - limit: Number of transactions (default: 50)
 */
router.get('/credits/history', async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { limit = '50' } = req.query;
    const { creditService } = await import('../services');

    const history = await creditService.getCreditHistory(
      req.user!.uid,
      parseInt(limit as string, 10)
    );

    res.json(successResponse(history));
  } catch (error) {
    console.error('Error getting credit history:', error);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json(
      errorResponse(error instanceof Error ? error.message : 'Failed to get credit history')
    );
  }
});

export default router;
