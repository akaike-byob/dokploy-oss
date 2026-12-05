import { db } from "@dokploy/server/db";
import { type apiCreateRegistry, registry } from "@dokploy/server/db/schema";
import { ExecError } from "@dokploy/server/utils/process/ExecError";
import {
	execAsync,
	execAsyncRemote,
	execFileAsync,
} from "@dokploy/server/utils/process/execAsync";
import { TRPCError } from "@trpc/server";
import { asc, eq } from "drizzle-orm";
import type { z } from "zod";
import { IS_CLOUD } from "../constants";

export type Registry = typeof registry.$inferSelect;

function shEscape(s: string | undefined): string {
	if (!s) return "''";
	return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function safeDockerLoginCommand(
	registry: string | undefined,
	user: string | undefined,
	pass: string | undefined,
) {
	const escapedRegistry = shEscape(registry);
	const escapedUser = shEscape(user);
	const escapedPassword = shEscape(pass);
	return `printf %s ${escapedPassword} | docker login ${escapedRegistry} -u ${escapedUser} --password-stdin`;
}

export async function dockerLogin(
	registryUrl: string | undefined,
	username: string | undefined,
	password: string | undefined,
	serverId?: string | null,
	timeoutMs?: number,
): Promise<void> {
	const args = [
		"login",
		registryUrl ?? "",
		"--username",
		username ?? "",
		"--password-stdin",
	];
	try {
		if (serverId && serverId !== "none") {
			const login = `docker login ${shEscape(registryUrl)} --username ${shEscape(username)} --password-stdin`;
			// The SSH helper has no timeout of its own; coreutils timeout ends the login on the server.
			const command =
				timeoutMs === undefined
					? login
					: `timeout ${Math.ceil(timeoutMs / 1000)} ${login}`;
			await execAsyncRemote(serverId, command, undefined, password ?? "");
		} else {
			await execFileAsync("docker", args, {
				input: password ?? "",
				...(timeoutMs !== undefined && { timeoutMs }),
			});
		}
	} catch (error) {
		// Do not retain an execution error that may contain echoed credentials.
		throw new Error(sanitizeRegistryError(error, password));
	}
}

const REGISTRY_LOGIN_TIMEOUT_MS = 30_000;

const DOCKER_HUB_HOSTS = new Set([
	"",
	"docker.io",
	"index.docker.io",
	"registry-1.docker.io",
	"registry.hub.docker.com",
]);

export const getRegistryHost = (registryUrl: string) => {
	const host =
		registryUrl
			.trim()
			.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
			.split("/")[0]
			?.toLowerCase() ?? "";
	return DOCKER_HUB_HOSTS.has(host) ? "docker.io" : host;
};

// Docker reads the first path component as a registry host only when it has a
// dot or a port, or is localhost; otherwise the reference is on Docker Hub.
const splitRegistryHost = (reference: string) => {
	const [first = "", ...rest] = reference.trim().split("/");
	const isHost =
		rest.length > 0 &&
		(first.includes(".") || first.includes(":") || first === "localhost");
	return isHost
		? { host: getRegistryHost(first), path: rest.join("/") }
		: { host: undefined, path: reference.trim() };
};

const getImageRepository = (image: string) => {
	const { host = "docker.io", path } = splitRegistryHost(
		image.split("@")[0] ?? "",
	);
	const repository = path.replace(/:[^/]*$/, "");
	return {
		host,
		repository:
			host === "docker.io" && !repository.includes("/")
				? `library/${repository}`
				: repository,
	};
};

const getImagePrefixMatchLength = (
	registry: Registry,
	host: string,
	repository: string,
) => {
	const prefix = registry.imagePrefix?.trim().replace(/\/+$/, "");
	if (!prefix) return -1;
	const { host: prefixHost = host, path } = splitRegistryHost(prefix);
	if (prefixHost !== host) return -1;
	return repository === path || repository.startsWith(`${path}/`)
		? path.length
		: -1;
};

export type RegistryHostLogin = {
	host: string;
	/** In the order to try; the first login that works is the one Docker keeps. */
	candidates: Registry[];
	choiceReason: string;
};

const byNewest = (a: Registry, b: Registry) =>
	b.createdAt.localeCompare(a.createdAt) ||
	b.registryId.localeCompare(a.registryId);

export const planHostRegistryLogins = (
	registries: Registry[],
): RegistryHostLogin[] => {
	const byHost = new Map<string, Registry[]>();
	for (const registry of registries) {
		const host = getRegistryHost(registry.registryUrl);
		byHost.set(host, [...(byHost.get(host) ?? []), registry]);
	}
	return [...byHost].map(([host, sameHost]) => ({
		host,
		candidates: sameHost.sort(byNewest),
		choiceReason: "it is the newest registry that logs in",
	}));
};

// With `isEveryHost`, every host of the organization gets a login: a Dockerfile
// FROM, an include or extends file, or an image Dokploy cannot resolve may pull
// from it. Otherwise only hosts the compose's images name get one. Docker keeps
// one credential per host, so a host still gets one login; logging in to every
// registry let the last one overwrite the account an image needed (#6223,
// #6227). The compose's images pick the account on a shared host.
export const planComposeRegistryLogins = (
	registries: Registry[],
	images: string[],
	isEveryHost: boolean,
): RegistryHostLogin[] => {
	const imageFits = new Map<Registry, number>();
	for (const image of new Set(images)) {
		const { host, repository } = getImageRepository(image);
		const sameHost = registries.filter(
			(registry) => getRegistryHost(registry.registryUrl) === host,
		);
		if (sameHost.length === 0) continue;
		const prefixLengths = sameHost.map((registry) =>
			getImagePrefixMatchLength(registry, host, repository),
		);
		const longest = Math.max(...prefixLengths);
		sameHost.forEach((registry, index) => {
			if (prefixLengths[index] === longest) {
				imageFits.set(registry, (imageFits.get(registry) ?? 0) + 1);
			}
		});
	}
	return planHostRegistryLogins(registries)
		.filter(
			(login) =>
				isEveryHost ||
				login.candidates.some((registry) => imageFits.has(registry)),
		)
		.map((login) =>
			login.candidates.some((registry) => imageFits.has(registry))
				? {
						...login,
						candidates: login.candidates
							.filter((registry) => imageFits.has(registry))
							.sort(
								(a, b) =>
									(imageFits.get(b) ?? 0) - (imageFits.get(a) ?? 0) ||
									byNewest(a, b),
							),
						choiceReason:
							"it fits the most images of this compose, image prefix first, then it is the newest",
					}
				: {
						...login,
						choiceReason: `no image of this compose names ${login.host}, so it is the newest registry that logs in`,
					},
		);
};

export const loginRegistryHosts = async (
	logins: RegistryHostLogin[],
	serverId: string | null,
	report: {
		loggedIn?: (registry: Registry) => Promise<void> | void;
		warn: (message: string) => Promise<void> | void;
	},
) => {
	let succeeded = 0;
	let failed = 0;
	for (const { host, candidates, choiceReason } of logins) {
		for (const registry of candidates) {
			try {
				await dockerLogin(
					registry.registryUrl,
					registry.username,
					registry.password,
					serverId,
					REGISTRY_LOGIN_TIMEOUT_MS,
				);
			} catch (error) {
				failed++;
				await report.warn(
					`Could not log in to registry ${registry.registryName}: ${(error as Error).message}`,
				);
				continue;
			}
			succeeded++;
			await report.loggedIn?.(registry);
			if (candidates.length > 1) {
				const names = candidates
					.map((candidate) => `"${candidate.registryName}"`)
					.join(", ");
				await report.warn(
					`Registries ${names} share ${host}. Docker keeps one login per host, so ${host} now uses "${registry.registryName}" (${choiceReason}). Give each registry an image prefix to pick the account per image.`,
				);
			}
			break;
		}
	}
	return { succeeded, failed };
};

export const loginOrganizationRegistries = async (
	organizationId: string,
	serverId: string | null,
	logPath: string,
	images: string[],
) => {
	const registries = await findAllRegistryByOrganizationId(organizationId);
	const warn = async (message: string) => {
		const warning = `echo ${shEscape(`⚠️ ${message}`)} >> ${shEscape(logPath)}`;
		await (serverId
			? execAsyncRemote(serverId, warning)
			: execAsync(warning)
		).catch(() => {});
	};
	// Every organization deploys on the panel host and shares its Docker logins, so there a
	// login to a host this compose does not name would replace another organization's account.
	const isEveryHost =
		(!!serverId && serverId !== "none") ||
		(await isSingleOrganizationInstance());
	const logins = planComposeRegistryLogins(registries, images, isEveryHost);
	const loggedInHosts = new Set(logins.map((login) => login.host));
	const skippedHosts = [
		...new Set(
			registries
				.map((registry) => getRegistryHost(registry.registryUrl))
				.filter((host) => !loggedInHosts.has(host)),
		),
	];
	if (skippedHosts.length > 0) {
		await warn(
			`This compose deploys on the Dokploy host, which other organizations share, so Dokploy logs in only to the registry hosts its images name. A Dockerfile FROM or an include file that pulls from ${skippedHosts.join(", ")} may lack a login. Name that image in a service, or deploy on a remote server.`,
		);
	}
	await loginRegistryHosts(logins, serverId, { warn });
};

const isSingleOrganizationInstance = async () =>
	(
		await db.query.organization.findMany({
			columns: { id: true },
			limit: 2,
		})
	).length === 1;

function sanitizeRegistryError(
	error: unknown,
	password: string | null | undefined,
): string {
	const base =
		error instanceof Error ? error.message : "Error with registry login";
	const stderr = error instanceof ExecError ? error.stderr?.trim() : "";
	const message = stderr ? `${base}. Stderr: ${stderr}` : base;
	if (!password) return message;
	return message.split(password).join("***");
}

export const createRegistry = async (
	input: z.infer<typeof apiCreateRegistry>,
	organizationId: string,
) => {
	return await db.transaction(async (tx) => {
		const newRegistry = await tx
			.insert(registry)
			.values({
				...input,
				organizationId: organizationId,
			})
			.returning()
			.then((value) => value[0]);

		if (!newRegistry) {
			throw new TRPCError({
				code: "BAD_REQUEST",
				message: "Error input:  Inserting registry",
			});
		}

		if (IS_CLOUD && !input.serverId && input.serverId !== "none") {
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Select a server to add the registry",
			});
		}
		try {
			if (
				(input.serverId && input.serverId !== "none") ||
				newRegistry.registryType === "cloud"
			) {
				await dockerLogin(
					input.registryUrl,
					input.username,
					input.password,
					input.serverId,
				);
			}
		} catch (error) {
			const sanitized = sanitizeRegistryError(error, input.password);
			throw new TRPCError({ code: "BAD_REQUEST", message: sanitized });
		}

		return newRegistry;
	});
};

