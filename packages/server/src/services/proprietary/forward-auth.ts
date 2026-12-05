import { TRPCError } from "@trpc/server";

/**
 * Upstream puts application-level forward auth (oauth2-proxy in front of deployed apps)
 * behind its enterprise licence. This fork does not implement it.
 *
 * The panel's own Google sign-in is unrelated and lives in the better-auth config
 * (`packages/server/src/lib/auth.ts`) plus `components/proprietary/auth/sign-in-with-google`.
 */
export const isForwardAuthEnabled = async (_serverId?: string | null) => false;

/** The auth domain a server's forward-auth gate runs under. */
export interface ForwardAuthSettings {
	baseDomain: string;
	https: boolean;
}

/** No server has forward auth here, so no preview is ever checked against one. */
export const getForwardAuthSettings = async (
	_serverId: string | null,
): Promise<ForwardAuthSettings | undefined> => undefined;

const DEFAULT_PREVIEW_WILDCARD = "*.sslip.io";

/**
 * Written to the contract in the Apache-licensed `__test__/traefik/forward-auth.test.ts`: a
 * preview wildcard has to sit under the authentication domain, and an HTTPS authentication domain
 * needs HTTPS previews. `getForwardAuthSettings` returns nothing here, so no panel calls this.
 */
export const assertPreviewMatchesAuthSettings = (
	settings: ForwardAuthSettings,
	preview: { previewWildcard: string | null; previewHttps: boolean },
) => {
	const wildcard = preview.previewWildcard || DEFAULT_PREVIEW_WILDCARD;
	const baseDomain = settings.baseDomain.toLowerCase().replace(/^\./, "");
	const host = wildcard.toLowerCase();
	if (!host.startsWith("*.") || !host.endsWith(`.${baseDomain}`)) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: `The preview wildcard ${wildcard} has to sit under the authentication domain .${baseDomain}`,
		});
	}
	if (settings.https && !preview.previewHttps) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message:
				"The authentication domain uses HTTPS, so previews have to use HTTPS too",
		});
	}
};
