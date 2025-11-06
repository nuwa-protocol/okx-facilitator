import "dotenv/config";

import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { useOkxFacilitator } from "okx-facilitator";
import { getAddress } from "viem";
import { paymentMiddleware } from "./middleware.js";
import type { Network, OkxNetwork, RoutesConfig } from "./middleware.js";

const app = new Hono();

const REQUIRED_ENV_VARS = [
	"OKX_ACCESS_KEY",
	"OKX_SECRET_KEY",
	"OKX_PASSPHRASE",
] as const;

for (const key of REQUIRED_ENV_VARS) {
	if (!process.env[key]) {
		throw new Error(`Missing required environment variable: ${key}`);
	}
}

const payTo = getAddress(
	process.env.X402_PAY_TO ??
		"0x0000000000000000000000000000000000000000",
);

const rawNetwork = process.env.X402_NETWORK ?? "x-layer-testnet";
const network = assertOkxNetwork(rawNetwork);

const assetAddress = getAddress(
	process.env.X402_ASSET_ADDRESS ??
		"0xcb8bf24c6ce16ad21d707c9505421a17f2bec79d",
);

const assetDecimals = Number.parseInt(
	process.env.X402_ASSET_DECIMALS ?? "6",
	10,
);
if (!Number.isFinite(assetDecimals) || assetDecimals < 0) {
	throw new Error(
		`Invalid X402_ASSET_DECIMALS value: ${process.env.X402_ASSET_DECIMALS}`,
	);
}

const assetName = process.env.X402_ASSET_NAME ?? "USD Coin";

const priceUsd = process.env.X402_PRICE_USD ?? "0.1";
const priceAmount = toAtomicAmount(priceUsd, assetDecimals);

const facilitator = useOkxFacilitator({
	credentials: {
		apiKey: process.env.OKX_ACCESS_KEY!,
		secretKey: process.env.OKX_SECRET_KEY!,
		passphrase: process.env.OKX_PASSPHRASE!,
	},
	baseUrl: process.env.OKX_FACILITATOR_URL,
});

const routes: RoutesConfig = {
	"/protected-route": {
		price: {
			amount: priceAmount,
			asset: {
				address: assetAddress,
				decimals: assetDecimals,
				eip712: {
					name: assetName,
					version: "2",
				},
			},
		},
		network: network as unknown as Network,
		config: {
			description: "Access to premium content",
		},
	},
};

app.use(paymentMiddleware(payTo, routes, facilitator));

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
if (!Number.isFinite(port) || port <= 0) {
	throw new Error(`Invalid PORT value: ${process.env.PORT}`);
}

// Implement your route
app.get("/protected-route", (c) => {
	return c.json({ message: "This content is behind a paywall" });
});

serve({
	fetch: app.fetch,
	port,
});

function toAtomicAmount(amount: string, decimals: number): string {
	const normalized = amount.trim().replace(/^\$/, "");
	if (!/^\d+(\.\d+)?$/.test(normalized)) {
		throw new Error(`Invalid X402_PRICE_USD value: ${amount}`);
	}
	const [wholePart, fractionalPart = ""] = normalized.split(".");
	const paddedFraction = fractionalPart.padEnd(decimals + 1, "0");
	const roundingDigit = Number(paddedFraction[decimals] ?? "0");
	const truncatedFraction = paddedFraction.slice(0, decimals);
	const multiplier = 10n ** BigInt(decimals);
	let atomic =
		BigInt(wholePart || "0") * multiplier +
		BigInt(truncatedFraction || "0");
	if (roundingDigit >= 5) {
		atomic += 1n;
	}
	if (atomic <= 0n) {
		throw new Error("X402_PRICE_USD must be greater than 0");
	}
	return atomic.toString();
}

function assertOkxNetwork(value: string): OkxNetwork {
	if (value === "x-layer" || value === "x-layer-testnet") {
		return value;
	}
	throw new Error(
		`Invalid X402_NETWORK value: ${value}. Expected "x-layer" or "x-layer-testnet".`,
	);
}
