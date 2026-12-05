import { IS_CLOUD } from "@dokploy/server/constants";
import type { apiCreateBackup } from "@dokploy/server/db/schema";
import { isInstanceOwner } from "@dokploy/server/services/admin";
import { TRPCError } from "@trpc/server";
import type { z } from "zod";

/**
 * A web-server backup holds the whole panel and restoring one replaces it, and the row names no
 * service a member could be granted. The panel database holds every organization's sessions and
 * secrets, so on a self-hosted panel only the instance owner may touch one, not the owner or admin
 * of whichever organization is active.
 */
export const assertCanManageWebServerBackup = async (ctx: {
	user: { id: string; role: string };
}) => {
	if (ctx.user.role !== "owner" && ctx.user.role !== "admin") {
		throw new TRPCError({
			code: "UNAUTHORIZED",
			message: "Only an owner or admin can manage web server backups",
		});
	}
	if (!IS_CLOUD && !(await isInstanceOwner(ctx.user.id))) {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Only the instance owner can manage web server backups",
		});
	}
};

/**
 * A destination is shared across services, so a member could otherwise restore another team's
 * volume archive into their own service and read it. A file sits in `<appName>/`, in the older
 * `<appName>/<prefix>/`, or in `<prefix>/<appName>/` for one of the service's own prefixes. A
 * compose service's folder is `<appName>_<serviceName>`. Owners and admins may restore across
 * services, which a migration needs.
 */
export const assertBackupFileInServiceFolder = (
	ctx: { user: { role: string } },
	appName: string,
	backupFile: string,
	prefixes: string[] = [],
) => {
	if (ctx.user.role === "owner" || ctx.user.role === "admin") {
		return;
	}
	const folder = backupFile.slice(0, backupFile.lastIndexOf("/") + 1);
	const isUnderOwnPrefix = prefixes.some((prefix) => {
		const trimmed = prefix.trim().replace(/^\/+|\/+$/g, "");
		return trimmed !== "" && folder === `${trimmed}/${appName}/`;
	});
	if (
		backupFile.split("/").includes("..") ||
		(!isUnderOwnPrefix &&
			!backupFile.startsWith(`${appName}/`) &&
			!backupFile.startsWith(`${appName}_`))
	) {
		throw new TRPCError({
			code: "UNAUTHORIZED",
			message: `Only an owner or admin can restore a file outside the ${appName} folder`,
		});
	}
};

const BACKUP_SERVICE_ID_FIELDS = [
	"postgresId",
	"mysqlId",
	"mariadbId",
	"mongoId",
	"libsqlId",
	"composeId",
] as const;

/**
 * The dump reads the service `databaseType` names, so a grant check on any other id on the row
 * would authorize one service and dump another. Returns null for a web-server backup.
 */
export const resolveBackupTarget = (input: z.infer<typeof apiCreateBackup>) => {
	const namedFields = BACKUP_SERVICE_ID_FIELDS.filter((field) => input[field]);
	if (input.databaseType === "web-server") {
		if (namedFields.length > 0) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "A web-server backup names no service",
			});
		}
		return null;
	}
	const expectedField =
		input.backupType === "compose"
			? "composeId"
			: (`${input.databaseType}Id` as const);
	if (namedFields.length !== 1 || namedFields[0] !== expectedField) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: `This backup must name ${expectedField} and no other service`,
		});
	}
	return input[expectedField] as string;
};

/**
 * The schedule picks its job from `databaseType` alone and never looks at the service ids, so a
 * row naming a service with type `web-server` would dump the panel past the service-less guard.
 */
export const assertBackupTypeMatchesTarget = (
	serviceId: string | null | undefined,
	databaseType: string,
) => {
	if (Boolean(serviceId) === (databaseType === "web-server")) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"A web-server backup names no service, and every other backup names one",
		});
	}
};
