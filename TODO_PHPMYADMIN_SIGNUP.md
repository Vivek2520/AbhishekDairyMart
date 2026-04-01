# TODO: Add phpMyAdmin Function to Signup Page - ✅ **COMPLETED**

## Final Changes:

- **frontend/public/signup.html**: Added DEV button below "Sign In" link
  - Link: `http://localhost/phpmyadmin` (new tab)
  - Style: Secondary border button w/ database icon, emerald theme
  - Helper: "Check saved users after signup"
  - Comment: `<!-- DEV ONLY: Remove in production -->`

## Test:

1. Start XAMPP (Apache/MySQL)
2. Open `frontend/public/signup.html` in browser
3. Scroll to bottom → Click **"Open phpMyAdmin (View Database)"**
4. Verifies: New tab → phpMyAdmin → Check `mywebsite_db.users` table

## Next (Production):

- Remove DEV button section

**SUCCESS:** phpMyAdmin access integrated for easy DB debugging during signup testing.
