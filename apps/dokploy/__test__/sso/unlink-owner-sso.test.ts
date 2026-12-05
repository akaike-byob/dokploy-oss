import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findProviders: vi.fn(),
	findOwnerAccounts: vi.fn(),
}));

vi.mock("@dokploy/server/services/admin", () => ({
	getInstanceOwnerId: async () => "owner-1",
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			ssoProvider: { findMany: mocks.findProviders },
			user: {
				findFirst: async () => ({ id: "owner-1", email: "owner@akaike.ai" }),
			},
			account: { findMany: mocks.findOwnerAccounts },
		},
	},
}));

const { assertUnlinkKeepsOwnerSignIn } = await import(
	"@dokploy/server/lib/sso-email-domain"
);

const corp = {
	providerId: "corp",
	userId: "owner-1",
	domain: "akaike.ai",
	oidcConfig: "{}",
};

beforeEach(() => {
	mocks.findProviders.mockResolvedValue([corp]);
	mocks.findOwnerAccounts.mockResolvedValue([
		{ providerId: "corp" },
		{ providerId: "google" },
	]);
});

describe("unlinking an account under Enforce SSO", () => {
	it("refuses to unlink the owner's only covering SSO account", async () => {
		await expect(
			assertUnlinkKeepsOwnerSignIn({
				userId: "owner-1",
				providerId: "corp",
				isSSOEnforced: true,
			}),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it("lets the owner unlink an account that SSO sign-in does not depend on", async () => {
		await expect(
			assertUnlinkKeepsOwnerSignIn({
				userId: "owner-1",
				providerId: "google",
				isSSOEnforced: true,
			}),
		).resolves.toBeUndefined();
	});

	it("lets the owner unlink it while SSO is not enforced", async () => {
		await expect(
			assertUnlinkKeepsOwnerSignIn({
				userId: "owner-1",
				providerId: "corp",
				isSSOEnforced: false,
			}),
		).resolves.toBeUndefined();
	});

	it("lets another user unlink their own SSO account", async () => {
		await expect(
			assertUnlinkKeepsOwnerSignIn({
				userId: "member-1",
				providerId: "corp",
				isSSOEnforced: true,
			}),
		).resolves.toBeUndefined();
	});
});
