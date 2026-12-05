import { db } from "@dokploy/server/db";
import { loginOrganizationRegistries } from "@dokploy/server/services/registry";
import {
	getComposeImages,
	interpolateComposeValue,
} from "@dokploy/server/utils/docker/compose";
import { ExecError } from "@dokploy/server/utils/process/ExecError";
import {
	execAsync,
	execAsyncRemote,
	execFileAsync,
} from "@dokploy/server/utils/process/execAsync";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	execFileAsync: vi.fn(),
}));

const registry = (
	name: string,
	url: string,
	password: string,
	createdAt = "2026-01-01T00:00:00.000Z",
	imagePrefix: string | null = null,
) => ({
	registryId: name,
	registryName: name,
	registryUrl: url,
	username: `${name}-user`,
	password,
	imagePrefix,
	registryType: "cloud" as const,
	organizationId: "org-1",
	createdAt,
});

const gitlab = registry("GitLab", "registry.gitlab.com", "glpat-secret");
const ghcr = registry("GHCR", "ghcr.io", "ghp-secret");
const gitlabImage = "registry.gitlab.com/acme/web:1.2";
const ghcrImage = "ghcr.io/acme/api:latest";
const logPath = "/etc/dokploy/logs/app/deploy.log";

const findMany = vi.mocked(db.query.registry.findMany);

// The setup's db mock hands every table the same findMany, so the organization count query is
// told apart by its limit.
const useRegistries = (
	registries: unknown[],
	organizations: unknown[] = [{ id: "org-1" }],
) => {
	findMany.mockImplementation((async (query?: { limit?: number }) =>
		query?.limit === 2 ? organizations : registries) as never);
};
const localExec = vi.mocked(execAsync);
const localExecFile = vi.mocked(execFileAsync);
const remoteExec = vi.mocked(execAsyncRemote);

const loggedInRegistries = () =>
	localExecFile.mock.calls.map((call) => (call[2] as { input: string }).input);

const deployLog = () => localExec.mock.calls.map((call) => call[0]);

describe("loginOrganizationRegistries (#5565)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		localExecFile.mockResolvedValue({ stdout: "", stderr: "" });
		remoteExec.mockResolvedValue({ stdout: "", stderr: "" });
		localExec.mockResolvedValue({ stdout: "", stderr: "" });
	});

	it("logs in on the Dokploy host with the password on stdin", async () => {
		useRegistries([gitlab] as never);

		await loginOrganizationRegistries("org-1", null, logPath, [gitlabImage]);

		expect(localExecFile).toHaveBeenCalledWith(
			"docker",
			[
				"login",
				"registry.gitlab.com",
				"--username",
				"GitLab-user",
				"--password-stdin",
			],
			{ input: "glpat-secret", timeoutMs: 30_000 },
		);
	});

	it("logs in on a remote server without putting the password in the command", async () => {
		useRegistries([gitlab] as never);

		await loginOrganizationRegistries("org-1", "server-1", logPath, [
			gitlabImage,
		]);

		expect(remoteExec).toHaveBeenCalledWith(
			"server-1",
			"timeout 30 docker login 'registry.gitlab.com' --username 'GitLab-user' --password-stdin",
			undefined,
			"glpat-secret",
		);
	});

	it("logs in to a Docker Hub registry saved with a blank URL as-is", async () => {
		useRegistries([registry("Docker Hub", "", "hub")] as never);

		await loginOrganizationRegistries("org-1", null, logPath, ["acme/app"]);

		expect(localExecFile).toHaveBeenCalledWith(
			"docker",
			["login", "", "--username", "Docker Hub-user", "--password-stdin"],
			{ input: "hub", timeoutMs: 30_000 },
		);
	});

	it("logs the failure without the password and continues", async () => {
		useRegistries([gitlab, ghcr] as never);
		localExecFile.mockRejectedValueOnce(
			new Error("unauthorized: bad token glpat-secret"),
		);

		await loginOrganizationRegistries("org-1", null, logPath, [
			gitlabImage,
			ghcrImage,
		]);

		expect(localExec).toHaveBeenCalledWith(
			`echo '⚠️ Could not log in to registry GitLab: unauthorized: bad token ***' >> '${logPath}'`,
		);
		expect(localExecFile).toHaveBeenCalledTimes(2);
	});

	it("keeps Docker's reason from a remote failure without the password", async () => {
		useRegistries([gitlab] as never);
		remoteExec.mockRejectedValueOnce(
			new ExecError("Remote command failed with exit code 1", {
				command: "docker login",
				stderr: "unauthorized: Access denied for glpat-secret\n",
				exitCode: 1,
				serverId: "server-1",
			}),
		);

		await loginOrganizationRegistries("org-1", "server-1", logPath, [
			gitlabImage,
		]);

		expect(remoteExec).toHaveBeenLastCalledWith(
			"server-1",
			`echo '⚠️ Could not log in to registry GitLab: Remote command failed with exit code 1. Stderr: unauthorized: Access denied for ***' >> '${logPath}'`,
		);
	});

	it("does not fail the deploy when the warning cannot be written", async () => {
		useRegistries([gitlab] as never);
		remoteExec
			.mockRejectedValueOnce(new Error("login failed"))
			.mockRejectedValueOnce(new Error("ssh down"));

		await expect(
			loginOrganizationRegistries("org-1", "server-1", logPath, [gitlabImage]),
		).resolves.toBeUndefined();
	});
});

