-- A panel converted in place from upstream v0.30.3 or later already holds a newer migration than
-- 0212, so drizzle skips 0212 and the table never exists. This repeats it idempotently.
DO $$ BEGIN
	CREATE TYPE "public"."socialAuthProviderId" AS ENUM('google', 'github');
EXCEPTION
	WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "socialAuthProvider" (
	"providerId" "socialAuthProviderId" PRIMARY KEY NOT NULL,
	"clientId" text NOT NULL,
	"clientSecret" text NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
