# MySQL Migration TODO - Phased Implementation

## PHASE 1: SETUP ✅ [PENDING]

- [x] Install mysql2
- [x] Create backend/.env with DB creds (mywebsite_db)
- [ ] Test config/db.js connection
- [x] Update schema.sql (DB name: mywebsite_db)

## PHASE 2: DATABASE PREP ✅ [PENDING]

- [x] Create DB mywebsite_db
- [ ] Run updated schema.sql
- [ ] Verify tables: users, products, email_verifications, carts, orders

## PHASE 3: SERVICE MIGRATION ✅ [PENDING]

- [x] Create services/dbService.js (generic MySQL CRUD)
- [x] Migrate userService.js → MySQL\n- [x] Migrate productService.js → MySQL
- [ ] Integrate cartService.js ← cartServiceDB.js
- [ ] Integrate orderService.js ← orderServiceDB.js

## PHASE 4: AUTH FIX ✅ [PENDING]

- [x] Rewrite controllers/authController.js (OTP flow)\n- [x] Fix routes/authRoutes.js (use services)
- [ ] Test register → OTP → verify → login

## PHASE 5: API TEST ✅ [PENDING]

- [ ] Test /api/auth/register
- [ ] Test /api/otp/verify-otp
- [ ] Test /api/auth/login (is_verified=true)
- [ ] Test /api/products

## PHASE 6: FRONTEND ✅ [PENDING]

- [ ] Signup → verify → login
- [ ] Products load from DB

## PHASE 7: CLEANUP [LOCKED]

- [ ] Delete jsonDataService.js
- [ ] Delete data/\*.json
- [ ] Remove JSON imports
- [ ] Final tests

**Current Step: PHASE 3**
**Status: READY**
