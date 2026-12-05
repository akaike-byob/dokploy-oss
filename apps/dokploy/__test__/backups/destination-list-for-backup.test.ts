import { beforeEach, describe, expect, it, vi } from "vitest";

const caller = vi.hoisted(() => ({
	role: "member",
	customPermission: {} as Record<string, string[]>,
}));

const storedDestination = {
	destinationId: "dest-1",
	name: "Offsite",
	provider: "AWS",
	accessKey: "AKIA-SECRET",
	secretAccessKey: "very-secret",
	bucket: "bucket",
	region: "us-east-1",
	endpoint: "https://s3.amazonaws.com",
	additionalFlags: [],
	organizationId: "org-1",
	encryptionEnabled: true,
	encryptionKey: "enc-key",
	createdAt: new Date(0),
};

// Honours `columns` the way drizzle does, so the test sees what the query loads.
const findManyDestinations = vi.fn(
	async (query?: { columns?: Record<string, boolean> }) => {
		const columns = query?.columns;
		if (!columns) return [storedDestination];
		return [
			Object.fromEntries(
				Object.entries(storedDestination).filter(([key]) => columns[key]),
			),
		];
	},
);

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			member: {
				findFirst: vi.fn(async () => ({
					id: "member-1",
					role: caller.role,
					userId: "user-1",
					organizationId: "org-1",
					accessedProjects: [],
					accessedServices: [],
					accessedEnvironments: [],
					user: { id: "user-1", email: "member@example.com" },
				})),
				findMany: vi.fn(async () => []),
			},
			organizationRole: {
				findFirst: vi.fn(async () => undefined),
				findMany: vi.fn(async () => [
					{ permission: JSON.stringify(caller.customPermission) },
				]),
			},
			destinations: {
				findMany: (query?: { columns?: Record<string, boolean> }) =>
					findManyDestinations(query),
			},
		},
	},
}));

vi.mock("@dokploy/server/services/proprietary/license-key", () => ({
	hasValidLicense: vi.fn(async () => true),
}));
vi.mock("@dokploy/server/services/sensitive-action", () => ({
	isSensitiveActionAllowed: vi.fn(async () => true),
	SENSITIVE_VERIFICATION_REQUIRED: "SENSITIVE_VERIFICATION_REQUIRED",
}));
vi.mock("@dokploy/server/lib/auth", () => ({ validateRequest: vi.fn() }));
vi.mock("@dokploy/server", () => ({
	IS_CLOUD: false,
	assertServerAccess: vi.fn(),
	createDestination: vi.fn(),
	execAsync: vi.fn(),
	execAsyncRemote: vi.fn(),
	findDestinationById: vi.fn(),
	removeDestinationById: vi.fn(),
	updateDestinationById: vi.fn(),
}));
vi.mock("@/server/api/utils/audit", () => ({
	audit: vi.fn(async () => undefined),
}));

const { destinationRouter } = await import("@/server/api/routers/destination");

const member = destinationRouter.createCaller({
	session: { activeOrganizationId: "org-1" },
	user: { id: "user-1", role: "member" },
} as never);

describe("destination.listForBackup", () => {
	beforeEach(() => {
		caller.role = "member";
		caller.customPermission = {};
	});

	it("lets a member with backup:create list destinations", async () => {
		const destinations = await member.listForBackup();

		expect(destinations).toEqual([
			{
				destinationId: "dest-1",
				name: "Offsite",
				provider: "AWS",
				encryptionEnabled: true,
			},
		]);
	});

	it("returns no credential or connection field", async () => {
		const [destination] = await member.listForBackup();

		for (const field of [
			"accessKey",
			"secretAccessKey",
			"encryptionKey",
			"bucket",
			"endpoint",
			"region",
		]) {
			expect(destination).not.toHaveProperty(field);
		}
	});

	it("keeps destination.all closed to members", async () => {
		await expect(member.all()).rejects.toMatchObject({
			code: "UNAUTHORIZED",
		});
	});

	it.each([
		["destination:read", { destination: ["read"] }],
		["backup:create", { backup: ["create"] }],
		["backup:restore", { backup: ["restore"] }],
		["volumeBackup:create", { volumeBackup: ["create"] }],
		["volumeBackup:restore", { volumeBackup: ["restore"] }],
	])("lets a custom role with only %s list destinations", async (_, grant) => {
		caller.role = "picker";
		caller.customPermission = grant;

		const [destination] = await member.listForBackup();

		expect(destination).toEqual({
			destinationId: "dest-1",
			name: "Offsite",
			provider: "AWS",
			encryptionEnabled: true,
		});
	});

	it("refuses a custom role with no destination or backup grant", async () => {
		caller.role = "picker";
		caller.customPermission = { backup: ["read"], volumeBackup: ["read"] };

		await expect(member.listForBackup()).rejects.toMatchObject({
			code: "UNAUTHORIZED",
		});
	});
});
