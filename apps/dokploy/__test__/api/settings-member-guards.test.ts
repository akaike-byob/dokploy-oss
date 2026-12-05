import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	getWebServerSettings: vi.fn(),
	updateWebServerSettings: vi.fn(),
}));

const noop = vi.fn();

vi.mock("@dokploy/server", () => ({
	CLEANUP_CRON_JOB: "0 0 * * *",
	DEFAULT_UPDATE_DATA: { latestVersion: null, updateAvailable: false },
	IS_CLOUD: false,
	getDockerResourceType: noop,
	getDokployImageTag: () => "canary",
	getUpdateData: noop,
	getWebServerSettings: mocks.getWebServerSettings,
	paths: () => ({
		MAIN_TRAEFIK_PATH: "/tmp",
		LOGS_PATH: "/tmp",
		MONITORING_PATH: "/tmp",
		DYNAMIC_TRAEFIK_PATH: "/tmp",
	}),
	hasValidLicense: vi.fn(async () => true),
	spawnAsync: noop,
	updateWebServerSettings: mocks.updateWebServerSettings,
}));

vi.mock("@dokploy/server/lib/auth", () => ({
	validateRequest: vi.fn(),
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@/server/api/root", () => ({
	appRouter: {},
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

const callerWithRole = (role: string) =>
	settingsRouter.createCaller({
		session: { activeOrganizationId: "org-1" },
		user: { id: "user-1", email: "user@example.com", role },
	} as Parameters<typeof settingsRouter.createCaller>[0]);

const storedSettings = {
	remoteServersOnly: true,
	sshPrivateKey: "-----BEGIN OPENSSH PRIVATE KEY-----",
	metricsConfig: {
		server: { type: "Dokploy", token: "metrics-token", port: 4500 },
		containers: { refreshRate: 60 },
	},
};

describe("settings.getWebServerSettings", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getWebServerSettings.mockResolvedValue(storedSettings);
	});

	it("hides the panel's secrets from a member", async () => {
		const settings = await callerWithRole("member").getWebServerSettings();

		expect(settings).not.toHaveProperty("sshPrivateKey");
		expect(settings?.metricsConfig.server.token).toBe("");
		expect(settings?.remoteServersOnly).toBe(true);
	});

	it("returns the metrics token to an admin, and the SSH key to nobody", async () => {
		const settings = await callerWithRole("admin").getWebServerSettings();

		expect(settings).not.toHaveProperty("sshPrivateKey");
		expect(settings?.metricsConfig.server.token).toBe("metrics-token");
	});
});
