import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	organizationFindFirst: vi.fn(),
	organizationFindMany: vi.fn(),
	memberFindFirst: vi.fn(),
	deleteOrganization: vi.fn(),
	findCloudServersByOrg: vi.fn(),
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			organization: {
				findFirst: mocks.organizationFindFirst,
				findMany: mocks.organizationFindMany,
			},
			member: { findFirst: mocks.memberFindFirst },
		},
	},
}));

vi.mock("@dokploy/server/index", () => ({
	IS_CLOUD: false,
	deleteOrganization: mocks.deleteOrganization,
	findCloudServersByOrg: mocks.findCloudServersByOrg,
	hasValidLicense: vi.fn(async () => false),
	sendInvitationEmail: vi.fn(),
	withInstanceOwnerLock: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

vi.mock("@/server/api/utils/plan-limits", () => ({
	assertMemberLimit: vi.fn(),
	assertOrganizationLimit: vi.fn(),
}));

const { organizationRouter } = await import(
	"@/server/api/routers/organization"
);

const invitedAdmin = organizationRouter.createCaller({
	session: { activeOrganizationId: "org-test" },
	user: { id: "admin-a", email: "a@example.com", role: "owner" },
} as Parameters<typeof organizationRouter.createCaller>[0]);

const leftoverOrg = { id: "org-test", name: "Test", ownerId: "admin-a" };
const ownerMembership = {
	id: "member-1",
	organizationId: "org-test",
	userId: "admin-a",
	role: "owner",
};
const adminMembershipInMain = {
	id: "member-2",
	organizationId: "org-main",
	userId: "admin-a",
	role: "admin",
};

beforeEach(() => {
	vi.clearAllMocks();
	mocks.organizationFindFirst.mockResolvedValue(leftoverOrg);
	mocks.organizationFindMany.mockResolvedValue([leftoverOrg]);
	mocks.findCloudServersByOrg.mockResolvedValue([]);
	mocks.deleteOrganization.mockResolvedValue(undefined);
});

describe("organization.delete on self-hosted", () => {
	it("deletes the only owned org when the user still belongs to another org", async () => {
		mocks.memberFindFirst
			.mockResolvedValueOnce(ownerMembership)
			.mockResolvedValueOnce(adminMembershipInMain);

		await invitedAdmin.delete({ organizationId: "org-test" });

		expect(mocks.deleteOrganization).toHaveBeenCalledWith("org-test");
	});

	it("refuses to delete the user's only organization", async () => {
		mocks.memberFindFirst
			.mockResolvedValueOnce(ownerMembership)
			.mockResolvedValueOnce(undefined);

		await expect(
			invitedAdmin.delete({ organizationId: "org-test" }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.deleteOrganization).not.toHaveBeenCalled();
	});

	it("still refuses a member who is not the owner", async () => {
		mocks.organizationFindFirst.mockResolvedValue({
			...leftoverOrg,
			ownerId: "someone-else",
		});
		mocks.memberFindFirst.mockResolvedValue({
			...ownerMembership,
			role: "member",
		});

		await expect(
			invitedAdmin.delete({ organizationId: "org-test" }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.deleteOrganization).not.toHaveBeenCalled();
	});
});
