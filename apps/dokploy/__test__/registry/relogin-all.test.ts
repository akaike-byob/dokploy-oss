import { execPath } from "node:process";
import { registry } from "@dokploy/server/db/schema";
import { asc } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	findMany: vi.fn(),
	execFile: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({
	db: { query: { registry: { findMany: mocks.findMany } } },
}));
vi.mock("@dokploy/server/constants", () => ({ IS_CLOUD: false }));
vi.mock("@dokploy/server/utils/process/execAsync", () => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	execFileAsync: mocks.execFile,
}));

import { reloginAllRegistries } from "@dokploy/server/services/registry";

const stored = (
	registryName: string,
	registryUrl: string,
	password: string,
	createdAt: string,
) => ({
	registryId: registryName,
	registryName,
	registryUrl,
	username: `${registryName}-user`,
	password,
	createdAt,
});

describe("reloginAllRegistries", () => {
	beforeEach(() => vi.clearAllMocks());

	it("logs in to each stored registry and tolerates failures", async () => {
		mocks.findMany.mockResolvedValue([
			stored("a", "ghcr.io", "p1", "2026-01-01T00:00:00.000Z"),
			stored("b", "", "p2", "2026-02-01T00:00:00.000Z"),
		]);
		mocks.execFile
			.mockRejectedValueOnce(new Error("denied p1"))
			.mockResolvedValueOnce(undefined);
		const logs: string[] = [];
		const result = await reloginAllRegistries((l) => logs.push(l));
		expect(result).toEqual({ succeeded: 1, failed: 1 });
		expect(mocks.execFile).toHaveBeenCalledWith(
			"docker",
			["login", "ghcr.io", "--username", "a-user", "--password-stdin"],
			{ input: "p1", timeoutMs: 30_000 },
		);
		expect(logs).toContain(
			"Warning: Could not log in to registry a: denied ***",
		);
		expect(mocks.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				orderBy: [asc(registry.createdAt), asc(registry.registryId)],
			}),
		);
	});

	it("logs in once per host with the newest account and warns about the others", async () => {
		mocks.findMany.mockResolvedValue([
			stored("first", "", "p1", "2026-01-01T00:00:00.000Z"),
			stored("second", "docker.io", "p2", "2026-02-01T00:00:00.000Z"),
		]);
		mocks.execFile.mockResolvedValue(undefined);
		const emit = vi.fn();

		await expect(reloginAllRegistries(emit)).resolves.toEqual({
			succeeded: 1,
			failed: 0,
		});
		expect(mocks.execFile).toHaveBeenCalledTimes(1);
		expect(emit.mock.calls.map(([message]) => message)).toEqual([
			"Logged in to registry second",
			'Warning: Registries "second", "first" share docker.io. Docker keeps one login per host, so docker.io now uses "second" (it is the newest registry that logs in). Give each registry an image prefix to pick the account per image.',
		]);
	});

	it("falls back to the older account when the newest one fails", async () => {
		mocks.findMany.mockResolvedValue([
			stored("first", "ghcr.io", "p1", "2026-01-01T00:00:00.000Z"),
			stored("second", "https://ghcr.io/", "p2", "2026-02-01T00:00:00.000Z"),
		]);
		mocks.execFile
			.mockRejectedValueOnce(new Error("Command timed out after 30000 ms"))
			.mockResolvedValueOnce(undefined);
		const emit = vi.fn();

		await expect(reloginAllRegistries(emit)).resolves.toEqual({
			succeeded: 1,
			failed: 1,
		});
		expect(emit.mock.calls.map(([message]) => message)).toEqual([
			"Warning: Could not log in to registry second: Command timed out after 30000 ms",
			"Logged in to registry first",
			'Warning: Registries "second", "first" share ghcr.io. Docker keeps one login per host, so ghcr.io now uses "first" (it is the newest registry that logs in). Give each registry an image prefix to pick the account per image.',
		]);
	});
});

it("terminates a stalled local process after the configured timeout", async () => {
	const { execFileAsync } = await vi.importActual<
		typeof import("@dokploy/server/utils/process/execAsync")
	>("@dokploy/server/utils/process/execAsync");

	await expect(
		execFileAsync(execPath, ["-e", "setInterval(() => {}, 1000)"], {
			timeoutMs: 100,
		}),
	).rejects.toThrow("Command timed out after 100 ms");
});
