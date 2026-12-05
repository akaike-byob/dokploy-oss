import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	isInstanceOwner: vi.fn(),
	isSensitiveActionAllowed: vi.fn(),
	togglePanelPort: vi.fn(),
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	getWebServerSettings: vi.fn(async () => ({ host: "panel.example.com" })),
	isInstanceOwner: mocks.isInstanceOwner,
	isRequestFromPanelHost: vi.fn(() => true),
	togglePanelPort: mocks.togglePanelPort,
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: mocks.isSensitiveActionAllowed,
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

vi.mock("@/server/queues/queueSetup", () => ({
	cleanAllDeploymentQueue: vi.fn(),
}));

vi.mock("@/server/utils/backup", () => ({
	removeJob: vi.fn(),
	schedule: vi.fn(),
}));

const { settingsRouter } = await import("@/server/api/routers/settings");

const caller = settingsRouter.createCaller({
	req: { headers: { host: "panel.example.com" } },
	session: { id: "session-b", activeOrganizationId: "org-b" },
	user: { id: "admin-b", email: "admin@example.com", role: "owner" },
} as unknown as Parameters<typeof settingsRouter.createCaller>[0]);

beforeEach(() => {
	vi.clearAllMocks();
	mocks.isSensitiveActionAllowed.mockResolvedValue(true);
});

describe("settings.togglePanelPort", () => {
	it("refuses an organization owner who is not the instance owner", async () => {
		mocks.isInstanceOwner.mockResolvedValue(false);

		await expect(
			caller.togglePanelPort({ enable: false }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
		expect(mocks.togglePanelPort).not.toHaveBeenCalled();
	});

	it("lets the instance owner toggle the panel port", async () => {
		mocks.isInstanceOwner.mockResolvedValue(true);

		await expect(caller.togglePanelPort({ enable: false })).resolves.toBe(true);
		expect(mocks.togglePanelPort).toHaveBeenCalledWith(false);
	});

	it("needs a recent verification from the instance owner", async () => {
		mocks.isInstanceOwner.mockResolvedValue(true);
		mocks.isSensitiveActionAllowed.mockResolvedValue(false);

		await expect(
			caller.togglePanelPort({ enable: false }),
		).rejects.toMatchObject({
			code: "FORBIDDEN",
			message: "SENSITIVE_VERIFICATION_REQUIRED",
		});
		expect(mocks.togglePanelPort).not.toHaveBeenCalled();
	});
});