export const removeRegistry = async (registryId: string) => {
	try {
		const response = await db
			.delete(registry)
			.where(eq(registry.registryId, registryId))
			.returning()
			.then((res) => res[0]);

		if (!response) {
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Registry not found",
			});
		}

		if (!IS_CLOUD) {
			await execAsync(`docker logout ${shEscape(response.registryUrl)}`);
		}

		return response;
	} catch (error) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Error removing this registry",
			cause: error,
		});
	}
};

export const updateRegistry = async (
	registryId: string,
	registryData: Partial<Registry> & { serverId?: string | null },
) => {
	try {
		const response = await db
			.update(registry)
			.set({
				...registryData,
			})
			.where(eq(registry.registryId, registryId))
			.returning()
			.then((res) => res[0]);

		if (
			IS_CLOUD &&
			!registryData?.serverId &&
			registryData?.serverId !== "none"
		) {
			throw new TRPCError({
				code: "NOT_FOUND",
				message: "Select a server to add the registry",
			});
		}

		try {
			if (
				(registryData.serverId && registryData.serverId !== "none") ||
				response?.registryType === "cloud"
			) {
				await dockerLogin(
					response?.registryUrl,
					response?.username,
					response?.password,
					registryData.serverId,
				);
			}
		} catch (execError) {
			throw new Error(sanitizeRegistryError(execError, response?.password));
		}

		return response;
	} catch (error) {
		const message =
			error instanceof TRPCError
				? error.message
				: error instanceof Error
					? error.message
					: "Error updating this registry";
		throw new TRPCError({
			code: "BAD_REQUEST",
			message,
		});
	}
};

