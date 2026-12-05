import { initializeTraefikService } from "@dokploy/server/setup/traefik-setup";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	getRemoteDocker: vi.fn(),
	createService: vi.fn(),
	update: vi.fn(),
	inspect: vi.fn(),
}));

vi.mock("@dokploy/server/db", () => ({ db: {} }));

vi.mock("@dokploy/server/utils/servers/remote-docker", () => ({
	getRemoteDocker: mocks.getRemoteDocker,
}));

const rotatedLog = {
	Name: "json-file",
	Options: { "max-size": "50m", "max-file": "3" },
};

describe("initializeTraefikService log rotation (#6208)", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.spyOn(console, "log").mockImplementation(() => {});
		mocks.getRemoteDocker.mockResolvedValue({
			getService: () => ({ inspect: mocks.inspect, update: mocks.update }),
			createService: mocks.createService,
		});
	});

	it("creates the service with a rotated log", async () => {
		mocks.inspect.mockRejectedValue(new Error("no such service"));

		await initializeTraefikService({});

		expect(mocks.createService).toHaveBeenCalledWith(
			expect.objectContaining({
				TaskTemplate: expect.objectContaining({ LogDriver: rotatedLog }),
			}),
		);
	});

	it("adds the rotated log when it updates an existing service", async () => {
		mocks.inspect.mockResolvedValue({
			Version: { Index: 7 },
			Spec: { TaskTemplate: { ForceUpdate: 1 } },
		});

		await initializeTraefikService({});

		expect(mocks.update).toHaveBeenCalledWith(
			expect.objectContaining({
				TaskTemplate: expect.objectContaining({ LogDriver: rotatedLog }),
			}),
		);
	});
});
