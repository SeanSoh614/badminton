# SportFlow API Documentation

Base URL: `https://<region>-<project-id>.cloudfunctions.net/sportflowApi`

## Authentication

All endpoints (except `/health` and `/payments/webhook`) require a Firebase ID token in the Authorization header:

```
Authorization: Bearer <firebase-id-token>
```

## Response Format

All responses follow a unified format:

```json
{
  "success": boolean,
  "data": any | null,
  "error": string | null,
  "meta": {
    "timestamp": "ISO-8601 string",
    "pagination"?: {
      "total": number,
      "page": number,
      "limit": number,
      "hasMore": boolean
    }
  }
}
```

---

## Sessions API

### List Sessions

```
GET /sessions
```

**Query Parameters:**
| Parameter | Type | Description |
|-----------|------|-------------|
| coachId | string | Filter by coach ID |
| status | string | Filter by status (scheduled, completed, cancelled) |
| type | string | Filter by type (1on1, group, tournament, workshop) |
| from | string | ISO date - show sessions from this date |
| limit | number | Max results (default: 20) |

**Response:**
```json
{
  "success": true,
  "data": [
    {
      "id": "session123",
      "coachId": "coach456",
      "coachName": "John Doe",
      "title": "Beginner Badminton",
      "type": "group",
      "price": 5000,
      "currency": "SGD",
      "capacity": 8,
      "attendeeCount": 3,
      "startTime": "2024-01-15T10:00:00Z",
      "endTime": "2024-01-15T11:00:00Z",
      "location": { "name": "Sports Hub Court 1", "address": "..." },
      "status": "scheduled"
    }
  ]
}
```

### Get Session

```
GET /sessions/:id
```

### Create Session (Coach Only)

```
POST /sessions
```

**Request Body:**
```json
{
  "title": "Beginner Badminton",
  "description": "Introduction to badminton basics",
  "type": "group",
  "price": 5000,
  "capacity": 8,
  "startTime": "2024-01-15T10:00:00Z",
  "endTime": "2024-01-15T11:00:00Z",
  "location": {
    "name": "Sports Hub",
    "address": "1 Stadium Drive",
    "courtNumber": "Court 1"
  },
  "allowCredits": true,
  "creditsRequired": 1,
  "skillLevel": "beginner"
}
```

### Update Session (Coach Only)

```
PUT /sessions/:id
```

**Note:** Only the coach who created the session can update it.

### Cancel Session (Coach Only)

```
DELETE /sessions/:id
```

**Note:** Sessions are not deleted, only marked as cancelled.

### Get Session Attendees (Coach Only)

```
GET /sessions/:id/attendees
```

---

## Bookings API

### List User's Bookings

```
GET /bookings
```

**Query Parameters:**
| Parameter | Type | Description |
|-----------|------|-------------|
| status | string | Comma-separated statuses (PENDING,PAID,CANCELLED) |
| limit | number | Max results (default: 20) |

### Get Booking

```
GET /bookings/:id
```

### Create Booking (Parent Only)

```
POST /bookings
```

**Request Body:**
```json
{
  "sessionId": "session123",
  "studentId": "student456",
  "studentName": "Jane Doe",
  "paymentMethod": "stripe",
  "notes": "First time student"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "bookingId": "booking789",
    "lockExpiresAt": "2024-01-15T10:15:00Z",
    "checkoutUrl": "https://checkout.stripe.com/...",
    "message": "Complete payment to confirm booking"
  }
}
```

**Payment Methods:**
- `stripe` - Redirects to Stripe Checkout
- `credits` - Use credit balance
- `cash` - Pay at venue
- `bank_transfer` - Manual bank transfer

### Confirm with Credits (Parent Only)

```
POST /bookings/:id/confirm-credits
```

**Response:**
```json
{
  "success": true,
  "data": {
    "creditsUsed": 1,
    "message": "Booking confirmed with credits"
  }
}
```

### Cancel Booking

```
POST /bookings/:id/cancel
```

**Request Body:**
```json
{
  "reason": "Schedule conflict"
}
```

---

## Payments API

### Create Checkout Session

```
POST /payments/create-checkout
```

**Request Body:**
```json
{
  "bookingId": "booking789"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "checkoutUrl": "https://checkout.stripe.com/...",
    "sessionId": "cs_xxx"
  }
}
```

### Generate Payment Link (Coach Only)

```
POST /payments/generate-link
```

**Request Body:**
```json
{
  "productName": "10-Session Package",
  "amount": 45000,
  "currency": "SGD"
}
```

### Stripe Webhook

```
POST /payments/webhook
```

