import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
}));

vi.mock("@dokploy/server/utils/process/execAsync", async (importOriginal) => {
	const actual =
		await importOriginal<
			typeof import("@dokploy/server/utils/process/execAsync")
		>();
	return {
		...actual,
		execAsync: mocks.execAsync,
		execAsyncRemote: mocks.execAsyncRemote,
	};
});

const dfOutput = {
	stdout: `${JSON.stringify({
		Type: "Images",
		TotalCount: "3",
		Active: "2",
		Size: "1GB",
		Reclaimable: "100MB",
	})}\n`,
	stderr: "",
};

const dfWithSize = (size: string) => ({
	stdout: `${JSON.stringify({
		Type: "Images",
		TotalCount: "3",
		Active: "2",
		Size: size,
		Reclaimable: "0B",
	})}\n`,
	stderr: "",
});

const FIVE_MINUTES_MS = 5 * 60 * 1000;

let getDockerDiskUsage: typeof import("@dokploy/server/utils/docker/utils").getDockerDiskUsage;

describe("getDockerDiskUsage", () => {
	beforeEach(async () => {
		// A fresh module per test drops the scan cache from the previous test.
		vi.resetModules();
		({ getDockerDiskUsage } = await import(
			"@dokploy/server/utils/docker/utils"
		));
		vi.useFakeTimers();
		mocks.execAsync.mockReset().mockResolvedValue(dfOutput);
		mocks.execAsyncRemote.mockReset().mockResolvedValue(dfOutput);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("runs one docker system df for concurrent and repeat page loads", async () => {
		const [first, second] = await Promise.all([
			getDockerDiskUsage(),
			getDockerDiskUsage(),
		]);
		const third = await getDockerDiskUsage();

		expect(mocks.execAsync).toHaveBeenCalledTimes(1);
		expect(first).toEqual(second);
		expect(third).toEqual(first);
		expect(first[0]?.sizeBytes).toBe(1024 ** 3);
	});

	it("scans again once the cached result is older than five minutes", async () => {
		await getDockerDiskUsage();
		vi.advanceTimersByTime(FIVE_MINUTES_MS + 1);
		await getDockerDiskUsage();

		expect(mocks.execAsync).toHaveBeenCalledTimes(2);
	});

	it("bounds the local scan with a timeout", async () => {
		await getDockerDiskUsage();

		expect(mocks.execAsync).toHaveBeenCalledWith(
			expect.stringContaining("docker system df"),
			expect.objectContaining({ timeout: expect.any(Number) }),
		);
	});

	it("bounds the remote scan with a timeout", async () => {
		await getDockerDiskUsage("server-1");

		expect(mocks.execAsyncRemote).toHaveBeenCalledWith(
			"server-1",
			expect.stringMatching(/^timeout \d+ docker system df/),
		);
	});

	it("does not cache a failed scan", async () => {
		mocks.execAsync.mockRejectedValueOnce(new Error("daemon stuck"));

		await expect(getDockerDiskUsage()).rejects.toThrow("daemon stuck");
		await getDockerDiskUsage();

		expect(mocks.execAsync).toHaveBeenCalledTimes(2);
	});

	it("lets a caller skip a finished scan", async () => {
		await getDockerDiskUsage();
		await getDockerDiskUsage(undefined, { maxAgeMs: 0 });

		expect(mocks.execAsync).toHaveBeenCalledTimes(2);
	});

	it("gives a fresh read numbers from after the call, not from a scan in flight", async () => {
		let finishPrePruneScan = () => {};
		mocks.execAsync
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						finishPrePruneScan = () => resolve(dfWithSize("5GB"));
					}),
			)
			.mockResolvedValueOnce(dfWithSize("1GB"));

		const pageLoad = getDockerDiskUsage();
		const afterPrune = getDockerDiskUsage(undefined, { maxAgeMs: 0 });
		finishPrePruneScan();

		expect((await pageLoad)[0]?.size).toBe("5GB");
		expect((await afterPrune)[0]?.size).toBe("1GB");
		expect(mocks.execAsync).toHaveBeenCalledTimes(2);
	});

	it("shares one queued scan between fresh reads that arrive during a scan", async () => {
		const pageLoad = getDockerDiskUsage();
		const fresh = Promise.all([
			getDockerDiskUsage(undefined, { maxAgeMs: 0 }),
			getDockerDiskUsage(undefined, { maxAgeMs: 0 }),
		]);
		await Promise.all([pageLoad, fresh]);

		expect(mocks.execAsync).toHaveBeenCalledTimes(2);
	});
});
