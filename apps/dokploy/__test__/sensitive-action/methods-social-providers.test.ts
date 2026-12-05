import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	getWebServerSettings: vi.fn(),
	isSocialProviderConfigured: vi.fn(),
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	findUserById: vi.fn(async () => ({ twoFactorEnabled: false })),
	getWebServerSettings: mocks.getWebServerSettings,
	isSocialProviderConfigured: mocks.isSocialProviderConfigured,
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			account: {
				findMany: vi.fn(async () => [
					{ providerId: "google", password: null },
					{ providerId: "github", password: null },
				]),
			},
			ssoProvider: { findFirst: vi.fn(async () => undefined) },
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
