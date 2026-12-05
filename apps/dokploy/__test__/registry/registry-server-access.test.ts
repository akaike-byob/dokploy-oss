import { db } from "@dokploy/server/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	createRegistry: vi.fn(),
	updateRegistry: vi.fn(),
	findRegistryById: vi.fn(),
	findServerById: vi.fn(),
	dockerLogin: vi.fn(),
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => undefined),
}));

vi.mock("@dokploy/server", async () => {
	const { TRPCError } = await import("@trpc/server");
	return {
		IS_CLOUD: false,
		createRegistry: mocks.createRegistry,
		updateRegistry: mocks.updateRegistry,
		findRegistryById: mocks.findRegistryById,
		dockerLogin: mocks.dockerLogin,
		removeRegistry: vi.fn(),
		assertServerAccess: async (
			session: { activeOrganizationId: string },
			serverId?: string | null,
		) => {
			if (!serverId) return;
			const server = await mocks.findServerById(serverId);
			if (server?.organizationId !== session.activeOrganizationId) {
				throw new TRPCError({ code: "UNAUTHORIZED" });
			}
		},
	};
});

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

const { registryRouter } = await import("@/server/api/routers/registry");

const caller = registryRouter.createCaller({
	session: { userId: "admin-a", activeOrganizationId: "org-a" },
	user: { id: "admin-a", email: "admin@example.com", role: "admin" },
} as unknown as Parameters<typeof registryRouter.createCaller>[0]);

const registryInput = {
	registryName: "ghcr",
	username: "bot",
	password: "token",
	registryUrl: "ghcr.io",
	registryType: "cloud" as const,
	imagePrefix: null,
};

beforeEach(() => {
	vi.clearAllMocks();
	// Like getAccessibleServerIds: "none" is no server row, so it is never accessible.
	mocks.findServerById.mockImplementation(async (serverId: string) =>
		serverId.startsWith("server-")
			? {
					serverId,
					organizationId: serverId === "server-b" ? "org-b" : "org-a",
				}
			: undefined,
	);
	vi.mocked(db.query.registry.findFirst).mockResolvedValue({
		registryId: "registry-1",
		registryUrl: "ghcr.io",
		username: "bot",
		password: "token",
		organizationId: "org-a",
	} as never);
	mocks.createRegistry.mockResolvedValue({
		registryId: "registry-1",
		registryName: "ghcr",
	});
	mocks.findRegistryById.mockResolvedValue({
		registryId: "registry-1",
		registryName: "ghcr",
		organizationId: "org-a",
	});
	mocks.updateRegistry.mockResolvedValue({ registryId: "registry-1" });
});

describe("registry login server", () => {
	it("refuses to create a registry that logs in on another organization's server", async () => {
		await expect(
			caller.create({ ...registryInput, serverId: "server-b" }),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		expect(mocks.createRegistry).not.toHaveBeenCalled();
	});

	it("refuses to update a registry to log in on another organization's server", async () => {
		await expect(
			caller.update({ registryId: "registry-1", serverId: "server-b" }),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		expect(mocks.updateRegistry).not.toHaveBeenCalled();
	});

	it.each(["server-a", "none", undefined])(
		"accepts the caller's own server or the panel host (%s)",
		async (serverId) => {
			await expect(
				caller.create({ ...registryInput, serverId }),
			).resolves.toMatchObject({ registryId: "registry-1" });
			await expect(
				caller.update({ registryId: "registry-1", serverId }),
			).resolves.toBe(true);
		},
	);
});

describe("registry test login server", () => {
	it.each(["none", undefined, "server-a"])(
		"tests a login on the panel host or the caller's own server (%s)",
		async (serverId) => {
			await expect(
				caller.testRegistry({ ...registryInput, serverId }),
			).resolves.toBe(true);
			await expect(
				caller.testRegistryById({ registryId: "registry-1", serverId }),
			).resolves.toBe(true);
			expect(mocks.dockerLogin).toHaveBeenCalledTimes(2);
		},
	);

	it("refuses a test login on another organization's server", async () => {
		await expect(
			caller.testRegistry({ ...registryInput, serverId: "server-b" }),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		await expect(
			caller.testRegistryById({
				registryId: "registry-1",
				serverId: "server-b",
			}),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		expect(mocks.dockerLogin).not.toHaveBeenCalled();
	});
});