**Note:** This endpoint is called by Stripe. No auth header required - verified by signature.

### Get Credit Balance

```
GET /payments/credits
```

**Response:**
```json
{
  "success": true,
  "data": {
    "credits": 5,
    "userId": "user123"
  }
}
```

### Get Credit History

```
GET /payments/credits/history?limit=50
```

---

## Attendance API

### Get Session Attendance (Coach Only)

```
GET /attendance/session/:sessionId
```

### Record Attendance (Coach Only)

```
POST /attendance
```

**Request Body:**
```json
{
  "sessionId": "session123",
  "records": [
    {
      "studentId": "student1",
      "studentName": "Jane Doe",
      "parentId": "parent1",
      "status": "attended",
      "notes": "Good performance"
    },
    {
      "studentId": "student2",
      "studentName": "John Smith",
      "parentId": "parent2",
      "status": "excused",
      "reason": "Medical appointment"
    }
  ]
}
```

**Attendance Status Values:**
- `attended` - Present (credits deducted)
- `absent` - No-show (credits deducted)
- `late` - Late arrival (credits deducted)
- `excused` - Valid excuse (makeup voucher issued)

**Response:**
```json
{
  "success": true,
  "data": {
    "processed": 2,
    "failed": 0,
    "results": [
      {
        "studentId": "student1",
        "success": true,
        "attendanceId": "att123",
        "creditsDeducted": 1
      },
      {
        "studentId": "student2",
        "success": true,
        "attendanceId": "att124",
        "voucherId": "voucher456"
      }
    ]
  }
}
```

### Get Makeup Vouchers

```
GET /attendance/vouchers?status=active
```

### Redeem Voucher

```
POST /attendance/vouchers/:id/redeem
```

**Request Body:**
```json
{
  "sessionId": "session789"
}
```

### Get Attendance History

```
GET /attendance/history?limit=50
```

---

## Health Check

```
GET /health
```

**Response:**
```json
{
  "status": "ok",
  "timestamp": "2024-01-15T10:00:00Z"
}
```

---

## Error Codes

| HTTP Status | Description |
|-------------|-------------|
| 400 | Bad Request - Invalid input |
| 401 | Unauthorized - Missing or invalid token |
| 403 | Forbidden - Insufficient permissions |
| 404 | Not Found - Resource doesn't exist |
| 409 | Conflict - Resource already exists or no slots |
| 422 | Unprocessable Entity - Business rule violation |
| 429 | Too Many Requests - Rate limited |
| 500 | Internal Server Error |

---

## Scheduled Jobs

These run automatically:

| Job | Schedule | Description |
|-----|----------|-------------|
| `dailyReminderJob` | 9:00 PM SGT | Generate and send low credit/upcoming session reminders |
| `morningReminderJob` | 9:00 AM SGT | Process any pending reminders |
| `cleanupExpiredLocks` | Every 5 min | Clean up expired slot locks |

---

## Firestore Triggers

| Trigger | Event | Action |
|---------|-------|--------|
| `onSlotLockDeleted` | Slot lock deleted | Expire associated pending booking |

---

## Data Models

### User
```typescript
{
  uid: string;
  name: string;
  email: string;
  role: 'coach' | 'parent' | 'admin';
  credits: number;
  phone: string;
  children?: ChildInfo[];
  stripeCustomerId?: string;
  isActive: boolean;
}
```

### Session
```typescript
{
  id: string;
  coachId: string;
  coachName: string;
  title: string;
  type: '1on1' | 'group' | 'tournament' | 'workshop';
  price: number; // cents
  capacity: number;
  attendees: string[];
  attendeeCount: number;
  startTime: Timestamp;
  endTime: Timestamp;
  location: { name, address, courtNumber? };
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
  allowCredits: boolean;
  creditsRequired: number;
}
```

### Booking
```typescript
{
  id: string;
  sessionId: string;
  parentId: string;
  student: { id, name };
  status: 'PENDING' | 'PAID' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';
  paymentMethod: 'stripe' | 'credits' | 'cash' | 'bank_transfer';
  amount: number;
  lockExpiresAt?: Timestamp;
}
```

### Attendance
```typescript
{
  id: string;
  sessionId: string;
  studentId: string;
  parentId: string;
  status: 'attended' | 'absent' | 'excused' | 'late';
  creditsDeducted: boolean;
  creditsAmount: number;
  makeupVoucherId?: string;
}
```

### MakeupVoucher
```typescript
{
  id: string;
  parentId: string;
  studentId: string;
  originalSessionId: string;
  status: 'active' | 'redeemed' | 'expired';
  expiresAt: Timestamp; // 30 days from creation
  reason: string;
}
```
