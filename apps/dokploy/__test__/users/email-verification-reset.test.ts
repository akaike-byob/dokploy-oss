import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	currentEmail: "member@akaike.ai",
	userUpdates: [] as Record<string, unknown>[],
	userInserts: [] as Record<string, unknown>[],
}));

const written = () =>
	Object.assign(Promise.resolve(), {
		returning: async () => [{ id: "user-1", email: state.currentEmail }],
	});

vi.mock("@dokploy/server/db", async () => {
	const { user } = await import("@dokploy/server/db/schema");
	const db = {
		query: {
			user: {
				findFirst: vi.fn(
					async (): Promise<{ email: string } | undefined> => ({
						email: state.currentEmail,
					}),
				),
			},
			invitation: { findFirst: vi.fn(async () => undefined) },
		},
		update: (table: unknown) => ({
			set: (values: Record<string, unknown>) => {
				if (table === user) state.userUpdates.push(values);
				return { where: written };
			},
		}),
		insert: (table: unknown) => ({
			values: (values: Record<string, unknown>) => {
				if (table === user) state.userInserts.push(values);
				return written();
			},
		}),
		transaction: async (fn: (tx: unknown) => unknown) => fn(db),
	};
	return { db };
});

vi.mock("@dokploy/server/lib/auth", () => ({ auth: {} }));

const { createOrganizationUserWithCredentials, updateUser } = await import(
	"@dokploy/server/services/user"
);

beforeEach(() => {
	state.currentEmail = "member@akaike.ai";
	state.userUpdates = [];
	state.userInserts = [];
});

describe("a self-hosted email set without proof is unverified", () => {
	it("when a user changes their own email", async () => {
		await updateUser("user-1", { email: "newhire@akaike.ai" });

		expect(state.userUpdates).toEqual([
			{ email: "newhire@akaike.ai", emailVerified: false },
		]);
	});

	it("but not when the email is unchanged", async () => {
		await updateUser("user-1", {
			email: "member@akaike.ai",
			firstName: "Member",
		});

		expect(state.userUpdates).toEqual([
			{ email: "member@akaike.ai", firstName: "Member" },
		]);
	});

	it("when an admin creates a user with credentials", async () => {
		const { db } = await import("@dokploy/server/db");
		vi.mocked(db.query.user.findFirst).mockResolvedValueOnce(undefined);

		await createOrganizationUserWithCredentials({
			organizationId: "org-1",
			email: "NewHire@akaike.ai",
			password: "Str0ng!Password",
			role: "member",
		});

		expect(state.userInserts).toEqual([
			expect.objectContaining({
				email: "newhire@akaike.ai",
				emailVerified: false,
			}),
		]);
	});
});
