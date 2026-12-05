-- A Google or SSO identity now links to an existing account only when that account's email is
-- verified, and a self-hosted panel has no flow that verifies one. Accounts that exist at upgrade
-- count as verified so their owners keep signing in with Google or SSO; emails changed or set by
-- an admin from now on stay unverified.
UPDATE "user" SET "email_verified" = true WHERE "email_verified" = false;
