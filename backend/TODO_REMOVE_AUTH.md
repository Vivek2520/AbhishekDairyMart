# TODO: Remove Node.js Auth/OTP APIs

✅ **Status**: In Progress - BLACKBOXAI

## Steps:

- [ ] 1. Delete backend/src/routes/authRoutes.js
- [ ] 2. Delete backend/src/routes/otpRoutes.js
- [ ] 3. Delete backend/src/controllers/authController.js
- [ ] 4. Edit backend/src/server.js - remove auth/otp requires and app.use
- [ ] 5. Edit backend/src/server-safe.js - remove auth/otp requires and app.use
- [ ] 6. Cleanup backend/postman/Backend_API_Test.postman_collection.json (remove auth/otp requests)
- [ ] 7. Check backend/test/apiTest.js for auth tests and remove
- [ ] 8. Test: cd backend && npm start (server should start without errors)
- [ ] 9. Test remaining APIs: /api/products, /api/orders, /api/admin
- [ ] 10. Update this TODO as COMPLETE

**Note**: PHP + phpMyAdmin now handles auth. Backend keeps products/orders/admin.

**Progress**: Starting deletes/edits...
