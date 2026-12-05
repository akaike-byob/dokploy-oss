import { handleOAuthUserInfo } from "better-auth/oauth2";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ ownerMember: undefined as unknown }));

vi.mock("@dokploy/server/db", () => ({
	db: {
		query: {
			ssoProvider: { findMany: vi.fn(async () => []) },
			member: { findFirst: vi.fn(async () => state.ownerMember) },
		},
	},
}));

await import("@dokploy/server/lib/auth");

type AuthOptions = {
	account: {
		accountLinking: { trustedProviders: () => Promise<string[]> };
	};
	databaseHooks: {
		user: {
			create: { before: (user: never, context: unknown) => Promise<unknown> };
		};
	};
	plugins: { id: string; options?: Record<string, unknown> }[];
};
const { options } = (
	globalThis as unknown as { betterAuthInstance: { options: AuthOptions } }
).betterAuthInstance;

type LocalUser = { id: string; email: string; emailVerified: boolean };

/**
 * Runs better-auth's own linking decision with the panel's auth options, against one existing
 * local account and no account linked to the incoming identity yet.
 */
const signInWith = async (
	providerId: "google" | "github",
	identity: { email: string; emailVerified: boolean },
	local: LocalUser,
) => {
	const linkAccount = vi.fn(async () => ({}));
	const ctx = {
		context: {
			options,
			trustedProviders: await options.account.accountLinking.trustedProviders(),
			logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
			internalAdapter: {
				findOAuthUser: vi.fn(async () => ({ user: local, accounts: [] })),
				linkAccount,
				updateUser: vi.fn(async () => local),
				createSession: vi.fn(async () => ({ id: "session-1" })),
			},
		},
	};
	const result = await handleOAuthUserInfo(
		ctx as never,
		{
			userInfo: { id: "provider-subject", name: "", ...identity },
			account: { providerId, accountId: "provider-subject" },
			callbackURL: "/",
		} as never,
	);
	return { error: result.error, linked: linkAccount.mock.calls.length > 0 };
};

const newHire = "newhire@akaike.ai";

beforeEach(() => {
	state.ownerMember = { role: "owner" };
});

describe("linking a social identity to an existing account", () => {
	it("refuses an account whose email was set without proof", async () => {
		await expect(
			signInWith(
				"google",
				{ email: newHire, emailVerified: true },
				{ id: "member-1", email: newHire, emailVerified: false },
			),
		).resolves.toEqual({ error: "account not linked", linked: false });
	});

	it("refuses an address the provider did not verify, GitHub included", async () => {
		await expect(
			signInWith(
				"github",
				{ email: "owner@akaike.ai", emailVerified: false },
				{ id: "owner-1", email: "owner@akaike.ai", emailVerified: true },
			),
		).resolves.toEqual({ error: "account not linked", linked: false });
	});

	it("links Google to an account whose email is verified", async () => {
		await expect(
			signInWith(
				"google",
				{ email: "owner@akaike.ai", emailVerified: true },
				{ id: "owner-1", email: "owner@akaike.ai", emailVerified: true },
			),
		).resolves.toEqual({ error: null, linked: true });
	});
});

describe("self-hosted sign-up", () => {
	it("counts the first owner's email as verified", async () => {
		state.ownerMember = undefined;

		await expect(
			options.databaseHooks.user.create.before(
				{ email: "owner@akaike.ai" } as never,
				{ path: "/sign-up/email", request: new Request("http://panel") },
			),
		).resolves.toEqual({ data: { emailVerified: true } });
	});
});

describe("SSO organization provisioning", () => {
	it("does not join a Google sign-in to an SSO provider's organization by email suffix", async () => {
		const sso = options.plugins.find(
			(plugin) => plugin.id === "sso",
		) as unknown as {
			hooks: { after: { handler: (ctx: unknown) => Promise<unknown> }[] };
		};
		const createMember = vi.fn(async () => ({}));

		await sso.hooks.after[0]?.handler({
			path: "/callback/google",
			context: {
				newSession: { user: { id: "member-1", email: newHire } },
				hasPlugin: () => true,
				adapter: {
					findOne: vi.fn(async ({ model }: { model: string }) =>
						model === "ssoProvider"
							? { organizationId: "org-akaike", domain: "akaike.ai" }
							: null,
					),
					findMany: vi.fn(async () => []),
					create: createMember,
				},
			},
		});

		expect(createMember).not.toHaveBeenCalled();
	});
});
