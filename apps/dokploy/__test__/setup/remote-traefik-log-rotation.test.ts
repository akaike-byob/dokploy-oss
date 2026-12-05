import { execFileSync, execSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createTraefikInstance } from "@dokploy/server";
import { describe, expect, it } from "vitest";

const resolveBin = (name: string) =>
	execSync(`command -v ${name}`, { encoding: "utf8" }).trim();

// Runs the generated script against a fake docker that has no Traefik yet and records each call.
const runWithFakeDocker = () => {
	const dir = mkdtempSync(path.join(tmpdir(), "dokploy-remote-traefik-"));
	const callsFile = path.join(dir, "calls");
	writeFileSync(
		path.join(dir, "docker"),
		[
			"#!/bin/sh",
			`for arg in "$@"; do printf '%s\\n' "$arg" >> ${callsFile}; done`,
			`echo "---" >> ${callsFile}`,
			'if [ "$1" = "inspect" ] || [ "$2" = "inspect" ]; then exit 1; fi',
			"exit 0",
		].join("\n"),
	);
	chmodSync(path.join(dir, "docker"), 0o755);
	writeFileSync(path.join(dir, "sleep"), "#!/bin/sh\nexit 0\n");
	chmodSync(path.join(dir, "sleep"), 0o755);

	execFileSync(
		resolveBin("bash"),
		["-c", `SUDO_CMD=\n${createTraefikInstance()}`],
		{
			encoding: "utf8",
			env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
		},
	);

	return readFileSync(callsFile, "utf8")
		.split("---\n")
		.map((call) => call.split("\n").filter(Boolean))
		.filter((args) => args.length > 0);
};

describe("createTraefikInstance", () => {
	it("caps the remote Traefik container log like the local one", () => {
		const runCall = runWithFakeDocker().find((args) => args[0] === "run");

		expect(runCall).toBeDefined();
		const args = runCall ?? [];
		expect(args).toContain("dokploy-traefik");
		expect(args[args.indexOf("--log-driver") + 1]).toBe("json-file");
		const logOpts = args.filter((_, index) => args[index - 1] === "--log-opt");
		expect(logOpts).toEqual(["max-size=50m", "max-file=3"]);
	});
});
