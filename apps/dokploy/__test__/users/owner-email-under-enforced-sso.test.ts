import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	isInstanceOwner: vi.fn(),
	getWebServerSettings: vi.fn(),
	updateUser: vi.fn(),
	findOwner: vi.fn(),
	findProviders: vi.fn(),
	findOwnerAccounts: vi.fn(),
}));
const noop = vi.fn();

vi.mock("@dokploy/server", () => ({
	ACCOUNT_DELETION_CODE_TTL_MINUTES: 10,
	consumeAccountDeletionCode: noop,
	createAccountDeletionCode: noop,
	createApiKey: noop,
	createOrganizationUserWithCredentials: noop,
	findCredentialAccount: noop,
	findNotificationById: noop,
	findOrganizationById: noop,
	findPasskeysByUserId: noop,
	findUserById: noop,
	getDokployUrl: noop,
	getUserByToken: noop,
	getWebServerSettings: mocks.getWebServerSettings,
	hasValidLicense: vi.fn(async () => false),
	IS_CLOUD: false,
	isInstanceOwner: mocks.isInstanceOwner,
	isSsoEnforced: async () => !!(await mocks.getWebServerSettings())?.enforceSSO,
	removeUserById: noop,
	renderInvitationEmail: noop,
	sendAccountDeletionCodeEmail: noop,
	sendEmailNotification: noop,
	sendResendNotification: noop,
	updateUser: mocks.updateUser,
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/services/admin", () => ({
	getInstanceOwnerId: async () => "owner-1",
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			user: { findFirst: mocks.findOwner },
			ssoProvider: { findMany: mocks.findProviders },
			account: { findMany: mocks.findOwnerAccounts },
		},
	},
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

vi.mock("@/server/utils/account-deletion", () => ({
	deleteAccount: vi.fn(),
}));

const { userRouter } = await import("@/server/api/routers/user");

const callerFor = (userId: string, email: string) =>
	userRouter.createCaller({
		req: { headers: {} },
		session: { id: "session-1", activeOrganizationId: "org-1" },
		user: { id: userId, email, role: "owner" },
	} as unknown as Parameters<typeof userRouter.createCaller>[0]);

const owner = callerFor("owner-1", "owner@akaike.ai");

beforeEach(() => {
	vi.clearAllMocks();
	mocks.isInstanceOwner.mockImplementation(
		async (userId: string) => userId === "owner-1",
	);
	mocks.getWebServerSettings.mockResolvedValue({ enforceSSO: true });
	mocks.updateUser.mockResolvedValue({});
	mocks.findOwner.mockResolvedValue({
		id: "owner-1",
		email: "owner@akaike.ai",
	});
	mocks.findProviders.mockResolvedValue([
		{
			providerId: "akaike",
			userId: "owner-1",
			domain: "akaike.ai",
			oidcConfig: "{}",
		},
	]);
	mocks.findOwnerAccounts.mockResolvedValue([
		{ providerId: "credential" },
		{ providerId: "akaike" },
	]);
});

describe("user.update under Enforce SSO", () => {
	it("refuses the instance owner an email outside the provider they sign in through", async () => {
		await expect(
			owner.update({ email: "owner@example.com" }),
		).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
		expect(mocks.updateUser).not.toHaveBeenCalled();
	});

	it("lets the instance owner move to another address the same provider covers", async () => {
		await expect(owner.update({ email: "admin@akaike.ai" })).resolves.toEqual(
			{},
		);
		expect(mocks.updateUser).toHaveBeenCalled();
	});

	it("lets the instance owner change email once Enforce SSO is off", async () => {
		mocks.getWebServerSettings.mockResolvedValue({ enforceSSO: false });

		await expect(owner.update({ email: "owner@example.com" })).resolves.toEqual(
			{},
		);
	});

	it("does not hold other users to the owner's providers", async () => {
		await expect(
			callerFor("member-1", "member@akaike.ai").update({
				email: "member@example.com",
			}),
		).resolves.toEqual({});
	});
});
