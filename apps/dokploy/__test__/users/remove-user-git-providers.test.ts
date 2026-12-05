import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
	const calls: string[] = [];
	const owners: Record<string, string | undefined> = {};
	const tx = {
		query: {
			gitProvider: {
				findMany: vi.fn(async () => [
					{ organizationId: "org-shared" },
					{ organizationId: "org-shared" },
					{ organizationId: "org-own" },
				]),
			},
			member: { findFirst: vi.fn() },
			user: {
				findFirst: vi.fn(async () => ({ id: "user-1", email: "a@b.c" })),
			},
			organization: { findMany: vi.fn(async () => []) },
		},
		update: vi.fn(() => ({
			set: (values: { userId?: string }) => ({
				where: async () => {
					if (values.userId) calls.push(`reassign:${values.userId}`);
				},
			}),
		})),
		delete: vi.fn(() => ({
			where: async () => {
				calls.push("delete");
			},
		})),
	};
	return { calls, owners, tx };
});

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: { organization: { findMany: vi.fn(async () => []) } },
		transaction: async (run: (tx: unknown) => unknown) => run(mocks.tx),
	},
}));
vi.mock("@dokploy/server/services/organization", () => ({
	removeVectorAgents: vi.fn(),
}));

const { removeUserById } = await import("@dokploy/server/services/admin");
const { deleteUserAccountData } = await import(
	"@dokploy/server/services/account-deletion"
);

beforeEach(() => {
	mocks.calls.length = 0;
	mocks.owners["org-shared"] = "owner-1";
	mocks.owners["org-own"] = "user-1";
	const organizations = ["org-shared", "org-own"];
	mocks.tx.query.member.findFirst.mockImplementation(async () => {
		const organizationId = organizations.shift() ?? "";
		const userId = mocks.owners[organizationId];
		return userId ? { userId } : undefined;
	});
});

describe("removing a user keeps their git providers", () => {
	it("reassigns providers to the organization owner before removeUserById deletes the user", async () => {
		await removeUserById("user-1");

		expect(mocks.calls).toEqual(["reassign:owner-1", "delete"]);
	});

	it("reassigns providers to the organization owner before deleteUserAccountData deletes the user", async () => {
		await deleteUserAccountData("user-1");

		expect(mocks.calls).not.toContain("reassign:user-1");
		expect(mocks.calls.slice(-2)).toEqual(["reassign:owner-1", "delete"]);
	});
});
