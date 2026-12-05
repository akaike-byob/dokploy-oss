import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	insertReturning: vi.fn(),
	createRedirectMiddleware: vi.fn(),
	findApplicationById: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: {
		transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
			cb({
				insert: () => ({
					values: () => ({ returning: mocks.insertReturning }),
				}),
			}),
		),
	},
}));

vi.mock("@dokploy/server/utils/traefik/redirect", () => ({
	createRedirectMiddleware: mocks.createRedirectMiddleware,
	removeRedirectMiddleware: vi.fn(),
	updateRedirectMiddleware: vi.fn(),
}));

vi.mock("@dokploy/server/services/application", () => ({
	findApplicationById: mocks.findApplicationById,
}));

const { createRedirect } = await import("@dokploy/server/services/redirect");

const input = {
	applicationId: "app-1",
	regex: "^/old/(.*)",
	replacement: "/new/$1",
	permanent: true,
};

describe("createRedirect", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.insertReturning.mockResolvedValue([
			{ ...input, redirectId: "redirect-1", uniqueConfigKey: 1 },
		]);
		mocks.findApplicationById.mockResolvedValue({ appName: "my-app" });
	});

	it("rejects so the transaction rolls back when the Traefik write fails", async () => {
		const unhandled = vi.fn();
		process.on("unhandledRejection", unhandled);
		mocks.createRedirectMiddleware.mockRejectedValue(
			new Error("SSH SFTP write failed"),
		);

		try {
			await expect(createRedirect(input)).rejects.toThrow(
				"Error creating this redirect",
			);
		} finally {
			await new Promise((resolve) => setTimeout(resolve, 0));
			process.off("unhandledRejection", unhandled);
		}

		expect(mocks.createRedirectMiddleware).toHaveBeenCalledOnce();
		expect(unhandled).not.toHaveBeenCalled();
	});
});
