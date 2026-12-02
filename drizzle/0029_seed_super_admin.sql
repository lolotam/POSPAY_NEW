-- Migration: (disabled) seed default super admin
-- This migration used to insert a super admin with a hardcoded email and a known
-- password hash, which gave every fresh install a publicly known login.
-- It is kept as a no-op so the migration journal stays consistent.
-- Create the super admin with: SUPER_ADMIN_EMAIL=... SUPER_ADMIN_PASSWORD=... npm run db:seed-admin
SELECT 1;
