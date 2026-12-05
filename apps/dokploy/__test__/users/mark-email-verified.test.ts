import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	isInstanceOwner: vi.fn(),
	isSensitiveActionAllowed: vi.fn(),
	isInstanceSensitiveActionAllowed: vi.fn(),
	findMember: vi.fn(),
	updateSet: vi.fn(),
	updatedRows: vi.fn(),
	audit: vi.fn(),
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
	getWebServerSettings: noop,
	hasValidLicense: vi.fn(async () => false),
	IS_CLOUD: false,
	isInstanceOwner: mocks.isInstanceOwner,
	removeUserById: noop,
	renderInvitationEmail: noop,
	sendAccountDeletionCodeEmail: noop,
	sendEmailNotification: noop,
	sendResendNotification: noop,
	updateUser: noop,
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: mocks.isSensitiveActionAllowed,
	isInstanceSensitiveActionAllowed: mocks.isInstanceSensitiveActionAllowed,
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: { member: { findFirst: mocks.findMember } },
		update: () => ({
			set: (values: unknown) => {
				mocks.updateSet(values);
				return { where: () => ({ returning: mocks.updatedRows }) };
			},
		}),
	},
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: mocks.audit,
}));

vi.mock("@/server/utils/account-deletion", () => ({
	deleteAccount: vi.fn(),
}));

const { userRouter } = await import("@/server/api/routers/user");

const callerFor = (userId: string, headers: Record<string, string> = {}) =>
	userRouter.createCaller({
		req: { headers },
		session: { id: "session-1", activeOrganizationId: "org-1" },
		user: { id: userId, email: `${userId}@akaike.ai`, role: "owner" },
	} as unknown as Parameters<typeof userRouter.createCaller>[0]);

const instanceOwner = callerFor("owner-1");

beforeEach(() => {
	vi.clearAllMocks();
	mocks.isInstanceOwner.mockImplementation(
		async (userId: string) => userId === "owner-1",
	);
	mocks.isSensitiveActionAllowed.mockResolvedValue(true);
	mocks.isInstanceSensitiveActionAllowed.mockResolvedValue(true);
	mocks.findMember.mockResolvedValue({
		userId: "member-1",
		user: { email: "member@akaike.ai" },
	});
	mocks.updatedRows.mockResolvedValue([{ id: "member-1" }]);
	mocks.audit.mockResolvedValue(undefined);
});

const member = { userId: "member-1", expectedEmail: "member@akaike.ai" };

describe("user.markEmailVerified", () => {
	it("lets the instance owner mark a member's email verified, and audits it", async () => {
		await expect(instanceOwner.markEmailVerified(member)).resolves.toBe(true);
		expect(mocks.updateSet).toHaveBeenCalledWith({ emailVerified: true });
		expect(mocks.audit).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				action: "update",
				resourceType: "user",
				resourceId: "member-1",
				resourceName: "member@akaike.ai",
			}),
		);
	});

	it("refuses an organization owner who is not the instance owner", async () => {
		await expect(
			callerFor("org-owner").markEmailVerified(member),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.updateSet).not.toHaveBeenCalled();
	});

	it("needs a recent verification from the instance owner, whatever the organization asks", async () => {
		mocks.isInstanceSensitiveActionAllowed.mockResolvedValue(false);

		await expect(instanceOwner.markEmailVerified(member)).rejects.toMatchObject(
			{
				code: "FORBIDDEN",
				message: "SENSITIVE_VERIFICATION_REQUIRED",
			},
		);
		expect(mocks.updateSet).not.toHaveBeenCalled();
	});

	it("refuses an API key", async () => {
		await expect(
			callerFor("owner-1", { "x-api-key": "key" }).markEmailVerified(member),
		).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "An API key cannot change who can sign in to this instance",
		});
		expect(mocks.updateSet).not.toHaveBeenCalled();
	});

	it("refuses a user outside the active organization", async () => {
		mocks.findMember.mockResolvedValue(undefined);

		await expect(
			instanceOwner.markEmailVerified({
				userId: "stranger",
				expectedEmail: "stranger@akaike.ai",
			}),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		expect(mocks.updateSet).not.toHaveBeenCalled();
	});

	it("refuses when the user's email changed after the owner saw it", async () => {
		mocks.updatedRows.mockResolvedValue([]);

		await expect(instanceOwner.markEmailVerified(member)).rejects.toMatchObject(
			{ code: "CONFLICT" },
		);
		expect(mocks.audit).not.toHaveBeenCalled();
	});
});
