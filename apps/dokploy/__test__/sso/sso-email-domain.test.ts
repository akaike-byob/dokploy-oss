import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	providers: new Map<
		string,
		{ domain: string; userId: string | null; organizationId: string }
	>(),
	users: new Map<string, { email: string }>(),
}));

const whereValue = (where: unknown) =>
	(where as { queryChunks: unknown[] }).queryChunks
		.map((chunk) => (chunk as { value?: unknown }).value)
		.find((value) => typeof value === "string") as string;

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			ssoProvider: {
				findFirst: vi.fn(async ({ where }: { where: unknown }) =>
					state.providers.get(whereValue(where)),
				),
			},
			user: {
				findFirst: vi.fn(async ({ where }: { where: unknown }) =>
					state.users.get(whereValue(where)),
				),
			},
			member: {
				findFirst: vi.fn(async () => ({
					role: "owner",
					organization: { id: "org-1" },
				})),
				findMany: vi.fn(async () => [
					{ organizationId: "org-1", role: "member" },
				]),
			},
			webServerSettings: {
				findFirst: vi.fn(async () => ({ instanceOwnerId: "owner-1" })),
			},
		},
	},
}));

await import("@dokploy/server/lib/auth");

type Hook = (row: never, context: unknown) => Promise<unknown>;
const { databaseHooks, hooks } = (
	globalThis as unknown as {
		betterAuthInstance: {
			options: {
				hooks: { before: (ctx: unknown) => Promise<unknown> };
				databaseHooks: {
					user: { create: { before: Hook } };
					account: { create: { before: Hook } };
					session: { create: { before: Hook } };
				};
			};
		};
	}
).betterAuthInstance.options;

const ssoCallback = (providerId: string) => ({
	path: "/sso/callback/:providerId",
	params: { providerId },
});

const createUser = (email: string, context: unknown) =>
	databaseHooks.user.create.before({ email } as never, context);
const linkAccount = (providerId: string, userId: string) =>
	databaseHooks.account.create.before(
		{ providerId, userId, accountId: "idp-subject" } as never,
		ssoCallback(providerId),
	);
const createSession = (userId: string, context: unknown) =>
	databaseHooks.session.create.before({ userId } as never, context);

beforeEach(() => {
	state.providers = new Map([
		[
			"akaike",
			{ domain: "akaike.ai", userId: "owner-1", organizationId: "org-1" },
		],
		[
			"legacy",
			{ domain: "akaike.ai", userId: "org-admin", organizationId: "org-1" },
		],
	]);
	state.users = new Map([
		["owner-1", { email: "owner@example.com" }],
		["dev-1", { email: "Dev@Akaike.AI" }],
	]);
});

describe("SSO sign-up", () => {
	it("refuses an identity provider asserting an email outside its domain", async () => {
		await expect(
			createUser("owner@example.com", ssoCallback("akaike")),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("refuses a subdomain of the provider's domain", async () => {
		await expect(
			createUser("dev@eng.akaike.ai", ssoCallback("akaike")),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("refuses a callback that names no registered provider", async () => {
		await expect(
			createUser("dev@akaike.ai", ssoCallback("unknown")),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("creates an account in the provider's domain", async () => {
		await expect(
			createUser("new.dev@akaike.ai", ssoCallback("akaike")),
		).resolves.toBeUndefined();
	});
});

describe("SSO account linking", () => {
	it("refuses to link the identity to an account outside the provider's domain", async () => {
		await expect(linkAccount("akaike", "owner-1")).rejects.toMatchObject({
			statusCode: 403,
		});
	});

	it("links an account in the provider's domain, ignoring case", async () => {
		await expect(linkAccount("akaike", "dev-1")).resolves.toBeUndefined();
	});

	it("leaves Google and GitHub linking alone", async () => {
		await expect(linkAccount("google", "owner-1")).resolves.toBeUndefined();
		await expect(linkAccount("github", "owner-1")).resolves.toBeUndefined();
	});
});

describe("SSO sign-in", () => {
	it("refuses a session for an account outside the provider's domain", async () => {
		await expect(
			createSession("owner-1", ssoCallback("akaike")),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("does not check sessions from Google sign-in", async () => {
		await expect(
			createSession("owner-1", {
				path: "/callback/:id",
				params: { id: "google" },
			}),
		).resolves.toMatchObject({ data: { userId: "owner-1" } });
	});
});

describe("SSO providers not registered by the instance owner", () => {
	const refusal = {
		statusCode: 403,
		body: { code: "SSO_PROVIDER_NOT_REGISTERED_BY_OWNER" },
	};
	const startSignIn = (providerId: string) =>
		hooks.before({
			path: "/sign-in/sso",
			body: { providerId },
			context: {},
		});

	it("refuses to start a sign-in", async () => {
		await expect(startSignIn("legacy")).rejects.toMatchObject(refusal);
	});

	it("refuses sign-up, linking and sessions in the provider's own domain", async () => {
		await expect(
			createUser("new.dev@akaike.ai", ssoCallback("legacy")),
		).rejects.toMatchObject(refusal);
		await expect(linkAccount("legacy", "dev-1")).rejects.toMatchObject(refusal);
		await expect(
			createSession("dev-1", ssoCallback("legacy")),
		).rejects.toMatchObject(refusal);
	});

	it("starts a sign-in through a provider the owner registered", async () => {
		await expect(startSignIn("akaike")).resolves.toBeUndefined();
	});
});
