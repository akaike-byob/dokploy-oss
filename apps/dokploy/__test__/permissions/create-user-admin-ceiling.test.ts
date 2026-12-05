import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	createOrganizationUserWithCredentials: vi.fn(),
}));
const noop = vi.fn();

vi.mock("@dokploy/server", () => ({
	ACCOUNT_DELETION_CODE_TTL_MINUTES: 10,
	consumeAccountDeletionCode: noop,
	createAccountDeletionCode: noop,
	createApiKey: noop,
	createOrganizationUserWithCredentials:
		mocks.createOrganizationUserWithCredentials,
	DISPOSABLE_EMAIL_MESSAGE: "",
	findCredentialAccount: noop,
	findNotificationById: noop,
	findOrganizationById: noop,
	findPasskeysByUserId: noop,
	findUserById: noop,
	getDokployUrl: noop,
	getMetricsOrigin: noop,
	getRootAdminIds: noop,
	getUserByToken: noop,
	getWebServerSettings: noop,
	IS_CLOUD: false,
	isDisposableEmail: noop,
	isInstanceOwner: noop,
	removeUserById: noop,
	renderInvitationEmail: noop,
	sendAccountDeletionCodeEmail: noop,
	sendEmailNotification: noop,
	sendResendNotification: noop,
	updateUser: noop,
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => undefined),
	hasPermission: vi.fn(async () => true),
	resolvePermissions: vi.fn(async () => ({})),
}));

vi.mock("@dokploy/server/db", () => ({ db: {} }));
vi.mock("@dokploy/server/lib/auth", () => ({ validateRequest: vi.fn() }));
vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));
vi.mock("@/server/utils/account-deletion", () => ({
	deleteAccount: vi.fn(),
}));

const { userRouter } = await import("@/server/api/routers/user");

const callerAs = (role: string) =>
	userRouter.createCaller({
		session: { activeOrganizationId: "org-1" },
		user: { id: "caller-1", email: "caller@example.com", role },
	} as Parameters<typeof userRouter.createCaller>[0]);

const newUser = (role: string) => ({
	email: "new@example.com",
	password: "Str0ng!Passw0rd#2026",
	role,
});

beforeEach(() => {
	mocks.createOrganizationUserWithCredentials
		.mockReset()
		.mockResolvedValue({ userId: "new-1" });
});

describe("user.createUserWithCredentials admin ceiling", () => {
	it("refuses an admin account from a custom role with member:create", async () => {
		await expect(
			callerAs("user-manager").createUserWithCredentials(newUser("admin")),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.createOrganizationUserWithCredentials).not.toHaveBeenCalled();
	});

	it("lets a custom role with member:create create a member", async () => {
		await callerAs("user-manager").createUserWithCredentials(newUser("member"));

		expect(mocks.createOrganizationUserWithCredentials).toHaveBeenCalledWith(
			expect.objectContaining({ role: "member" }),
		);
	});

	it.each(["owner", "admin"])("lets an %s create an admin", async (role) => {
		await callerAs(role).createUserWithCredentials(newUser("admin"));

		expect(mocks.createOrganizationUserWithCredentials).toHaveBeenCalledWith(
			expect.objectContaining({ role: "admin" }),
		);
	});
});
