import type { Context } from "hono";
import {
	type GetOkxPaywallHtmlOptions,
	getOkxPaywallHtml,
} from "okx-facilitator";
import { type Address, getAddress } from "viem";
import { exact } from "x402/schemes";
import {
	computeRoutePatterns,
	findMatchingPaymentRequirements,
	findMatchingRoute,
	processPriceToAtomicAmount,
	toJsonSafe,
	safeBase64Decode,
} from "x402/shared";
import {
	type ERC20TokenAmount,
	type FacilitatorConfig,
	type PaymentPayload,
	type PaymentRequirements,
	type PaywallConfig,
	type Resource,
	type RoutesConfig,
	type Network,
	SupportedEVMNetworks,
	SupportedSVMNetworks,
	moneySchema,
	settleResponseHeader,
} from "x402/types";
import { useFacilitator } from "x402/verify";

type FacilitatorClient = Pick<
	ReturnType<typeof useFacilitator>,
	"verify" | "settle" | "supported"
>;

type OkxNetwork = GetOkxPaywallHtmlOptions["network"];

const OKX_NETWORKS: ReadonlySet<OkxNetwork> = new Set<OkxNetwork>([
	"x-layer",
	"x-layer-testnet",
]);

function isOkxNetwork(value: string): value is OkxNetwork {
	return OKX_NETWORKS.has(value as OkxNetwork);
}

function isFacilitatorClient(value: unknown): value is FacilitatorClient {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof (value as FacilitatorClient).verify === "function" &&
		typeof (value as FacilitatorClient).settle === "function" &&
		typeof (value as FacilitatorClient).supported === "function"
	);
}

