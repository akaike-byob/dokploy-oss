import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	remoteServersOnly: { value: false },
	transferService: vi.fn(),
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	getAccessibleServerIds: vi.fn(async () => new Set(["server-1"])),
	getWebServerSettings: vi.fn(async () => ({
		remoteServersOnly: mocks.remoteServersOnly.value,
	})),
	transferService: mocks.transferService,
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkServicePermissionAndAccess: vi.fn(async () => undefined),
}));

vi.mock("@dokploy/server/db", () => ({ db: {} }));
vi.mock("@dokploy/server/lib/auth", () => ({ validateRequest: vi.fn() }));
vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

const { transferRouter } = await import("@/server/api/routers/transfer");

const member = transferRouter.createCaller({
	session: { activeOrganizationId: "org-1" },
	user: { id: "member-1", role: "member" },
} as never);

const firstMessage = async (targetServerId: string | null) => {
	const stream = await member.start({
		serviceType: "application",
		serviceId: "app-1",
		targetServerId,
		removeSourceData: false,
	});
	return stream[Symbol.asyncIterator]().next();
};

beforeEach(() => {
	mocks.remoteServersOnly.value = false;
	mocks.transferService
		.mockReset()
		.mockResolvedValue({ appName: "app", logs: [] });
});

describe("transfer.start with remote servers only", () => {
	it("refuses a move onto the panel host", async () => {
		mocks.remoteServersOnly.value = true;

		await expect(firstMessage(null)).rejects.toMatchObject({
			code: "BAD_REQUEST",
		});
		expect(mocks.transferService).not.toHaveBeenCalled();
	});

	it("still allows a move to a remote server", async () => {
		mocks.remoteServersOnly.value = true;

		await firstMessage("server-1");

		expect(mocks.transferService).toHaveBeenCalled();
	});

	it("allows a move onto the panel host when the setting is off", async () => {
		await firstMessage(null);

		expect(mocks.transferService).toHaveBeenCalled();
	});
});
