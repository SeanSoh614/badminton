/**
 * SportFlow API
 *
 * Main Express application with all routes.
 */

import express from 'express';
import cors from 'cors';
import { authMiddleware } from '../middleware/auth';

// Import routes
import sessionsRouter from './sessions';
import bookingsRouter from './bookings';
import paymentsRouter from './payments';
import attendanceRouter from './attendance';

const app = express();

// Middleware
app.use(cors({ origin: true }));

// Parse JSON body (except for Stripe webhooks which need raw body)
app.use((req, res, next) => {
  if (req.path === '/payments/webhook') {
    // Stripe webhook needs raw body
    express.raw({ type: 'application/json' })(req, res, next);
  } else {
    express.json()(req, res, next);
  }
});

// Health check (no auth required)
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Stripe webhook (no auth - verified by signature)
app.use('/payments/webhook', paymentsRouter);

// Apply auth middleware to all other routes
app.use(authMiddleware);

// Mount routes
app.use('/sessions', sessionsRouter);
app.use('/bookings', bookingsRouter);
app.use('/payments', paymentsRouter);
app.use('/attendance', attendanceRouter);

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    data: null,
    error: `Endpoint not found: ${req.method} ${req.path}`,
    meta: { timestamp: new Date().toISOString() },
  });
});

// Error handler
app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  void next;
  console.error('API Error:', err);
  res.status(500).json({
    success: false,
    data: null,
    error: err.message || 'Internal server error',
    meta: { timestamp: new Date().toISOString() },
  });
});

export default app;
