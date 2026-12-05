import crypto from "node:crypto";
import { findComposeById } from "@dokploy/server/services/compose";
import { parse, stringify } from "yaml";
import { addSuffixToAllConfigs } from "./compose/configs";
import { addSuffixToAllNetworks } from "./compose/network";
import { addSuffixToAllSecrets } from "./compose/secrets";
import { addSuffixToAllServiceNames } from "./compose/service";
import { addSuffixToAllVolumes } from "./compose/volume";
import type { ComposeSpecification } from "./types";

export const generateRandomHash = (): string => {
	return crypto.randomBytes(4).toString("hex");
};

export const randomizeComposeFile = async (
	composeId: string,
	suffix?: string,
) => {
	const compose = await findComposeById(composeId);
	const composeFile = compose.composeFile;
	const composeData = parse(composeFile, {
		maxAliasCount: 10000,
		merge: true,
	}) as ComposeSpecification;

	const randomSuffix = suffix || generateRandomHash();

	const newComposeFile = addSuffixToAllProperties(composeData, randomSuffix);

	return stringify(newComposeFile);
};

export const randomizeSpecificationFile = (
	composeSpec: ComposeSpecification,
	suffix?: string,
) => {
	if (!suffix) {
		return composeSpec;
	}
	const newComposeFile = addSuffixToAllProperties(composeSpec, suffix);
	return newComposeFile;
};

export const addSuffixToAllProperties = (
	composeData: ComposeSpecification,
	suffix: string,
): ComposeSpecification => {
	let updatedComposeData = { ...composeData };

	updatedComposeData = addSuffixToAllServiceNames(updatedComposeData, suffix);

	updatedComposeData = addSuffixToAllVolumes(updatedComposeData, suffix);

	updatedComposeData = addSuffixToAllNetworks(updatedComposeData, suffix);
	updatedComposeData = addSuffixToAllConfigs(updatedComposeData, suffix);

	updatedComposeData = addSuffixToAllSecrets(updatedComposeData, suffix);
	return updatedComposeData;
};

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*/;
const OPERATOR = /^(?::-|-|:\+|\+|:\?|\?)/;
type Operator = ":-" | "-" | ":+" | "+" | ":?" | "?";

const findClosingBrace = (value: string, start: number) => {
	let depth = 0;
	for (let index = start; index < value.length; index++) {
		if (value[index] === "$" && value[index + 1] === "$") {
			index++;
		} else if (value[index] === "$" && value[index + 1] === "{") {
			depth++;
			index++;
		} else if (value[index] === "}") {
			if (depth === 0) return index;
			depth--;
		}
	}
	return -1;
};

const applyOperator = (
	operator: Operator | undefined,
	current: string | undefined,
	operand: () => string,
) => {
	switch (operator) {
		case ":-":
			return current ? current : operand();
		case "-":
			return current ?? operand();
		case ":+":
			return current ? operand() : "";
		case "+":
			return current !== undefined ? operand() : "";
		case ":?":
		case "?":
		case undefined:
			return current ?? "";
	}
};

// Follows Compose interpolation closely enough to find an image's registry
// host and repository; an unset variable becomes empty, as in Compose. A
// default may hold another variable, as in ${A:-${B}}.
export const interpolateComposeValue = (
	value: string,
	env: Record<string, string>,
): string => {
	let interpolated = "";
	let index = 0;
	while (index < value.length) {
		const dollar = value.indexOf("$", index);
		if (dollar === -1) {
			interpolated += value.slice(index);
			break;
		}
		interpolated += value.slice(index, dollar);
		index = dollar + 1;
		if (value[index] === "$") {
			interpolated += "$";
			index++;
			continue;
		}
		if (value[index] === "{") {
			const close = findClosingBrace(value, index + 1);
			const body = close === -1 ? "" : value.slice(index + 1, close);
			const name = body.match(VARIABLE_NAME)?.[0];
			const rest = name === undefined ? "" : body.slice(name.length);
			const operator = rest.match(OPERATOR)?.[0] as Operator | undefined;
			if (name === undefined || (operator === undefined && rest !== "")) {
				interpolated += "$";
				continue;
			}
			interpolated += applyOperator(operator, env[name], () =>
				interpolateComposeValue(rest.slice(operator?.length ?? 0), env),
			);
			index = close + 1;
			continue;
		}
		const bareName = value.slice(index).match(VARIABLE_NAME)?.[0];
		if (bareName === undefined) {
			interpolated += "$";
			continue;
		}
		interpolated += env[bareName] ?? "";
		index += bareName.length;
	}
	return interpolated;
};

export const getComposeImages = (
	spec: ComposeSpecification,
	env: Record<string, string>,
) =>
	Object.values(spec.services ?? {}).flatMap((service) =>
		typeof service?.image === "string"
			? [interpolateComposeValue(service.image, env)].filter(Boolean)
			: [],
	);
