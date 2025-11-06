import test from "node:test";
import assert from "node:assert/strict";
import {
	useOkxFacilitator,
	createOkxAuthHeaders,
	getOkxPaywallHtml,
} from "../dist/index.js";

const credentials = {
	apiKey: "test-key",
	secretKey: "test-secret",
	passphrase: "test-passphrase",
};

const baseUrl = "https://web3.okx.com/api/v6/x402";

const samplePayload = {
	x402Version: 1,
	scheme: "exact",
	network: "x-layer-testnet",
	payload: {
		authorization: {},
	},
};

const sampleRequirements = {
	scheme: "exact",
	network: "x-layer-testnet",
	maxAmountRequired: "0",
	resource: "resource-id",
	description: "desc",
	mimeType: "application/json",
	payTo: "0x0000000000000000000000000000000000000000",
	maxTimeoutSeconds: 60,
	asset: "0x0000000000000000000000000000000000000000",
};

function withFixedTime(isoTimestamp, fn) {
	const OriginalDate = Date;
	class FixedDate extends Date {
		constructor(...args) {
			if (args.length === 0) {
				super(isoTimestamp);
			} else {
				super(...args);
			}
		}
		static now() {
			return new OriginalDate(isoTimestamp).getTime();
		}
	}
	globalThis.Date = FixedDate;
	try {
		return fn();
	} finally {
		globalThis.Date = OriginalDate;
	}
}

test("verify signs requests relative to OKX base path", async () => {
	await withFixedTime("2024-01-01T00:00:00.000Z", async () => {
		const calls = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = async (url, init) => {
			calls.push([url, init]);
			return new Response(JSON.stringify({ isValid: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		try {
			const client = useOkxFacilitator({ credentials, baseUrl });
			await client.verify(samplePayload, sampleRequirements);

			assert.equal(calls.length, 1);
			const [url, init] = calls[0];
			assert.equal(url, `${baseUrl}/verify`);
			assert.equal(init.method, "POST");

			const body = init.body;
			const expectedHeaders = createOkxAuthHeaders(credentials, {
				method: "POST",
				requestPath: "/api/v6/x402/verify",
				params: body,
				timestamp: "2024-01-01T00:00:00Z",
			});

			assert.deepEqual(
				{
					key: init.headers["OK-ACCESS-KEY"],
					passphrase: init.headers["OK-ACCESS-PASSPHRASE"],
					signature: init.headers["OK-ACCESS-SIGN"],
					timestamp: init.headers["OK-ACCESS-TIMESTAMP"],
				},
				{
					key: credentials.apiKey,
					passphrase: credentials.passphrase,
					signature: expectedHeaders.headers["OK-ACCESS-SIGN"],
					timestamp: expectedHeaders.headers["OK-ACCESS-TIMESTAMP"],
				},
			);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});

test("list builds discovery URLs with query parameters", async () => {
	const calls = [];
	const originalFetch = globalThis.fetch;
	globalThis.fetch = async (url, init) => {
		calls.push([url, init]);
		return new Response(JSON.stringify({ items: [] }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	};

	try {
		const client = useOkxFacilitator({ credentials, baseUrl });
		await client.list({ cursor: "abc123" });
		assert.equal(calls.length, 1);
		const [url, init] = calls[0];
		assert.equal(url, `${baseUrl}/discovery/resources?cursor=abc123`);
		assert.equal(init.method, "GET");
	} finally {
		globalThis.fetch = originalFetch;
	}
});

test("getOkxPaywallHtml injects X Layer chain config override", () => {
	const paywall = getOkxPaywallHtml({
		amount: 0.5,
		currentUrl: "https://example.com/protected",
		paymentRequirements: [sampleRequirements],
		network: "x-layer-testnet",
		assetAddress: "0x1111111111111111111111111111111111111111",
		assetName: "Test Dollar",
	});

	assert.ok(
		paywall.includes(
			'"195":{"usdcAddress":"0x1111111111111111111111111111111111111111","usdcName":"Test Dollar"}',
		),
		"expected X Layer testnet mapping to be present in chainConfig",
	);
	assert.ok(
		paywall.includes("window.__OKX_PAYWALL__"),
		"paywall should include custom bootstrap payload",
	);
	assert.ok(
		paywall.includes('class="okx-paywall-card"'),
		"paywall should render custom OKX paywall markup",
	);
});
