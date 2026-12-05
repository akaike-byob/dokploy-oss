import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	isInstanceOwner: vi.fn(),
	assertServerAccess: vi.fn(),
	reloadDockerResource: vi.fn(),
	cleanupImages: vi.fn(),
	writeTraefikSetup: vi.fn(),
	findServerById: vi.fn(),
	updateServerById: vi.fn(),
	removeShadowedLetsEncryptCertificates: vi.fn(),
}));

vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	assertServerAccess: mocks.assertServerAccess,
	cleanupImages: mocks.cleanupImages,
	findServerById: mocks.findServerById,
	isInstanceOwner: mocks.isInstanceOwner,
	prepareEnvironmentVariables: vi.fn(() => []),
	readPorts: vi.fn(async () => []),
	reloadDockerResource: mocks.reloadDockerResource,
	removeShadowedLetsEncryptCertificates:
		mocks.removeShadowedLetsEncryptCertificates,
	updateServerById: mocks.updateServerById,
	writeTraefikSetup: mocks.writeTraefikSetup,
}));

vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));

vi.mock("@dokploy/server/services/permission", () => ({
	checkPermission: vi.fn(async () => undefined),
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

type Caller = ReturnType<typeof settingsRouter.createCaller>;

// An owner of another organization: the role every org-level guard accepts.
const orgOwner = settingsRouter.createCaller({
	req: { headers: { host: "panel.example.com" } },
	session: { id: "session-b", activeOrganizationId: "org-b" },
	user: { id: "owner-b", email: "owner-b@example.com", role: "owner" },
} as unknown as Parameters<typeof settingsRouter.createCaller>[0]);

const traefikConfig = { traefikConfig: "entryPoints: {}" };

const panelHostMutations: [string, (caller: Caller) => Promise<unknown>][] = [
	["reloadServer", (c) => c.reloadServer()],
	["cleanAllDeploymentQueue", (c) => c.cleanAllDeploymentQueue()],
	["cleanMonitoring", (c) => c.cleanMonitoring()],
	["updateServer", (c) => c.updateServer()],
	["saveSSHPrivateKey", (c) => c.saveSSHPrivateKey({ sshPrivateKey: "key" })],
	["cleanSSHPrivateKey", (c) => c.cleanSSHPrivateKey()],
	[
		"assignDomainServer",
		(c) =>
			c.assignDomainServer({
				host: "panel.example.com",
				certificateType: "none",
				https: false,
			}),
	],
	[
		"updateBuildsConcurrency",
		(c) => c.updateBuildsConcurrency({ buildsConcurrency: 2 }),
	],
	[
		"updateRemoteServersOnly",
		(c) => c.updateRemoteServersOnly({ remoteServersOnly: true }),
	],
	["updateTraefikConfig", (c) => c.updateTraefikConfig(traefikConfig)],
	[
		"updateWebServerTraefikConfig",
		(c) => c.updateWebServerTraefikConfig(traefikConfig),
	],
	[
		"updateMiddlewareTraefikConfig",
		(c) => c.updateMiddlewareTraefikConfig(traefikConfig),
	],
	["updateServerIp", (c) => c.updateServerIp({ serverIp: "203.0.113.7" })],
	["toggleRequests", (c) => c.toggleRequests({ enable: true })],
	["updateLogCleanup", (c) => c.updateLogCleanup({ cronExpression: null })],
	["reloadTraefik", (c) => c.reloadTraefik({})],
	["toggleDashboard", (c) => c.toggleDashboard({ enableDashboard: true })],
	["cleanUnusedImages", (c) => c.cleanUnusedImages({})],
	["cleanUnusedVolumes", (c) => c.cleanUnusedVolumes({})],
	["cleanStoppedContainers", (c) => c.cleanStoppedContainers({})],
	["cleanDockerBuilder", (c) => c.cleanDockerBuilder({})],
	["cleanDockerPrune", (c) => c.cleanDockerPrune({})],
	["cleanAll", (c) => c.cleanAll({})],
	["writeTraefikEnv", (c) => c.writeTraefikEnv({ env: "A=1" })],
	["setupGPU", (c) => c.setupGPU({})],
	["updateTraefikPorts", (c) => c.updateTraefikPorts({ additionalPorts: [] })],
	[
		"updateTraefikFile",
		(c) =>
			c.updateTraefikFile({ path: "dynamic/other-org.yml", ...traefikConfig }),
	],
	[
		"updateDockerCleanup",
		(c) => c.updateDockerCleanup({ enableDockerCleanup: true }),
	],
	["updateTraefik", (c) => c.updateTraefik({})],
	[
		"fixCertificateConflicts",
		(c) => c.fixCertificateConflicts({ hosts: ["app.example.com"] }),
	],
];

beforeEach(() => {
	vi.clearAllMocks();
	mocks.isInstanceOwner.mockResolvedValue(false);
	mocks.reloadDockerResource.mockResolvedValue(undefined);
	mocks.writeTraefikSetup.mockResolvedValue(undefined);
	mocks.assertServerAccess.mockResolvedValue(undefined);
});

describe("panel host mutations", () => {
	it.each(panelHostMutations)(
		"%s refuses an organization owner who is not the instance owner",
		async (_name, call) => {
			await expect(call(orgOwner)).rejects.toMatchObject({
				code: "FORBIDDEN",
				message: "Only the instance owner can do this",
			});
			expect(mocks.reloadDockerResource).not.toHaveBeenCalled();
			expect(mocks.cleanupImages).not.toHaveBeenCalled();
			expect(mocks.writeTraefikSetup).not.toHaveBeenCalled();
			expect(
				mocks.removeShadowedLetsEncryptCertificates,
			).not.toHaveBeenCalled();
		},
	);
});

describe("an organization's own remote server", () => {
	it("is still managed by its organization", async () => {
		await expect(
			orgOwner.reloadTraefik({ serverId: "server-b" }),
		).resolves.toBe(true);
		await expect(
			orgOwner.cleanUnusedImages({ serverId: "server-b" }),
		).resolves.toBe(true);
		await expect(
			orgOwner.writeTraefikEnv({ env: "A=1", serverId: "server-b" }),
		).resolves.toBe(true);
		mocks.removeShadowedLetsEncryptCertificates.mockResolvedValue([
			"app.example.com",
		]);
		await expect(
			orgOwner.fixCertificateConflicts({
				hosts: ["app.example.com"],
				serverId: "server-b",
			}),
		).resolves.toEqual(["app.example.com"]);

		expect(mocks.reloadDockerResource).toHaveBeenCalledWith(
			"dokploy-traefik",
			"server-b",
		);
		expect(mocks.cleanupImages).toHaveBeenCalledWith("server-b");
		expect(mocks.removeShadowedLetsEncryptCertificates).toHaveBeenCalledWith(
			"server-b",
			"org-b",
			["app.example.com"],
		);
		expect(mocks.writeTraefikSetup).toHaveBeenCalledWith(
			expect.objectContaining({ serverId: "server-b" }),
		);
		expect(mocks.isInstanceOwner).not.toHaveBeenCalled();
	});
});

describe("another organization's remote server", () => {
	it("keeps its Docker cleanup setting when an outsider tries to change it", async () => {
		mocks.findServerById.mockResolvedValue({
			serverId: "server-a",
			organizationId: "org-a",
		});

		await expect(
			orgOwner.updateDockerCleanup({
				enableDockerCleanup: false,
				serverId: "server-a",
			}),
		).rejects.toMatchObject({ code: "UNAUTHORIZED" });
		expect(mocks.updateServerById).not.toHaveBeenCalled();
	});
});
