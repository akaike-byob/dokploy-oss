import { APIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { account, ssoProvider, user } from "../db/schema";
import { getInstanceOwnerId } from "../services/admin";

/**
 * An SSO provider vouches for the email addresses its identity provider asserts. Bounding each
 * provider to the email domain it was registered for keeps one identity provider from signing
 * in as an account it does not own, such as the instance owner's. Only providers the instance
 * owner registered sign anyone in: organization admins could register them before that rule.
 */

export const SSO_EMAIL_OUTSIDE_DOMAIN =
	"This SSO provider can only sign in accounts with an email address in its domain";

export const SSO_PROVIDER_NOT_REGISTERED_BY_OWNER =
	"This SSO provider was not registered by the instance owner, so it cannot sign anyone in. Ask the instance owner to remove it and register it again.";

export const SSO_PROVIDER_NOT_REGISTERED_BY_OWNER_CODE =
	"SSO_PROVIDER_NOT_REGISTERED_BY_OWNER";

/** Account provider ids better-auth already uses, so an SSO provider cannot share their accounts. */
export const RESERVED_SSO_PROVIDER_IDS = ["credential", "google", "github"];

/**
 * Whether `email` belongs to one of the comma-separated `domains`. The match is exact: a
 * provider registered for example.com does not vouch for addresses at sub.example.com, because
 * a subdomain's mailboxes can be run by a different party, and the owner can register another
 * provider for it.
 */
export const isEmailInProviderDomain = (email: string, domains: string) => {
	const at = email.lastIndexOf("@");
	if (at < 0) return false;
	const emailDomain = email
		.slice(at + 1)
		.trim()
		.toLowerCase();
	if (!emailDomain) return false;
	return domains
		.split(",")
		.map((domain) => domain.trim().toLowerCase())
		.includes(emailDomain);
};

export const isProviderRegisteredByOwner = (
	provider: { userId: string | null },
	instanceOwnerId: string | null,
) => !!provider.userId && provider.userId === instanceOwnerId;

/**
 * Whether an OIDC provider the instance owner registered covers the owner's own email, so the
 * owner can still sign in while password, passkey and social sign-in are refused. SAML rows do
 * not count: the panel only offers OIDC sign-in. The owner must already have an account linked to
 * the provider: an identity provider that sends no email_verified, or an owner whose email is
 * unverified, cannot link one implicitly, so a provider never used is no proof the owner gets in.
 */
export const isOwnerCoveredByOIDCProvider = (
	owner: { id: string; email: string },
	providers: {
		providerId: string;
		userId: string | null;
		domain: string;
		oidcConfig: string | null;
	}[],
	linkedProviderIds: string[],
) =>
	providers.some(
		(provider) =>
			provider.oidcConfig !== null &&
			isProviderRegisteredByOwner(provider, owner.id) &&
			linkedProviderIds.includes(provider.providerId) &&
			isEmailInProviderDomain(owner.email, provider.domain),
	);

export const OWNER_NOT_COVERED_BY_SSO =
	"Sign in once through an OIDC provider you registered for your own email domain, so your account is linked to it, before enforcing SSO. Otherwise you will not be able to sign in.";

/**
 * `withoutProviderId` asks whether the owner stays covered once that provider is removed, and
 * `ownerEmail` whether the owner stays covered under a new email address.
 */
export const isInstanceOwnerCoveredBySSO = async ({
	withoutProviderId,
	ownerEmail,
}: {
	withoutProviderId?: string;
	ownerEmail?: string;
} = {}) => {
	const ownerId = await getInstanceOwnerId();
	if (!ownerId) return false;
	const [owner, providers, linkedAccounts] = await Promise.all([
		db.query.user.findFirst({
			where: eq(user.id, ownerId),
			columns: { id: true, email: true },
		}),
		db.query.ssoProvider.findMany({
			columns: {
				providerId: true,
				userId: true,
				domain: true,
				oidcConfig: true,
			},
		}),
		db.query.account.findMany({
			where: eq(account.userId, ownerId),
			columns: { providerId: true },
		}),
	]);
	return (
		!!owner &&
		isOwnerCoveredByOIDCProvider(
			{ id: owner.id, email: ownerEmail ?? owner.email },
			providers.filter((provider) => provider.providerId !== withoutProviderId),
			linkedAccounts.map((linked) => linked.providerId),
		)
	);
};

export const OWNER_UNLINK_LOCKS_OUT =
	"Enforce SSO is on, and this is the only linked SSO account you can sign in with. Turn off Enforce SSO before unlinking it.";

/** Unlinking the account behind the owner's only SSO route would leave nobody able to sign in. */
export const assertUnlinkKeepsOwnerSignIn = async ({
	userId,
	providerId,
	isSSOEnforced,
}: {
	userId: string;
	providerId: string | undefined;
	isSSOEnforced: boolean;
}) => {
	if (!isSSOEnforced || !providerId) return;
	if (userId !== (await getInstanceOwnerId())) return;
	if (await isInstanceOwnerCoveredBySSO({ withoutProviderId: providerId })) {
		return;
	}
	throw new APIError("FORBIDDEN", { message: OWNER_UNLINK_LOCKS_OUT });
};

const reportedUntrustedProviders = new Set<string>();

/**
 * The OIDC callback turns an error that carries a code into a redirect to the login page with
 * that code and message, so the user learns why rather than seeing a bare 403.
 */
export const assertProviderRegisteredByOwner = async (provider: {
	providerId: string;
	userId: string | null;
}) => {
	if (isProviderRegisteredByOwner(provider, await getInstanceOwnerId())) {
		return;
	}
	if (!reportedUntrustedProviders.has(provider.providerId)) {
		reportedUntrustedProviders.add(provider.providerId);
		console.warn(
			`Refusing SSO provider "${provider.providerId}": it was not registered by the instance owner`,
		);
	}
	throw new APIError("FORBIDDEN", {
		message: SSO_PROVIDER_NOT_REGISTERED_BY_OWNER,
		code: SSO_PROVIDER_NOT_REGISTERED_BY_OWNER_CODE,
	});
};

const findProvider = (providerId: string) =>
	db.query.ssoProvider.findFirst({
		where: eq(ssoProvider.providerId, providerId),
		columns: { providerId: true, domain: true, userId: true },
	});

const refuse = (): never => {
	throw new APIError("FORBIDDEN", { message: SSO_EMAIL_OUTSIDE_DOMAIN });
};

/** Before a sign-in redirects to the identity provider, so a refused provider fails up front. */
export const assertSSOSignInProvider = async (
	providerId: string | undefined,
) => {
	const provider = providerId ? await findProvider(providerId) : undefined;
	if (provider) await assertProviderRegisteredByOwner(provider);
};

/** For a request on an SSO path, where the provider comes from the `:providerId` route param. */
export const assertSSOEmailInProviderDomain = async (
	providerId: string | undefined,
	email: string | undefined,
) => {
	const provider = providerId ? await findProvider(providerId) : undefined;
	if (!provider) return refuse();
	await assertProviderRegisteredByOwner(provider);
	if (!email || !isEmailInProviderDomain(email, provider.domain)) refuse();
};

/** For a new account row: a no-op unless the account belongs to an SSO provider. */
export const assertSSOAccountInProviderDomain = async (account: {
	providerId: string;
	userId: string;
}) => {
	if (RESERVED_SSO_PROVIDER_IDS.includes(account.providerId)) return;
	const provider = await findProvider(account.providerId);
	if (!provider) return;
	await assertProviderRegisteredByOwner(provider);
	const owner = await db.query.user.findFirst({
		where: eq(user.id, account.userId),
		columns: { email: true },
	});
	if (!owner || !isEmailInProviderDomain(owner.email, provider.domain)) {
		refuse();
	}
};

/** For a new session on an SSO path: covers accounts linked before the domain was enforced. */
export const assertSSOSessionInProviderDomain = async (
	providerId: string | undefined,
	userId: string,
) => {
	const owner = await db.query.user.findFirst({
		where: eq(user.id, userId),
		columns: { email: true },
	});
	await assertSSOEmailInProviderDomain(providerId, owner?.email);
};
