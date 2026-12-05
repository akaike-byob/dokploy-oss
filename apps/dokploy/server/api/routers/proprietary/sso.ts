import { db } from "@dokploy/server/db";
import {
	account,
	RESERVED_SSO_PROVIDER_IDS,
	socialAuthCredentialsSchema,
	ssoProvider,
} from "@dokploy/server/db/schema";
import { auth } from "@dokploy/server/lib/auth";
import {
	isInstanceOwnerCoveredBySSO,
	isProviderRegisteredByOwner,
} from "@dokploy/server/lib/sso-email-domain";
import {
	hasSsoProvider,
	isSsoEnforced,
} from "@dokploy/server/services/proprietary/sso";
import {
	isSocialProviderConfigured,
	removeSocialAuthCredentials,
	saveSocialAuthCredentials,
	socialAuthClientId,
} from "@dokploy/server/services/social-auth";
import { updateWebServerSettings } from "@dokploy/server/services/web-server-settings";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
	createTRPCRouter,
	instanceOwnerProcedure,
	protectedProcedure,
	publicProcedure,
	requireInstanceSensitiveVerification,
} from "../../trpc";

const oidcProviderInput = z.object({
	providerId: z
		.string()
		.min(1)
		.regex(
			/^[a-z0-9-]+$/,
			"Use lowercase letters, numbers and hyphens: it appears in the callback URL",
		)
		.refine((providerId) => !RESERVED_SSO_PROVIDER_IDS.includes(providerId), {
			message: `A provider id cannot be ${RESERVED_SSO_PROVIDER_IDS.join(", ")}`,
		}),
	issuer: z.string().url(),
	domain: z
		.string()
		.min(1)
		.describe("Email domain routed to this provider, e.g. akaike.ai"),
	clientId: z.string().min(1),
	clientSecret: z.string().min(1),
	discoveryEndpoint: z.string().url().optional(),
	scopes: z.array(z.string()).optional(),
});

const signInAdminProcedure = protectedProcedure.use(({ ctx, next }) => {
	if (ctx.user.role !== "owner" && ctx.user.role !== "admin") {
		throw new TRPCError({
			code: "FORBIDDEN",
			message: "Only an owner or admin can manage sign-in providers",
		});
	}
	return next();
});

export const ssoRouter = createTRPCRouter({
	/** Whether the login page should offer the SSO route at all. */
	showSignInWithSSO: publicProcedure.query(async () => {
		const provider = await db.query.ssoProvider.findFirst({
			columns: { id: true },
		});
		return Boolean(provider);
	}),

	/**
	 * The providers the login page offers, so signing in is one click rather than typing an
	 * address to be routed by its domain. Only the provider id is exposed: it already appears
	 * in the callback URL registered with the identity provider, whereas the issuer, the email
	 * domain and the organization it belongs to are not public.
	 */
	signInOptions: publicProcedure.query(() =>
		db.query.ssoProvider.findMany({
			columns: { providerId: true },
			orderBy: ssoProvider.createdAt,
		}),
	),

	/**
	 * Every provider on the instance, for the owner who manages them. Rows an organization admin
	 * registered are listed too, flagged, so the owner can remove them: sign-in refuses them.
	 */
	all: instanceOwnerProcedure.query(async ({ ctx }) => {
		const providers = await db.query.ssoProvider.findMany({
			columns: {
				id: true,
				providerId: true,
				issuer: true,
				domain: true,
				userId: true,
				createdAt: true,
			},
			orderBy: ssoProvider.createdAt,
		});
		return providers.map(({ userId, ...provider }) => ({
			...provider,
			isRegisteredByOwner: isProviderRegisteredByOwner({ userId }, ctx.user.id),
		}));
	}),

	// Every SSO provider is trusted to link accounts by email, so registering one is an
	// instance-wide grant rather than an organization setting.
	create: instanceOwnerProcedure
		.use(requireInstanceSensitiveVerification)
		.input(oidcProviderInput)
		.mutation(async ({ ctx, input }) => {
			const isFirstProvider = !(await hasSsoProvider());

			try {
				await auth.registerSSOProvider({
					body: {
						providerId: input.providerId,
						issuer: input.issuer,
						domain: input.domain,
						organizationId: ctx.session.activeOrganizationId,
						oidcConfig: {
							clientId: input.clientId,
							clientSecret: input.clientSecret,
							discoveryEndpoint: input.discoveryEndpoint,
							scopes: input.scopes ?? ["openid", "email", "profile"],
							pkce: true,
						},
					},
					headers: new Headers({
						cookie: ctx.req.headers.cookie || "",
					}),
				});
			} catch (error) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message:
						error instanceof Error
							? error.message
							: "Could not register the SSO provider",
				});
			}

			// Registering tests no login, so a flag left over from an earlier provider must not start
			// blocking every password sign-in at this moment.
			if (isFirstProvider) {
				await updateWebServerSettings({ enforceSSO: false });
			}

			return { providerId: input.providerId };
		}),

	remove: instanceOwnerProcedure
		.use(requireInstanceSensitiveVerification)
		.input(z.object({ providerId: z.string().min(1) }))
		.mutation(async ({ input }) => {
			// Under Enforce SSO only the owner can turn it off, and only through an SSO sign-in. A
			// panel already left without such a provider can still shed the others.
			if (
				(await isSsoEnforced()) &&
				(await isInstanceOwnerCoveredBySSO()) &&
				!(await isInstanceOwnerCoveredBySSO({
					withoutProviderId: input.providerId,
				}))
			) {
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message:
						"Turn off Enforce SSO before removing the provider you sign in with",
				});
			}

			// Any organization's row: the owner is the only one who can register or remove one.
			const removedProviders = await db
				.delete(ssoProvider)
				.where(eq(ssoProvider.providerId, input.providerId))
				.returning({ providerId: ssoProvider.providerId });

			// A later provider registered under this id would otherwise sign in to these accounts.
			if (removedProviders.length > 0) {
				await db
					.delete(account)
					.where(eq(account.providerId, input.providerId));
			}

			if (!(await hasSsoProvider())) {
				await updateWebServerSettings({ enforceSSO: false });
			}

			return { removed: input.providerId };
		}),

	/**
	 * Whether the panel is configured to offer "Continue with Google", from either an OAuth
	 * client registered below or one supplied through the environment. Only the answer is
	 * public: the login page uses it to decide whether to render the button.
	 */
	isGoogleEnabled: publicProcedure.query(() =>
		isSocialProviderConfigured("google"),
	),

	isGithubEnabled: publicProcedure.query(() =>
		isSocialProviderConfigured("github"),
	),

	/**
	 * The OAuth client the panel authenticates Google sign-in with, and where it came from.
	 * The client secret is never returned: it is write-only from here on.
	 */
	googleClient: signInAdminProcedure.query(() => socialAuthClientId("google")),

	// The Google client serves every organization's sign-in, so replacing it is instance-wide.
	saveGoogleClient: instanceOwnerProcedure
		.use(requireInstanceSensitiveVerification)
		.input(socialAuthCredentialsSchema.omit({ providerId: true }))
		.mutation(async ({ input }) => {
			await saveSocialAuthCredentials({ providerId: "google", ...input });
			return { providerId: "google" as const };
		}),

	removeGoogleClient: instanceOwnerProcedure
		.use(requireInstanceSensitiveVerification)
		.mutation(async () => {
			await removeSocialAuthCredentials("google");
			return { providerId: "google" as const };
		}),
});
