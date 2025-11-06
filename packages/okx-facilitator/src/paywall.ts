"use strict";

import { readFileSync } from "node:fs";
import type { PaymentRequirements } from "x402/types";
import { evm as evmTypes } from "x402/types";

type OkxNetwork = "x-layer" | "x-layer-testnet";

type ChainConfigEntry = {
	usdcAddress: string;
	usdcName: string;
};

type ChainConfigMap = Record<string, ChainConfigEntry>;

type NetworkMetadata = {
	chainId: number;
	label: string;
	rpcUrl: string;
	explorerUrl: string;
	nativeCurrency: {
		name: string;
		symbol: string;
		decimals: number;
	};
};

const OKX_CHAIN_IDS: Record<OkxNetwork, number> = {
	"x-layer": 196,
	"x-layer-testnet": 195,
};

const NETWORK_METADATA: Record<OkxNetwork, NetworkMetadata> = {
	"x-layer": {
		chainId: OKX_CHAIN_IDS["x-layer"],
		label: "OKX X Layer",
		rpcUrl: "https://rpc.xlayer.tech",
		explorerUrl: "https://www.okx.com/chain/xlayer",
		nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
	},
	"x-layer-testnet": {
		chainId: OKX_CHAIN_IDS["x-layer-testnet"],
		label: "OKX X Layer Testnet",
		rpcUrl: "https://testrpc.xlayer.tech",
		explorerUrl: "https://www.okx.com/chain/xlayer-test",
		nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
	},
};

export interface GetOkxPaywallHtmlOptions {
	amount: number;
	currentUrl: string;
	paymentRequirements: PaymentRequirements[];
	network: OkxNetwork;
	assetAddress: `0x${string}`;
	assetName: string;
	cdpClientKey?: string;
	appName?: string;
	appLogo?: string;
	sessionTokenEndpoint?: string;
}

type SerializedBootstrapData = {
	amount: number;
	displayAmount: string;
	currentUrl: string;
	paymentRequirements: PaymentRequirements[];
	network: OkxNetwork;
	chainId: number;
	assetAddress: string;
	assetName: string;
	chainConfig: ChainConfigMap;
	networkMetadata: Record<OkxNetwork, NetworkMetadata>;
	authorizationTypes: typeof evmTypes.authorizationTypes;
	authorizationPrimaryType: typeof evmTypes.authorizationPrimaryType;
	x402Version: number;
	cdpClientKey?: string;
	appName?: string;
	appLogo?: string;
	sessionTokenEndpoint?: string;
};

const PAYWALL_STYLES = readFileSync(new URL("./paywall.css", import.meta.url), "utf8").trim();

const PAYWALL_BODY_HTML = readFileSync(
	new URL("./paywall.html", import.meta.url),
	"utf8",
).trim();

const PAYWALL_CLIENT_SCRIPT = readFileSync(new URL("./paywall.client.js", import.meta.url), "utf8").trim();

function serializeForScript(value: unknown): string {
	return JSON.stringify(value)
		.replace(/</g, "\\u003C")
		.replace(/>/g, "\\u003E")
		.replace(/\u2028/g, "\\u2028")
		.replace(/\u2029/g, "\\u2029");
}

function buildChainConfig(chainId: number, assetAddress: string, assetName: string): ChainConfigMap {
	const baseEntries = Object.entries(evmTypes.config).map(
		([key, configEntry]) =>
			[
				key,
				{
					usdcAddress: String(configEntry.usdcAddress),
					usdcName: configEntry.usdcName,
				},
			] satisfies [string, ChainConfigEntry],
	);

	return {
		...Object.fromEntries(baseEntries),
		[String(chainId)]: {
			usdcAddress: assetAddress,
			usdcName: assetName,
		},
	};
}

function buildStylesTag(): string {
	return `<style>${PAYWALL_STYLES}</style>`;
}

function buildBootstrapScript(data: SerializedBootstrapData): string {
	const bootstrapPayload = serializeForScript(data);
	const x402Payload = serializeForScript({
		amount: data.amount,
		testnet: data.network === "x-layer-testnet",
		paymentRequirements: data.paymentRequirements,
		currentUrl: data.currentUrl,
		config: { chainConfig: data.chainConfig },
		cdpClientKey: data.cdpClientKey ?? "",
		appName: data.appName ?? "",
		appLogo: data.appLogo ?? "",
		sessionTokenEndpoint: data.sessionTokenEndpoint ?? "",
	});

	return [
		`<script>window.x402=${x402Payload};window.__OKX_PAYWALL__=${bootstrapPayload};</script>`,
		`<script>${PAYWALL_CLIENT_SCRIPT}</script>`,
	].join("");
}

export function getOkxPaywallHtml(options: GetOkxPaywallHtmlOptions): string {
	const {
		amount,
		currentUrl,
		paymentRequirements,
		network,
		assetAddress,
		assetName,
		cdpClientKey,
		appName,
		appLogo,
		sessionTokenEndpoint,
	} = options;

	const chainId = OKX_CHAIN_IDS[network];
	const normalizedAssetAddress = assetAddress.trim();
	const normalizedAssetName = assetName.trim();

	if (!/^0x[0-9a-fA-F]{40}$/.test(normalizedAssetAddress)) {
		throw new Error(`assetAddress must be a 0x-prefixed 40-byte hex string (received "${assetAddress}")`);
	}
	if (!normalizedAssetName) {
		throw new Error("assetName must be a non-empty string");
	}

	const displayAmount =
		typeof amount === "number" && Number.isFinite(amount) ? amount.toLocaleString("en-US", { minimumFractionDigits: amount < 1 ? 2 : 0, maximumFractionDigits: 6 }) : "";

	const chainConfig = buildChainConfig(chainId, normalizedAssetAddress, normalizedAssetName);

	const bootstrapData: SerializedBootstrapData = {
		amount,
		displayAmount,
		currentUrl,
		paymentRequirements,
		network,
		chainId,
		assetAddress: normalizedAssetAddress,
		assetName: normalizedAssetName,
		chainConfig,
		networkMetadata: NETWORK_METADATA,
		authorizationTypes: evmTypes.authorizationTypes,
		authorizationPrimaryType: evmTypes.authorizationPrimaryType,
		x402Version: 1,
		cdpClientKey,
		appName,
		appLogo,
		sessionTokenEndpoint,
	};

	const styles = buildStylesTag();
	const bootstrapScript = buildBootstrapScript(bootstrapData);
	const body = PAYWALL_BODY_HTML;

	return [
		"<!DOCTYPE html>",
		"<html lang=\"en\">",
		"<head>",
		'	<meta charset="UTF-8">',
		'	<meta name="viewport" content="width=device-width, initial-scale=1.0">',
		"	<title>Payment Required</title>",
		`	${styles}`,
		"</head>",
		"<body>",
		body,
		bootstrapScript,
		"</body>",
		"</html>",
	].join("\n");
}
