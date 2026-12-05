import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Container } from "@dokploy/server";
import {
	getHostSystemStats,
	recordAdvancedStats,
} from "@dokploy/server/monitoring/utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { monitoringPath, constructorConfigs } = vi.hoisted(() => ({
	monitoringPath: { value: "" },
	constructorConfigs: [] as unknown[],
}));

vi.mock("@dokploy/server/constants", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("@dokploy/server/constants")>();
	return {
		...actual,
		paths: (...args: Parameters<typeof actual.paths>) => ({
			...actual.paths(...args),
			MONITORING_PATH: monitoringPath.value,
		}),
	};
});

vi.mock("node-os-utils", () => ({
	OSUtils: class {
		constructor(config?: unknown) {
			constructorConfigs.push(config);
		}
		cpu = { usage: async () => ({ success: true, data: 12.5 }) };
		memory = { info: async () => ({ success: false }) };
		network = { overview: async () => ({ success: false }) };
		disk = {
			stats: async () => ({ success: false }),
			usageByMountPoint: async () => ({ success: false }),
		};
	},
}));

const sample: Container = {
	BlockIO: "1MB / 2MB",
	CPUPerc: "1.25%",
	Container: "dokploy",
	ID: "dokploy",
	MemPerc: "18.75%",
	MemUsage: "12MiB / 64MiB",
	Name: "dokploy",
	NetIO: "1MB / 2MB",
};

describe("host monitoring OSUtils instance", () => {
	beforeEach(async () => {
		monitoringPath.value = await mkdtemp(join(tmpdir(), "dokploy-osutils-"));
	});

	afterEach(async () => {
		await rm(monitoringPath.value, { recursive: true, force: true });
	});

	it("reuses one OSUtils instance across monitoring ticks", async () => {
		for (let tick = 0; tick < 3; tick++) {
			const stats = await getHostSystemStats();
			await recordAdvancedStats(stats, "dokploy");
		}

		expect(constructorConfigs).toHaveLength(1);
	});

	it("turns off the library cache so each tick reads fresh values", async () => {
		await getHostSystemStats();

		expect(constructorConfigs[0]).toMatchObject({ cacheEnabled: false });
	});
});