export function paymentMiddleware(
	payTo: Address,
	routes: RoutesConfig,
	facilitator?: FacilitatorConfig | FacilitatorClient,
	paywall?: PaywallConfig,
) {
	const facilitatorClient = isFacilitatorClient(facilitator)
		? facilitator
		: useFacilitator(facilitator);
	const { verify, settle, supported } = facilitatorClient;
	const x402Version = 1;

	// Pre-compile route patterns to regex and extract verbs
	const routePatterns = computeRoutePatterns(routes);

	return async function paymentMiddleware(
		c: Context,
		next: () => Promise<void>,
	) {
		const method = c.req.method.toUpperCase();
		const matchingRoute = findMatchingRoute(routePatterns, c.req.path, method);
		if (!matchingRoute) {
			return next();
		}

		const { price, network, config = {} } = matchingRoute.config;
		const networkKey = network as string;
		const okxNetwork = isOkxNetwork(networkKey) ? networkKey : undefined;
		const {
			description,
			mimeType,
			maxTimeoutSeconds,
			inputSchema,
			outputSchema,
			customPaywallHtml,
			resource,
			errorMessages,
			discoverable,
		} = config;

		const atomicAmountForAsset = processPriceToAtomicAmount(price, network);
		if ("error" in atomicAmountForAsset) {
			throw new Error(atomicAmountForAsset.error);
		}
		const { maxAmountRequired, asset } = atomicAmountForAsset;
		let evmAsset: ERC20TokenAmount["asset"] | undefined;

		const resourceUrl: Resource = resource || (c.req.url as Resource);

		const paymentRequirements: PaymentRequirements[] = [];

		if (SupportedEVMNetworks.includes(network) || okxNetwork) {
			evmAsset = asset as ERC20TokenAmount["asset"];
			paymentRequirements.push({
				scheme: "exact",
				network,
				maxAmountRequired,
				resource: resourceUrl,
				description: description ?? "",
				mimeType: mimeType ?? "application/json",
				payTo: getAddress(payTo),
				maxTimeoutSeconds: maxTimeoutSeconds ?? 300,
				asset: getAddress(evmAsset.address as Address),
				outputSchema: {
					input: {
						type: "http",
						method,
						discoverable: discoverable ?? true,
						...inputSchema,
					},
					output: outputSchema,
				},
				extra: {
					...evmAsset.eip712,
					assetDecimals: evmAsset.decimals,
				},
			});
		}
		// svm networks
		else if (SupportedSVMNetworks.includes(network)) {
			// network call to get the supported payments from the facilitator
			const paymentKinds = await supported();

			// find the payment kind that matches the network and scheme
			let feePayer: string | undefined;
			for (const kind of paymentKinds.kinds) {
				if (kind.network === network && kind.scheme === "exact") {
					feePayer = kind?.extra?.feePayer;
					break;
				}
			}

			// svm networks require a fee payer
			if (!feePayer) {
				throw new Error(
					`The facilitator did not provide a fee payer for network: ${network}.`,
				);
			}

			// build the payment requirements for svm
			paymentRequirements.push({
				scheme: "exact",
				network,
				maxAmountRequired,
				resource: resourceUrl,
				description: description ?? "",
				mimeType: mimeType ?? "",
				payTo: payTo,
				maxTimeoutSeconds: maxTimeoutSeconds ?? 60,
				asset: asset.address,
				// TODO: Rename outputSchema to requestStructure
				outputSchema: {
					input: {
						type: "http",
						method,
						discoverable: discoverable ?? true,
						...inputSchema,
					},
					output: outputSchema,
				},
				extra: {
					feePayer,
				},
			});
		} else {
			throw new Error(`Unsupported network: ${network}`);
		}

		const payment = c.req.header("X-PAYMENT");
		const userAgent = c.req.header("User-Agent") || "";
		const acceptHeader = c.req.header("Accept") || "";
		const isWebBrowser =
			acceptHeader.includes("text/html") && userAgent.includes("Mozilla");

		if (!payment) {
			// TODO: handle paywall html for solana
			if (isWebBrowser) {
				if (typeof customPaywallHtml === "string") {
					console.info("[okx-paywall] serving custom paywall HTML", {
						path: c.req.path,
						method,
						network,
					});
					return c.html(customPaywallHtml, 402);
				}

				let displayAmount: number | undefined;
				if (typeof price === "string" || typeof price === "number") {
					const parsed = moneySchema.safeParse(price);
					if (parsed.success) {
						displayAmount = parsed.data;
					}
				} else {
					const normalized = Number(price.amount) / 10 ** price.asset.decimals;
					if (Number.isFinite(normalized)) {
						displayAmount = normalized;
					}
				}

				if (okxNetwork && evmAsset) {
					const currentUrl =
						new URL(c.req.url).pathname + new URL(c.req.url).search;
					const serializedRequirements = toJsonSafe(
						paymentRequirements,
					) as PaymentRequirements[];
					const derivedAmount =
						typeof displayAmount === "number" && Number.isFinite(displayAmount)
							? displayAmount
							: (() => {
									try {
										const atomic = Number(maxAmountRequired);
										const decimalDivisor = 10 ** evmAsset.decimals;
										const computed = atomic / decimalDivisor;
										return Number.isFinite(computed) ? computed : undefined;
									} catch {
										return undefined;
									}
								})();
					const paywallAmount =
						typeof derivedAmount === "number" && Number.isFinite(derivedAmount)
							? derivedAmount
							: 0;
					const html = getOkxPaywallHtml({
						amount: paywallAmount,
						currentUrl,
						paymentRequirements: serializedRequirements,
						network: okxNetwork,
						assetAddress: getAddress(evmAsset.address as Address),
						assetName: evmAsset.eip712?.name ?? evmAsset.address,
						cdpClientKey: paywall?.cdpClientKey,
						appName: paywall?.appName,
						appLogo: paywall?.appLogo,
						sessionTokenEndpoint: paywall?.sessionTokenEndpoint,
					});
					console.info("[okx-paywall] serving OKX paywall HTML", {
						path: c.req.path,
						method,
						network,
						paywallAmount,
					});
					return c.html(html, 402);
				}
			}
			console.info("[okx-paywall] returning payment requirements", {
				path: c.req.path,
				method,
				network,
				isBrowser: isWebBrowser,
				reason: "missing X-PAYMENT header",
			});
			return c.json(
				{
					error:
						errorMessages?.paymentRequired || "X-PAYMENT header is required",
					accepts: paymentRequirements,
					x402Version,
				},
				402,
			);
		}

		// Verify payment
		let decodedPayment: PaymentPayload;
		try {
			decodedPayment = exact.evm.decodePayment(payment);
			decodedPayment.x402Version = x402Version;
			console.info("[okx-paywall] decoded payment header", {
				path: c.req.path,
				method,
				network,
				scheme: decodedPayment.scheme,
			});
		} catch (error) {
			const message =
				error instanceof Error ? error.message.toLowerCase() : "";
			if (
				okxNetwork &&
				message.includes("invalid network")
			) {
				try {
					decodedPayment = decodeOkxPayment(payment, okxNetwork);
					console.info("[okx-paywall] decoded payment header (fallback)", {
						path: c.req.path,
						method,
						network: okxNetwork,
						scheme: decodedPayment.scheme,
					});
				} catch (fallbackError) {
					console.error("[okx-paywall] failed to decode payment header (fallback)", {
						path: c.req.path,
						method,
						network: okxNetwork,
						error: fallbackError,
					});
					return c.json(
						{
							error:
								errorMessages?.invalidPayment ||
								(fallbackError instanceof Error
									? fallbackError
									: new Error("Invalid or malformed payment header")),
							accepts: paymentRequirements,
							x402Version,
						},
						402,
					);
				}
			} else {
				console.error("[okx-paywall] failed to decode payment header", {
					path: c.req.path,
					method,
					network,
					error,
				});
				return c.json(
					{
						error:
							errorMessages?.invalidPayment ||
							(error instanceof Error
								? error
								: new Error("Invalid or malformed payment header")),
						accepts: paymentRequirements,
						x402Version,
					},
					402,
				);
			}
		}

		const selectedPaymentRequirements = findMatchingPaymentRequirements(
			paymentRequirements,
			decodedPayment,
		);
		if (!selectedPaymentRequirements) {
			return c.json(
				{
					error:
						errorMessages?.noMatchingRequirements ||
						"Unable to find matching payment requirements",
					accepts: toJsonSafe(paymentRequirements),
					x402Version,
				},
				402,
			);
		}

		const verification = await verify(
			decodedPayment,
			selectedPaymentRequirements,
		);

		if (!verification.isValid) {
			console.error("[okx-paywall] payment verification failed", {
				path: c.req.path,
				method,
				network,
				payer: verification.payer,
				reason: verification.invalidReason,
			});
			return c.json(
				{
					error:
						errorMessages?.verificationFailed || verification.invalidReason,
					accepts: paymentRequirements,
					payer: verification.payer,
					x402Version,
				},
				402,
			);
		}

		// Proceed with request
		await next();

		console.info("[okx-paywall] payment verified", {
			path: c.req.path,
			method,
			network,
			payer: verification.payer,
		});

		let res = c.res;

		// If the response from the protected route is >= 400, do not settle payment
		if (res.status >= 400) {
			console.warn(
				"[okx-paywall] skipping settlement due to downstream error",
				{
					path: c.req.path,
					method,
					network,
					status: res.status,
				},
			);
			return;
		}

		c.res = undefined;

		// Settle payment before processing the request, as Hono middleware does not allow us to set headers after the response has been sent
		try {
			const settlement = await settle(
				decodedPayment,
				selectedPaymentRequirements,
			);
			if (settlement.success) {
				const responseHeader = settleResponseHeader(settlement);
				res.headers.set("X-PAYMENT-RESPONSE", responseHeader);
				console.info("[okx-paywall] payment settled", {
					path: c.req.path,
					method,
					network,
					transaction: settlement.transaction,
					payer: settlement.payer,
				});
			} else {
				console.error("[okx-paywall] settlement unsuccessful", {
					path: c.req.path,
					method,
					network,
					reason: settlement.errorReason,
				});
				throw new Error(settlement.errorReason);
			}
		} catch (error) {
			console.error("[okx-paywall] settlement error", {
				path: c.req.path,
				method,
				network,
				error,
			});
			res = c.json(
				{
					error:
						errorMessages?.settlementFailed ||
						(error instanceof Error
							? error
							: new Error("Failed to settle payment")),
					accepts: paymentRequirements,
					x402Version,
				},
				402,
			);
		}

		c.res = res;
	};
}

