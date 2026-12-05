import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	getWebServerSettings: vi.fn(),
	isSocialProviderConfigured: vi.fn(),
	findAccounts: vi.fn(),
	findSsoProviders: vi.fn(),
}));

vi.mock("@dokploy/server/services/admin", () => ({
	getInstanceOwnerId: vi.fn(async () => "instance-owner"),
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	findUserById: vi.fn(async () => ({
		email: "user@example.com",
		twoFactorEnabled: false,
	})),
	getWebServerSettings: mocks.getWebServerSettings,
	isSocialProviderConfigured: mocks.isSocialProviderConfigured,
	isSsoEnforced: async () => !!(await mocks.getWebServerSettings())?.enforceSSO,
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			account: { findMany: mocks.findAccounts },
			ssoProvider: { findMany: mocks.findSsoProviders },
			passkey: { findMany: vi.fn(async () => []) },
		},
	},
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

const { sensitiveActionRouter } = await import(
	"@/server/api/routers/sensitive-action"
);

const caller = sensitiveActionRouter.createCaller({
	session: { id: "session-1", activeOrganizationId: "org-1" },
	user: { id: "user-1", email: "user@example.com", role: "admin" },
} as unknown as Parameters<typeof sensitiveActionRouter.createCaller>[0]);

beforeEach(() => {
	vi.clearAllMocks();
	mocks.getWebServerSettings.mockResolvedValue({ enforceSSO: false });
	mocks.findAccounts.mockResolvedValue([
		{ providerId: "google", password: null },
		{ providerId: "github", password: null },
	]);
	mocks.findSsoProviders.mockResolvedValue([]);
	mocks.isSocialProviderConfigured.mockImplementation(
		async (id: string) => id === "google",
	);
});

describe("sensitiveAction.methods on a self-hosted panel", () => {
	it("offers re-verification through each linked provider the panel has configured", async () => {
		await expect(caller.methods()).resolves.toMatchObject({
			password: false,
			socialProviders: ["google"],
		});
	});

	it("offers no social provider while SSO is enforced", async () => {
		mocks.getWebServerSettings.mockResolvedValue({ enforceSSO: true });

		await expect(caller.methods()).resolves.toMatchObject({
			socialProviders: [],
		});
	});
});

describe("sensitiveAction.methods offers SSO re-verification", () => {
	const ssoProvider = (
		providerId: string,
		overrides: Partial<{
			userId: string;
			domain: string;
			oidcConfig: string | null;
		}> = {},
	) => ({
		providerId,
		userId: "instance-owner",
		domain: "example.com",
		oidcConfig: "{}",
		...overrides,
	});

	beforeEach(() => {
		mocks.findAccounts.mockResolvedValue([
			{ providerId: "legacy", password: null },
			{ providerId: "partner", password: null },
			{ providerId: "saml", password: null },
			{ providerId: "corp", password: null },
		]);
	});

	it("through the OIDC provider the instance owner registered for the user's domain", async () => {
		mocks.findSsoProviders.mockResolvedValue([
			ssoProvider("legacy", { userId: "org-admin" }),
			ssoProvider("partner", { domain: "example.org" }),
			ssoProvider("saml", { oidcConfig: null }),
			ssoProvider("corp"),
		]);

		await expect(caller.methods()).resolves.toMatchObject({
			ssoProviderId: "corp",
		});
	});

	it("through no provider when sign-in would refuse every linked one", async () => {
		mocks.findSsoProviders.mockResolvedValue([
			ssoProvider("legacy", { userId: "org-admin" }),
			ssoProvider("partner", { domain: "example.org" }),
		]);

		await expect(caller.methods()).resolves.toMatchObject({
			ssoProviderId: null,
		});
	});
});
