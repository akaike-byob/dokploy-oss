-- Enforced SSO now rejects password, passkey and social sign-in on the server, and only the
-- instance owner can turn it off. Sign-in honours an OIDC provider only when the owner registered
-- it and its domain list holds the owner's email domain exactly, and the owner must already have an
-- account linked to it: an unverified email or an identity provider that sends no email_verified
-- cannot link one at sign-in. Without such a provider, the owner could not sign in to turn
-- enforcement off. The owner is resolved as getInstanceOwnerId does: the stored
-- instanceOwnerId, else the earliest-created organization owner, as migration 0206 chose it.
UPDATE "webServerSettings" AS "settings" SET "enforceSSO" = false
WHERE "settings"."enforceSSO" = true AND NOT EXISTS (
	SELECT 1 FROM "sso_provider"
	INNER JOIN "user" ON "user"."id" = "sso_provider"."user_id"
	INNER JOIN "account" ON "account"."user_id" = "user"."id"
		AND "account"."provider_id" = "sso_provider"."provider_id"
	WHERE "sso_provider"."oidc_config" IS NOT NULL
	AND "user"."id" = COALESCE(
		"settings"."instanceOwnerId",
		(
			SELECT "member"."user_id" FROM "member"
			INNER JOIN "user" AS "owner" ON "owner"."id" = "member"."user_id"
			WHERE "member"."role" = 'owner'
			ORDER BY "owner"."createdAt" ASC LIMIT 1
		)
	)
	AND trim(substring("user"."email" from '@([^@]*)$')) <> ''
	AND lower(trim(substring("user"."email" from '@([^@]*)$'))) IN (
		SELECT lower(trim("domain")) FROM unnest(string_to_array("sso_provider"."domain", ',')) AS "domain"
	)
);