describe("loginOrganizationRegistries picks one account per host (#6223, #6227)", () => {
	const userA = registry(
		"A",
		"ghcr.io",
		"pass-a",
		"2026-01-01T00:00:00.000Z",
		"ghcr.io/user-a",
	);
	const userB = registry(
		"B",
		"ghcr.io",
		"pass-b",
		"2026-02-01T00:00:00.000Z",
		"ghcr.io/user-b",
	);

	beforeEach(() => {
		vi.clearAllMocks();
		localExecFile.mockResolvedValue({ stdout: "", stderr: "" });
		localExec.mockResolvedValue({ stdout: "", stderr: "" });
	});

	it("logs in only to the registry whose image prefix covers the image", async () => {
		useRegistries([userB, userA] as never);

		await loginOrganizationRegistries("org-1", null, logPath, [
			"ghcr.io/user-a/private-image:latest",
		]);

		expect(loggedInRegistries()).toEqual(["pass-a"]);
		expect(deployLog()).toEqual([]);
	});

	it("logs in to hosts no service image names, for build FROM and include files", async () => {
		useRegistries([gitlab, ghcr] as never);

		await loginOrganizationRegistries("org-1", null, logPath, [
			"registry.gitlab.com/acme/web",
			"postgres:16",
		]);

		expect(loggedInRegistries()).toEqual(["glpat-secret", "ghp-secret"]);
		expect(deployLog()).toEqual([]);
	});

	it("on the shared Dokploy host of a multi-organization panel, logs in only to hosts the images name and warns", async () => {
		useRegistries([gitlab, ghcr], [{ id: "org-1" }, { id: "org-2" }]);

		await loginOrganizationRegistries("org-1", null, logPath, [
			"registry.gitlab.com/acme/web",
			"postgres:16",
		]);

		expect(loggedInRegistries()).toEqual(["glpat-secret"]);
		expect(deployLog()).toEqual([
			`echo '⚠️ This compose deploys on the Dokploy host, which other organizations share, so Dokploy logs in only to the registry hosts its images name. A Dockerfile FROM or an include file that pulls from ghcr.io may lack a login. Name that image in a service, or deploy on a remote server.' >> '${logPath}'`,
		]);
	});

	it("on a remote server of a multi-organization panel, logs in to every host", async () => {
		useRegistries([gitlab, ghcr], [{ id: "org-1" }, { id: "org-2" }]);
		remoteExec.mockResolvedValue({ stdout: "", stderr: "" });

		await loginOrganizationRegistries("org-1", "server-1", logPath, [
			"registry.gitlab.com/acme/web",
		]);

		expect(remoteExec.mock.calls.map((call) => call[3])).toEqual([
			"glpat-secret",
			"ghp-secret",
		]);
	});

	it("logs in to every host when no service has an image", async () => {
		useRegistries([gitlab, ghcr] as never);

		await loginOrganizationRegistries("org-1", null, logPath, []);

		expect(loggedInRegistries()).toEqual(["glpat-secret", "ghp-secret"]);
	});

	it("uses the newest account on a shared host no image names and says so", async () => {
		const older = registry("Old", "ghcr.io", "old", "2026-01-01T00:00:00.000Z");
		const newer = registry("New", "ghcr.io", "new", "2026-02-01T00:00:00.000Z");
		useRegistries([older, newer] as never);

		await loginOrganizationRegistries("org-1", null, logPath, ["postgres:16"]);

		expect(loggedInRegistries()).toEqual(["new"]);
		expect(deployLog()).toEqual([
			`echo '⚠️ Registries "New", "Old" share ghcr.io. Docker keeps one login per host, so ghcr.io now uses "New" (no image of this compose names ghcr.io, so it is the newest registry that logs in). Give each registry an image prefix to pick the account per image.' >> '${logPath}'`,
		]);
	});

	it("matches hosts written with a scheme or a Docker Hub alias", async () => {
		useRegistries([
			registry("Hub", "https://index.docker.io/v1/", "hub"),
			registry("Harbor", "https://harbor.example.com:8443/", "harbor"),
		] as never);

		await loginOrganizationRegistries("org-1", null, logPath, [
			"docker.io/acme/app",
			"harbor.example.com:8443/team/app@sha256:abc",
		]);

		expect(loggedInRegistries()).toEqual(["hub", "harbor"]);
	});

	it("uses the newest of two matching accounts once and says so in the log", async () => {
		const older = registry("Old", "ghcr.io", "old", "2026-01-01T00:00:00.000Z");
		const newer = registry("New", "ghcr.io", "new", "2026-02-01T00:00:00.000Z");
		useRegistries([older, newer] as never);

		await loginOrganizationRegistries("org-1", null, logPath, [ghcrImage]);

		expect(loggedInRegistries()).toEqual(["new"]);
		expect(deployLog()).toEqual([
			`echo '⚠️ Registries "New", "Old" share ghcr.io. Docker keeps one login per host, so ghcr.io now uses "New" (it fits the most images of this compose, image prefix first, then it is the newest). Give each registry an image prefix to pick the account per image.' >> '${logPath}'`,
		]);
	});

	it("prefers the account that fits more images when images need different ones", async () => {
		useRegistries([userA, userB] as never);

		await loginOrganizationRegistries("org-1", null, logPath, [
			"ghcr.io/user-a/web",
			"ghcr.io/user-a/worker",
			"ghcr.io/user-b/api",
		]);

		expect(loggedInRegistries()).toEqual(["pass-a"]);
		expect(deployLog()[0]).toContain('ghcr.io now uses "A"');
	});

	it("falls back to the next matching account when the first login fails", async () => {
		const older = registry("Old", "ghcr.io", "old", "2026-01-01T00:00:00.000Z");
		const newer = registry("New", "ghcr.io", "new", "2026-02-01T00:00:00.000Z");
		useRegistries([older, newer] as never);
		localExecFile.mockRejectedValueOnce(new Error("unauthorized"));

		await loginOrganizationRegistries("org-1", null, logPath, [ghcrImage]);

		expect(loggedInRegistries()).toEqual(["new", "old"]);
		expect(deployLog()[1]).toContain('ghcr.io now uses "Old"');
	});
});

