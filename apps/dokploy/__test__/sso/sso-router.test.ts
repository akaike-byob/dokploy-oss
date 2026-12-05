import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	isInstanceOwner: vi.fn(),
	findSession: vi.fn(),
	isSsoEnforced: vi.fn(),
	registerSSOProvider: vi.fn(),
	saveSocialAuthCredentials: vi.fn(),
	removeSocialAuthCredentials: vi.fn(),
	findProviders: vi.fn(),
	findUser: vi.fn(),
	findOwnerAccounts: vi.fn(),
	deleteProvider: vi.fn(),
}));

vi.mock("@dokploy/server", () => ({
	hasValidLicense: vi.fn(async () => true),
	isInstanceOwner: mocks.isInstanceOwner,
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	auth: { registerSSOProvider: mocks.registerSSOProvider },
	validateRequest: vi.fn(),
}));

vi.mock("@dokploy/server/services/social-auth", () => ({
	isSocialProviderConfigured: vi.fn(),
	removeSocialAuthCredentials: mocks.removeSocialAuthCredentials,
	saveSocialAuthCredentials: mocks.saveSocialAuthCredentials,
	socialAuthClientId: vi.fn(),
}));

vi.mock("@dokploy/server/services/web-server-settings", () => ({
	updateWebServerSettings: vi.fn(),
}));

vi.mock("@dokploy/server/services/proprietary/sso", () => ({
	hasSsoProvider: vi.fn(async () => true),
	isSsoEnforced: mocks.isSsoEnforced,
}));

vi.mock("@dokploy/server/services/admin", () => ({
	getInstanceOwnerId: vi.fn(async () => "instance-owner"),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			ssoProvider: { findMany: mocks.findProviders },
			session: { findFirst: mocks.findSession },
			// No organization asks for verification, which must not waive it here.
			organization: {
				findFirst: async () => ({ requireSensitiveActionVerification: false }),
			},
			user: { findFirst: mocks.findUser },
			account: { findMany: mocks.findOwnerAccounts },
		},
		delete: () => ({
			where: (condition: unknown) => {
				mocks.deleteProvider(condition);
				return { returning: async () => [] };
			},
		}),
	},
}));

const { ssoRouter } = await import("@/server/api/routers/proprietary/sso");

const callerFor = (role: "owner" | "admin", userId: string) =>
	ssoRouter.createCaller({
		req: { headers: { cookie: "session=1" } },
		session: { id: "session-1", activeOrganizationId: "org-1" },
		user: { id: userId, email: `${userId}@akaike.ai`, role },
	} as unknown as Parameters<typeof ssoRouter.createCaller>[0]);

type Caller = ReturnType<typeof callerFor>;

const instanceOwner = callerFor("owner", "instance-owner");
const orgAdmin = callerFor("admin", "org-admin");

const provider = {
	providerId: "akaike",
	issuer: "https://idp.akaike.ai",
	domain: "akaike.ai",
	clientId: "client",
	clientSecret: "secret",
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.isInstanceOwner.mockImplementation(
		async (userId: string) => userId === "instance-owner",
	);
	mocks.findSession.mockResolvedValue({
		activeOrganizationId: "org-1",
		createdAt: new Date(),
		sensitiveVerifiedAt: null,
		impersonatedBy: null,
	});
	mocks.isSsoEnforced.mockResolvedValue(false);
	mocks.findUser.mockResolvedValue({
		id: "instance-owner",
		email: "instance-owner@akaike.ai",
	});
	mocks.findOwnerAccounts.mockResolvedValue([
		{ providerId: "credential" },
		{ providerId: "akaike" },
	]);
	mocks.findProviders.mockResolvedValue([
		{
			providerId: "akaike",
			userId: "instance-owner",
			domain: "akaike.ai",
			oidcConfig: "{}",
		},
		{
			providerId: "legacy",
			userId: "org-admin",
			domain: "akaike.ai",
			oidcConfig: "{}",
		},
	]);
});

const deletedProviderParams = () =>
	new PgDialect().sqlToQuery(mocks.deleteProvider.mock.calls[0]?.[0]).params;