export const findRegistryById = async (registryId: string) => {
	const registryResponse = await db.query.registry.findFirst({
		where: eq(registry.registryId, registryId),
		columns: {
			password: false,
		},
	});
	if (!registryResponse) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Registry not found",
		});
	}
	return registryResponse;
};

export const findRegistryByIdWithCredentials = async (registryId: string) => {
	const registryResponse = await db.query.registry.findFirst({
		where: eq(registry.registryId, registryId),
	});
	if (!registryResponse) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: "Registry not found",
		});
	}
	return registryResponse;
};

export const findAllRegistryByOrganizationId = async (
	organizationId: string,
) => {
	const registryResponse = await db.query.registry.findMany({
		where: eq(registry.organizationId, organizationId),
	});
	return registryResponse;
};

/**
 * Re-runs `docker login` on the Dokploy host for every stored cloud registry.
 * Docker's credential store (~/.docker/config.json) lives outside the database
 * and the Dokploy data directory, so it is not recovered by a restore.
 */
export const reloginAllRegistries = async (
	emit?: (log: string) => void,
): Promise<{ succeeded: number; failed: number }> => {
	if (IS_CLOUD) {
		return { succeeded: 0, failed: 0 };
	}
	const registries = await db.query.registry.findMany({
		where: eq(registry.registryType, "cloud"),
		orderBy: [asc(registry.createdAt), asc(registry.registryId)],
	});
	return loginRegistryHosts(planHostRegistryLogins(registries), null, {
		loggedIn: (item) => emit?.(`Logged in to registry ${item.registryName}`),
		warn: (message) => emit?.(`Warning: ${message}`),
	});
};
