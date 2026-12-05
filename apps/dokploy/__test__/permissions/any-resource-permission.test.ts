import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockResolvePermissions } = vi.hoisted(() => ({
	mockResolvePermissions: vi.fn(),
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(),
	resolvePermissions: mockResolvePermissions,
}));

vi.mock("@dokploy/server", () => ({}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

const { createTRPCRouter, withAnyResourcePermission } = await import(
	"@/server/api/trpc"
);

const router = createTRPCRouter({
	listForBackup: withAnyResourcePermission({
		destination: ["read"],
		backup: ["create", "restore"],
	}).query(() => "listed"),
});

const caller = router.createCaller({
	session: { userId: "user-1", activeOrganizationId: "org-1" },
	user: { id: "user-1", email: "user@example.com", role: "member" },
} as never);

beforeEach(() => {
	vi.clearAllMocks();
});

describe("withAnyResourcePermission", () => {
	it("denies a role that has none of the resources", async () => {
		mockResolvePermissions.mockResolvedValue({ project: { read: true } });

		await expect(caller.listForBackup()).rejects.toMatchObject({
			code: "UNAUTHORIZED",
			message: "Permission denied",
		});
	});

	it("checks the next resource when the role lacks the first one", async () => {
		mockResolvePermissions.mockResolvedValue({
			backup: { create: false, restore: true },
		});

		await expect(caller.listForBackup()).resolves.toBe("listed");
	});

	it("denies a role whose resources grant none of the actions", async () => {
		mockResolvePermissions.mockResolvedValue({
			destination: { read: false },
			backup: { create: false, restore: false },
		});

		await expect(caller.listForBackup()).rejects.toMatchObject({
			code: "UNAUTHORIZED",
			message: "Permission denied",
		});
	});
});
