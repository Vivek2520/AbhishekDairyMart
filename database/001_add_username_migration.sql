-- Migration: Add username column to users table
-- Run: mysql -u root -p mywebsite_db < database/001_add_username_migration.sql

USE mywebsite_db;

-- 1. Add username column safely
SET @column_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS 
  WHERE TABLE_SCHEMA = 'mywebsite_db' 
    AND TABLE_NAME = 'users' 
    AND COLUMN_NAME = 'username'
);

SET @sql = IF(@column_exists = 0,
  'ALTER TABLE `users` ADD COLUMN `username` VARCHAR(100) NULL AFTER `name`',
  'SELECT \"username column already exists\" as status'
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 2. Add index if missing
SET @index_exists = (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.STATISTICS 
  WHERE TABLE_SCHEMA = 'mywebsite_db' 
    AND TABLE_NAME = 'users' 
    AND INDEX_NAME = 'idx_username'
);

SET @sql = IF(@index_exists = 0,
  'CREATE INDEX `idx_username` ON `users`(`username`(50))',
  'SELECT \"idx_username index already exists\" as status'
);

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- 3. Backfill username for existing users
UPDATE `users` 
SET `username` = LOWER(SUBSTRING_INDEX(`email`, '@', 1))
WHERE (`username` IS NULL OR `username` = '')
  AND `email` IS NOT NULL 
  AND LENGTH(`email`) > 0;

-- 4. Verification
SELECT 'Migration completed successfully' as status;
DESCRIBE users;
SELECT COUNT(*) as total_users, 
       SUM(CASE WHEN username IS NOT NULL THEN 1 ELSE 0 END) as users_with_username 
FROM users;

-- Show sample data
SELECT id, name, email, username, role FROM users LIMIT 5;

