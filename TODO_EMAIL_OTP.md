# EMAIL OTP Verification Implementation Plan

Status: In Progress

## Step 1: Update backend/src/routes/authRoutes.js ✅ Complete

- ✅ Added OTP fields to schema.sql
- ✅ Modified POST /api/auth/register: Creates user with OTP hash/expiry, sends email, NO JWT
- ✅ Added is_email_verified check in /login

## Step 2: Frontend UI

- [ ] frontend/public/signup.html: Add OTP input section (hidden)
- [ ] public/js/authPages.js: handleSignup → show OTP form → call /api/users/verify-email-otp

## Step 3: Testing

- [ ] Signup flow end-to-end
- [ ] Login protection
- [ ] Existing userRoutes/register works
- [ ] Cart/order/admin unchanged

## Step 4: Documentation

- [ ] docs/EMAIL_VERIFICATION_FEATURE.md

## Commands

```bash
cd backend
npm start
```

Open http://localhost:3000/signup
