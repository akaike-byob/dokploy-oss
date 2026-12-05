import type {
	findCloudServersByOrg,
	getCloudServerFirewall,
	getCloudServerPowerAction,
	getCloudServerVmInfo,
} from "@dokploy/server";
import type {
	DigitalOceanRegion,
	DokployPlan,
} from "@dokploy/server/utils/digitalocean";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { createTRPCRouter, protectedProcedure } from "../../trpc";

type CloudServerListItem = Awaited<
	ReturnType<typeof findCloudServersByOrg>
>[number] & { countryCode: string; regionName: string };

interface UpgradePreview {
	amountDue: number;
	newMonthlyAmount: number;
	currency: string;
	prorationDate: number;
}

const unavailable = (): never => {
	throw new TRPCError({
		code: "NOT_IMPLEMENTED",
		message: "Cloud servers are only sold on Dokploy Cloud.",
	});
};

const byCloudServer = z.object({ cloudServerId: z.string() });

/**
 * Upstream sells DigitalOcean servers from Dokploy Cloud. Every screen that calls this router
 * is cloud-only, so a self-hosted panel never reaches these procedures; they exist so those
 * screens compile. The output types come from the Apache-licensed cloud-server service.
 */
export const cloudServerRouter = createTRPCRouter({
	list: protectedProcedure.query((): CloudServerListItem[] => unavailable()),
	creditBalance: protectedProcedure.query((): number => unavailable()),
	getPlans: protectedProcedure.query((): DokployPlan[] => unavailable()),
	getDataCenters: protectedProcedure.query((): DigitalOceanRegion[] =>
		unavailable(),
	),
	firewall: protectedProcedure
		.input(byCloudServer)
		.query(
			(): Awaited<ReturnType<typeof getCloudServerFirewall>> => unavailable(),
		),
	vmInfo: protectedProcedure
		.input(byCloudServer)
		.query(
			(): Awaited<ReturnType<typeof getCloudServerVmInfo>> => unavailable(),
		),
	powerActionStatus: protectedProcedure
		.input(byCloudServer.extend({ actionId: z.number() }))
		.query(
			(): Awaited<ReturnType<typeof getCloudServerPowerAction>> =>
				unavailable(),
		),
	upgradeOptions: protectedProcedure
		.input(byCloudServer)
		.query((): DokployPlan[] => unavailable()),
	upgradePreview: protectedProcedure
		.input(byCloudServer.extend({ plan: z.string() }))
		.query((): UpgradePreview => unavailable()),
	delete: protectedProcedure.input(byCloudServer).mutation(unavailable),
	disableFirewall: protectedProcedure
		.input(byCloudServer)
		.mutation(
			(): Awaited<ReturnType<typeof getCloudServerFirewall>> => unavailable(),
		),
	updateFirewall: protectedProcedure
		.input(byCloudServer.extend({ rules: z.array(z.unknown()) }))
		.mutation(
			(): Awaited<ReturnType<typeof getCloudServerFirewall>> => unavailable(),
		),
	powerAction: protectedProcedure
		.input(
			byCloudServer.extend({
				action: z.enum(["power_on", "reboot", "shutdown"]),
			}),
		)
		.mutation((): { id: number } => unavailable()),
	purchase: protectedProcedure
		.input(z.object({}).passthrough())
		.mutation((): { url: string } => unavailable()),
	reconnect: protectedProcedure.input(byCloudServer).mutation(unavailable),
	upgrade: protectedProcedure
		.input(z.object({}).passthrough())
		.mutation(unavailable),
});
