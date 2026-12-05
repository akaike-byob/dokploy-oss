-- A web-server backup dumps the panel's own database, sessions included, and only the instance
-- owner may manage one now. Schedules someone else saved earlier would keep running, so they are
-- paused, not deleted: the owner reviews each and turns it back on. The owner is resolved as
-- getInstanceOwnerId does, the same way migration 0214 does.
UPDATE "backup" SET "enabled" = false
WHERE "databaseType" = 'web-server'
AND "enabled" IS DISTINCT FROM false
AND "userId" IS DISTINCT FROM COALESCE(
	(SELECT "instanceOwnerId" FROM "webServerSettings" LIMIT 1),
	(
		SELECT "member"."user_id" FROM "member"
		INNER JOIN "user" AS "owner" ON "owner"."id" = "member"."user_id"
		WHERE "member"."role" = 'owner'
		ORDER BY "owner"."createdAt" ASC LIMIT 1
	)
);