export type {
	Money,
	Network,
	PaymentMiddlewareConfig,
	Resource,
	RouteConfig,
	RoutesConfig,
} from "x402/types";
export type { OkxNetwork };

function decodeOkxPayment(
	payment: string,
	expectedNetwork: OkxNetwork,
): PaymentPayload {
	const decoded = safeBase64Decode(payment);
	let parsed: any;
	try {
		parsed = JSON.parse(decoded);
	} catch {
		throw new Error("Malformed payment payload");
	}

	if (!parsed || typeof parsed !== "object") {
		throw new Error("Unexpected payment payload");
	}

	if (parsed.network !== expectedNetwork) {
		throw new Error(
			`Payment network mismatch (expected ${expectedNetwork}, received ${parsed.network})`,
		);
	}

	if (parsed.scheme !== "exact") {
		throw new Error(`Unsupported payment scheme "${parsed.scheme}"`);
	}

	const payload = parsed.payload;
	if (!payload || typeof payload !== "object") {
		throw new Error("Missing payment payload details");
	}

	const authorization = payload.authorization;
	if (!authorization || typeof authorization !== "object") {
		throw new Error("Missing EVM authorization payload");
	}

	const requiredFields = [
		"from",
		"to",
		"value",
		"validAfter",
		"validBefore",
		"nonce",
	];
	for (const field of requiredFields) {
		if (
			typeof authorization[field] !== "string" ||
			authorization[field].length === 0
		) {
			throw new Error(`Invalid authorization field "${field}"`);
		}
	}

	if (payload.signature && typeof payload.signature !== "string") {
		throw new Error("Invalid signature value");
	}

	const x402Version =
		typeof parsed.x402Version === "number"
			? parsed.x402Version
			: Number(parsed.x402Version ?? 1);

	return {
		x402Version,
		scheme: "exact",
		network: expectedNetwork as unknown as Network,
		payload: {
			signature: payload.signature,
			authorization,
		},
	} as unknown as PaymentPayload;
}