describe("OIDC provider management", () => {
	it("refuses an organization admin who is not the instance owner", async () => {
		await expect(orgAdmin.create(provider)).rejects.toMatchObject({
			code: "FORBIDDEN",
		});
		await expect(
			orgAdmin.remove({ providerId: "akaike" }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.registerSSOProvider).not.toHaveBeenCalled();
		expect(mocks.deleteProvider).not.toHaveBeenCalled();
	});

	it("lets the instance owner register and remove a provider", async () => {
		await expect(instanceOwner.create(provider)).resolves.toEqual({
			providerId: "akaike",
		});
		await expect(
			instanceOwner.remove({ providerId: "akaike" }),
		).resolves.toEqual({ removed: "akaike" });
	});

	it("refuses provider ids that better-auth uses for built-in sign-in", async () => {
		await expect(
			instanceOwner.create({ ...provider, providerId: "google" }),
		).rejects.toMatchObject({ code: "BAD_REQUEST" });
		expect(mocks.registerSSOProvider).not.toHaveBeenCalled();
	});

	it("refuses to remove the provider covering the owner's email while SSO is enforced", async () => {
		mocks.isSsoEnforced.mockResolvedValue(true);

		await expect(
			instanceOwner.remove({ providerId: "akaike" }),
		).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
		expect(mocks.deleteProvider).not.toHaveBeenCalled();
	});

	it("refuses to remove the provider the owner signed in through while another covers the domain unused", async () => {
		mocks.isSsoEnforced.mockResolvedValue(true);
		mocks.findProviders.mockResolvedValue([
			{
				providerId: "akaike",
				userId: "instance-owner",
				domain: "akaike.ai",
				oidcConfig: "{}",
			},
			{
				providerId: "akaike-backup",
				userId: "instance-owner",
				domain: "akaike.ai",
				oidcConfig: "{}",
			},
		]);

		await expect(
			instanceOwner.remove({ providerId: "akaike" }),
		).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
		expect(mocks.deleteProvider).not.toHaveBeenCalled();
	});

	it("removes another provider while SSO is enforced", async () => {
		mocks.isSsoEnforced.mockResolvedValue(true);

		await expect(
			instanceOwner.remove({ providerId: "legacy" }),
		).resolves.toEqual({ removed: "legacy" });
	});

	it("removes a provider whichever organization registered it", async () => {
		await instanceOwner.remove({ providerId: "legacy" });

		expect(deletedProviderParams()).toEqual(["legacy"]);
	});
});

describe("listing providers", () => {
	it("is refused to anyone but the instance owner", async () => {
		await expect(orgAdmin.all()).rejects.toMatchObject({ code: "FORBIDDEN" });
	});

	it("flags the providers the owner did not register", async () => {
		mocks.findProviders.mockResolvedValue([
			{ providerId: "akaike", userId: "instance-owner" },
			{ providerId: "legacy", userId: "org-admin" },
		]);

		await expect(instanceOwner.all()).resolves.toEqual([
			{ providerId: "akaike", isRegisteredByOwner: true },
			{ providerId: "legacy", isRegisteredByOwner: false },
		]);
	});
});

describe("Google OAuth client management", () => {
	it("refuses an organization admin who is not the instance owner", async () => {
		await expect(
			orgAdmin.saveGoogleClient({ clientId: "c", clientSecret: "s" }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(orgAdmin.removeGoogleClient()).rejects.toMatchObject({
			code: "FORBIDDEN",
		});
		expect(mocks.saveSocialAuthCredentials).not.toHaveBeenCalled();
		expect(mocks.removeSocialAuthCredentials).not.toHaveBeenCalled();
	});
});

describe("sign-in provider mutations need a recent verification", () => {
	const mutations: [string, (caller: Caller) => Promise<unknown>][] = [
		["create", (caller) => caller.create(provider)],
		["remove", (caller) => caller.remove({ providerId: "akaike" })],
		[
			"saveGoogleClient",
			(caller) => caller.saveGoogleClient({ clientId: "c", clientSecret: "s" }),
		],
		["removeGoogleClient", (caller) => caller.removeGoogleClient()],
	];

	const expectNothingChanged = () => {
		expect(mocks.registerSSOProvider).not.toHaveBeenCalled();
		expect(mocks.deleteProvider).not.toHaveBeenCalled();
		expect(mocks.saveSocialAuthCredentials).not.toHaveBeenCalled();
		expect(mocks.removeSocialAuthCredentials).not.toHaveBeenCalled();
	};

	it.each(mutations)(
		"%s, even when the active organization does not ask for one",
		async (_name, call) => {
			mocks.findSession.mockResolvedValue({
				activeOrganizationId: "org-1",
				createdAt: new Date(Date.now() - 60 * 60 * 1000),
				sensitiveVerifiedAt: null,
				impersonatedBy: null,
			});

			await expect(call(instanceOwner)).rejects.toMatchObject({
				code: "FORBIDDEN",
				message: "SENSITIVE_VERIFICATION_REQUIRED",
			});
			expectNothingChanged();
		},
	);

	it.each(mutations)("%s refuses an API key", async (_name, call) => {
		const apiKeyCaller = ssoRouter.createCaller({
			req: { headers: { "x-api-key": "key" } },
			session: { id: "session-1", activeOrganizationId: "org-1" },
			user: {
				id: "instance-owner",
				email: "instance-owner@akaike.ai",
				role: "owner",
			},
		} as unknown as Parameters<typeof ssoRouter.createCaller>[0]);

		await expect(call(apiKeyCaller)).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "An API key cannot change who can sign in to this instance",
		});
		expectNothingChanged();
	});
});