describe("getComposeImages", () => {
	it("resolves variables the way Compose does", () => {
		const images = getComposeImages(
			{
				services: {
					web: { image: "${REGISTRY}/acme/web:${TAG:-latest}" },
					api: { image: "$REGISTRY/acme/api" },
					db: { image: "${DB_IMAGE-postgres:16}" },
					built: { build: "." },
				},
			},
			{ REGISTRY: "ghcr.io", TAG: "" },
		);

		expect(images).toEqual([
			"ghcr.io/acme/web:latest",
			"ghcr.io/acme/api",
			"postgres:16",
		]);
	});

	it("keeps an escaped dollar and empties unset variables", () => {
		expect(interpolateComposeValue("a$$b${MISSING}c", {})).toBe("a$bc");
	});

	it("resolves a variable inside a default", () => {
		expect(
			interpolateComposeValue("${IMAGE:-${REGISTRY:-ghcr.io}/acme/api}:1", {
				REGISTRY: "registry.gitlab.com",
			}),
		).toBe("registry.gitlab.com/acme/api:1");
		expect(
			interpolateComposeValue("${IMAGE:-${REGISTRY:-ghcr.io}/acme/api}", {}),
		).toBe("ghcr.io/acme/api");
		expect(
			interpolateComposeValue("${IMAGE-${REGISTRY}/x}", { IMAGE: "set" }),
		).toBe("set");
	});
});
