# Signup MySQL Fix - Progress Tracker

## ✅ Completed
- [x] Created `backend/.env` with DB_HOST=localhost, DB_USER=root, DB_PASSWORD=Vivek@2003, DB_NAME=Webdb
- [x] Installed mysql2 dependency

## 🔄 In Progress
- [ ] Fix authRoutes.js (remove duplicate/broken register code)
- [ ] Update server-safe.js (mandatory DB, no fallback)
- [ ] Update package.json (mysql2 added)

## ⏳ Testing
- [ ] `cd backend && npm start` → DB connection success
- [ ] POST /api/auth/register → MySQL insert
- [ ] phpMyAdmin → users table has new row
- [ ] Frontend signup.html → success + redirect

## Commands to Run
```
cd backend
npm start
# Visit http://localhost:5000/signup.html
# Or curl -X POST http://localhost:5000/api/auth/register -H "Content-Type: application/json" -d '{"name":"Test","email":"test@test.com","password":"test123456"}'
```

