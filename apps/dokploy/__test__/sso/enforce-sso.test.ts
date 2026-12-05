import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	isInstanceOwner: vi.fn(),
	findOwner: vi.fn(),
	findProviders: vi.fn(),
	findOwnerAccounts: vi.fn(),
	updateWebServerSettings: vi.fn(),
	isInstanceSensitiveActionAllowed: vi.fn(),
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	hasValidLicense: vi.fn(async () => true),
	isInstanceOwner: mocks.isInstanceOwner,
	updateWebServerSettings: mocks.updateWebServerSettings,
}));

vi.mock("@dokploy/server/services/admin", () => ({
	getInstanceOwnerId: async () => "owner-1",
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			ssoProvider: { findMany: mocks.findProviders },
			user: { findFirst: mocks.findOwner },
			account: { findMany: mocks.findOwnerAccounts },
		},
	},
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	isInstanceSensitiveActionAllowed: mocks.isInstanceSensitiveActionAllowed,
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

vi.mock("@/server/queues/queueSetup", () => ({
	cleanAllDeploymentQueue: vi.fn(),
}));

vi.mock("@/server/utils/backup", () => ({
	removeJob: vi.fn(),
	schedule: vi.fn(),
}));

const { settingsRouter } = await import("@/server/api/routers/settings");

const callerFor = (
	userId: string,
	role: "owner" | "admin",
	headers: Record<string, string> = {},
) =>
	settingsRouter.createCaller({
		req: { headers },
		session: { id: "session-1", activeOrganizationId: "org-1" },
		user: { id: userId, email: `${userId}@akaike.ai`, role },
	} as unknown as Parameters<typeof settingsRouter.createCaller>[0]);

const instanceOwner = callerFor("owner-1", "owner");

const oidcProvider = (overrides: Record<string, unknown>) => ({
	providerId: "akaike",
	userId: "owner-1",
	domain: "akaike.ai",
	oidcConfig: "{}",
	samlConfig: null,
	...overrides,
});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.isInstanceSensitiveActionAllowed.mockResolvedValue(true);
	mocks.isInstanceOwner.mockImplementation(
		async (userId: string) => userId === "owner-1",
	);
	mocks.findOwner.mockResolvedValue({
		id: "owner-1",
		email: "owner@akaike.ai",
	});
	mocks.findProviders.mockResolvedValue([oidcProvider({})]);
	mocks.findOwnerAccounts.mockResolvedValue([
		{ providerId: "credential" },
		{ providerId: "akaike" },
	]);
});

describe("settings.updateEnforceSSO", () => {
	it("refuses anyone but the instance owner, whatever their organization role", async () => {
		await expect(
			callerFor("other-org-owner", "owner").updateEnforceSSO({
				enforceSSO: true,
			}),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		await expect(
			callerFor("org-admin", "admin").updateEnforceSSO({ enforceSSO: false }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.updateWebServerSettings).not.toHaveBeenCalled();
	});

	it.each([
		["no provider exists", []],
		[
			"the only provider is for another domain",
			[oidcProvider({ domain: "example.com" })],
		],
		[
			"the only provider covers a subdomain",
			[oidcProvider({ domain: "eng.akaike.ai" })],
		],
		[
			"the only provider is SAML",
			[oidcProvider({ oidcConfig: null, samlConfig: "<xml/>" })],
		],
		[
			"the only provider was registered by an organization admin",
			[oidcProvider({ userId: "org-admin" })],
		],
	])("refuses to enforce SSO when %s", async (_case, providers) => {
		mocks.findProviders.mockResolvedValue(providers);

		await expect(
			instanceOwner.updateEnforceSSO({ enforceSSO: true }),
		).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
		expect(mocks.updateWebServerSettings).not.toHaveBeenCalled();
	});

	it("refuses to enforce SSO until the owner has signed in through the covering provider", async () => {
		mocks.findOwnerAccounts.mockResolvedValue([
			{ providerId: "credential" },
			{ providerId: "google" },
		]);

		await expect(
			instanceOwner.updateEnforceSSO({ enforceSSO: true }),
		).rejects.toMatchObject({
			code: "PRECONDITION_FAILED",
			message: expect.stringContaining("Sign in once through"),
		});
		expect(mocks.updateWebServerSettings).not.toHaveBeenCalled();
	});

	it("enforces SSO once an OIDC provider the owner signed in through covers the owner's email domain", async () => {
		mocks.findProviders.mockResolvedValue([
			oidcProvider({ domain: "example.com, Akaike.ai" }),
		]);

		await expect(
			instanceOwner.updateEnforceSSO({ enforceSSO: true }),
		).resolves.toBe(true);
		expect(mocks.updateWebServerSettings).toHaveBeenCalledWith({
			enforceSSO: true,
		});
	});

	it.each([true, false])(
		"needs a recent verification to set it to %s, whatever the organization asks",
		async (enforceSSO) => {
			mocks.isInstanceSensitiveActionAllowed.mockResolvedValue(false);

			await expect(
				instanceOwner.updateEnforceSSO({ enforceSSO }),
			).rejects.toMatchObject({
				code: "FORBIDDEN",
				message: "SENSITIVE_VERIFICATION_REQUIRED",
			});
			expect(mocks.updateWebServerSettings).not.toHaveBeenCalled();
		},
	);

	it("refuses an API key", async () => {
		await expect(
			callerFor("owner-1", "owner", { "x-api-key": "key" }).updateEnforceSSO({
				enforceSSO: false,
			}),
		).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "An API key cannot change who can sign in to this instance",
		});
		expect(mocks.updateWebServerSettings).not.toHaveBeenCalled();
	});

	it("always lets the owner turn SSO enforcement off", async () => {
		mocks.findProviders.mockResolvedValue([]);

		await expect(
			instanceOwner.updateEnforceSSO({ enforceSSO: false }),
		).resolves.toBe(true);
		expect(mocks.updateWebServerSettings).toHaveBeenCalledWith({
			enforceSSO: false,
		});
	});
});
