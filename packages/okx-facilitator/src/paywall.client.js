(() => {
	const bootstrap = window.__OKX_PAYWALL__;
	if (!bootstrap) {
		console.error("[okx-paywall] Missing bootstrap payload");
		return;
	}

	const networkMeta = bootstrap.networkMetadata[bootstrap.network];
	const requiredChainId = networkMeta ? networkMeta.chainId : bootstrap.chainId;
	const requiredAssetDecimals = (() => {
		try {
			const requirement = bootstrap.paymentRequirements?.[0];
			const maybeDecimals = requirement && requirement.extra && typeof requirement.extra.assetDecimals === "number" ? requirement.extra.assetDecimals : undefined;
			return typeof maybeDecimals === "number" && Number.isFinite(maybeDecimals) ? maybeDecimals : 6;
		} catch {
			return 6;
		}
	})();

	const state = {
		loading: true,
		requirements: null,
		selected: null,
		isConnected: false,
		hasAttemptedPay: false,
		isPaying: false,
		isPaid: false,
		error: null,
		errorReason: null,
		errorCode: null,
		address: null,
		activeChainId: null,
		networkMismatch: false,
		balance: null,
		hasEnough: null,
		info: { ticker: "", amount: "", action: "" },
	};

	const elements = {
		loader: document.querySelector('[data-role="loader"]'),
		details: document.querySelector('[data-role="details"]'),
		amountValue: document.querySelector('[data-role="amount-value"]'),
		tickerValue: document.querySelector('[data-role="ticker-value"]'),
		assetValue: document.querySelector('[data-role="asset-value"]'),
		networkValue: document.querySelector('[data-role="network-value"]'),
		alert: document.querySelector('[data-role="alert"]'),
		error: document.querySelector('[data-role="error"]'),
		payButton: document.querySelector('[data-role="pay-button"]'),
		payButtonLabel: document.querySelector('[data-role="pay-button-label"]'),
		cancelButton: document.querySelector('[data-role="cancel-button"]'),
	};

	const ethereum = typeof window !== "undefined" ? window.ethereum : undefined;

	function formatFiat(amount) {
		if (typeof amount !== "number" || Number.isNaN(amount)) return "";
		try {
			return new Intl.NumberFormat("en-US", {
				minimumFractionDigits: amount < 1 ? 2 : 0,
				maximumFractionDigits: 6,
			}).format(amount);
		} catch {
			const rounded = Math.round(amount * 100) / 100;
			return String(rounded);
		}
	}

	function formatAddress(address) {
		if (typeof address !== "string" || address.length < 10) return address || "";
		return address.slice(0, 6) + "…" + address.slice(-4);
	}

	function hexToBigInt(value) {
		if (!value) return 0n;
		try {
			return BigInt(value);
		} catch {
			return 0n;
		}
	}

	function base64Encode(object) {
		const json = JSON.stringify(object, null, 0);
		if (typeof btoa === "function") {
			return btoa(unescape(encodeURIComponent(json)));
		}
		if (typeof Buffer !== "undefined") {
			return Buffer.from(json, "utf8").toString("base64");
		}
		throw new Error("Unable to encode payment payload");
	}

	function createNonce() {
		const bytes = new Uint8Array(32);
		if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
			crypto.getRandomValues(bytes);
		} else {
			for (let i = 0; i < bytes.length; i += 1) {
				bytes[i] = Math.floor(Math.random() * 256) & 0xff;
			}
		}
		let hex = "0x";
		for (let i = 0; i < bytes.length; i += 1) {
			const segment = bytes[i].toString(16).padStart(2, "0");
			hex += segment;
		}
		return hex;
	}

	function preparePaymentHeader(from, requirements) {
		const nowSeconds = Math.floor(Date.now() / 1000);
		const validAfter = BigInt(nowSeconds - 600).toString();
		const validBefore = BigInt(nowSeconds + (requirements.maxTimeoutSeconds || 900)).toString();
		return {
			x402Version: bootstrap.x402Version,
			scheme: requirements.scheme,
			network: requirements.network,
			payload: {
				signature: undefined,
				authorization: {
					from,
					to: requirements.payTo,
					value: requirements.maxAmountRequired,
					validAfter,
					validBefore,
					nonce: createNonce(),
				},
			},
		};
	}

	async function signAuthorization(address, authorization, requirements) {
		if (!ethereum || !address) {
			throw new Error("Wallet not available");
		}
		const domain = {
			name: (requirements.extra && requirements.extra.name) || bootstrap.assetName || "USD Coin",
			version: (requirements.extra && requirements.extra.version) || "1",
			chainId: requiredChainId,
			verifyingContract: requirements.asset,
		};
		const typedData = {
			types: Object.assign({}, bootstrap.authorizationTypes, {
				EIP712Domain: [
					{ name: "name", type: "string" },
					{ name: "version", type: "string" },
					{ name: "chainId", type: "uint256" },
					{ name: "verifyingContract", type: "address" },
				],
			}),
			primaryType: bootstrap.authorizationPrimaryType,
			domain,
			message: authorization,
		};
		const payload = JSON.stringify(typedData);
		const outcome = await ethereum.request({
			method: "eth_signTypedData_v4",
			params: [address, payload],
		}).then((value) => [value, null]).catch((err) => [null, err]);
		const result = outcome[0];
		const requestError = outcome[1];
		if (!result) {
			if (requestError instanceof Error) throw requestError;
			throw new Error("Signature rejected");
		}
		return result;
	}

	async function createPaymentHeader(requirements) {
		if (!state.address) throw new Error("Wallet address unavailable");
		const header = preparePaymentHeader(state.address, requirements);
		const signature = await signAuthorization(state.address, header.payload.authorization, requirements);
		header.payload.signature = signature;
		return base64Encode(header);
	}

	function parseInfo(urlValue) {
		try {
			const url = new URL(urlValue, window.location.origin);
			const segments = url.pathname.split("/").filter(Boolean);
			const ticker = segments[0] || "";
			const rest = segments.slice(1).join("/");
			const match = rest.match(/^(mint|sell)-([0-9]+(?:\.[0-9]+)?)(?:u|usd)?$/i);
			return {
				ticker,
				action: match ? (match[1] || "").toLowerCase() : "",
				amount: match ? match[2] || "" : "",
			};
		} catch {
			return { ticker: "", action: "", amount: "" };
		}
	}

	function selectRequirement(list) {
		if (!Array.isArray(list) || list.length === 0) return null;
		for (let i = 0; i < list.length; i += 1) {
			if (list[i] && list[i].network === bootstrap.network) return list[i];
		}
		return list[0];
	}

	function setError(message, reason, code) {
		state.error = message || null;
		state.errorReason = reason || null;
		state.errorCode = code || null;
		if (elements.error) {
			if (state.error) {
				elements.error.textContent = state.error;
				elements.error.style.display = "block";
			} else {
				elements.error.textContent = "";
				elements.error.style.display = "none";
			}
		}
	}

	function updateAlert() {
		if (!elements.alert) return;
		let alertMessage = "";
		if (state.isConnected && state.activeChainId && requiredChainId && state.activeChainId !== requiredChainId) {
			alertMessage = networkMeta ? "Wrong network. Please switch to " + networkMeta.label + "." : "Wrong network selected.";
		} else if (state.isConnected && state.hasEnough === false) {
			alertMessage = "Insufficient balance. Add funds to your wallet and try again.";
		}
		if (alertMessage) {
			elements.alert.textContent = alertMessage;
			elements.alert.style.display = "block";
		} else {
			elements.alert.textContent = "";
			elements.alert.style.display = "none";
		}
	}

	function updateDetails() {
		if (elements.loader) {
			elements.loader.style.display = state.loading ? "flex" : "none";
		}
		if (elements.details) {
			elements.details.style.display = state.loading ? "none" : "block";
		}
		if (!state.loading && state.selected) {
			if (elements.amountValue) {
				const formatted = bootstrap.displayAmount ? bootstrap.displayAmount : "";
				const suffix = bootstrap.assetName ? " " + bootstrap.assetName : "";
				elements.amountValue.textContent = formatted ? formatted + suffix : "—";
			}
			if (elements.tickerValue) {
				elements.tickerValue.textContent = state.info.ticker || "—";
			}
			if (elements.networkValue) {
				elements.networkValue.textContent = networkMeta ? networkMeta.label : bootstrap.network;
			}
			if (elements.assetValue) {
				elements.assetValue.textContent = bootstrap.assetName || (state.selected.asset ? formatAddress(state.selected.asset) : "—");
			}
		}
		updateAlert();
	}

	function updatePayButton() {
		if (!elements.payButton || !elements.payButtonLabel) return;
		let label = "Connect Wallet";
		let disabled = false;
		if (state.loading || !state.selected) {
			label = "Loading…";
			disabled = true;
		} else if (state.isPaying) {
			label = "Processing…";
			disabled = true;
		} else if (state.isPaid) {
			label = "Paid — redirecting…";
			disabled = true;
		} else if (state.hasAttemptedPay && state.error) {
			label = "Retry Payment";
			disabled = state.isPaying;
		} else if (state.isConnected) {
			label = "Pay Now";
			if (
				(state.activeChainId && requiredChainId && state.activeChainId !== requiredChainId) ||
				state.hasEnough === false
			) {
				disabled = true;
			}
		}
		elements.payButtonLabel.textContent = label;
		elements.payButton.disabled = disabled;
	}

	function render() {
		updateDetails();
		updatePayButton();
		if (elements.error && !state.error) {
			elements.error.style.display = "none";
		}
	}

	function encodeAddressForBalanceOf(address) {
		const clean = address.replace(/^0x/, "").padStart(64, "0");
		return "0x70a08231" + clean;
	}

	async function refreshBalance() {
		if (!ethereum || !state.isConnected || !state.address || !state.selected || !state.selected.asset) {
			state.balance = null;
			state.hasEnough = null;
			updateAlert();
			return;
		}
		const payload = {
			to: state.selected.asset,
			data: encodeAddressForBalanceOf(state.address),
		};
		const response = await ethereum.request({
			method: "eth_call",
			params: [payload, "latest"],
		});
		const balance = hexToBigInt(response || "0x0");
		state.balance = balance;
		const required = (() => {
			try {
				return BigInt(state.selected.maxAmountRequired || "0");
			} catch {
				return 0n;
			}
		})();
		state.hasEnough = required === 0n ? true : balance >= required;
		updateAlert();
	}

	async function ensureNetwork() {
		if (!ethereum || !requiredChainId) return;
		const chainHex = "0x" + requiredChainId.toString(16);
		try {
			await ethereum.request({
				method: "wallet_switchEthereumChain",
				params: [{ chainId: chainHex }],
			});
		} catch (err) {
			if (err && typeof err === "object" && "code" in err && err.code === 4902 && networkMeta) {
				await ethereum.request({
					method: "wallet_addEthereumChain",
					params: [
						{
							chainId: chainHex,
							chainName: networkMeta.label,
							rpcUrls: [networkMeta.rpcUrl],
							blockExplorerUrls: [networkMeta.explorerUrl],
							nativeCurrency: networkMeta.nativeCurrency,
						},
					],
				});
			} else {
				throw err;
			}
		}
	}

	async function refreshChainId() {
		if (!ethereum) return;
		const chainIdHex = await ethereum.request({ method: "eth_chainId" });
		const active = parseInt(String(chainIdHex), 16);
		if (!Number.isNaN(active)) {
			state.activeChainId = active;
		}
		state.networkMismatch = Boolean(
			requiredChainId && state.activeChainId && requiredChainId !== state.activeChainId,
		);
		updateAlert();
	}

	function friendlyError(error, status, networkLabel) {
		const raw = (error && error.message) || (typeof error === "string" ? error : "");
		const lower = (raw || "").toLowerCase();
		if (lower.includes("insufficient") && (lower.includes("fund") || lower.includes("balance"))) {
			return "Insufficient balance. Add funds to your wallet and try again.";
		}
		if (lower.includes("user rejected") || lower.includes("rejected by user") || lower.includes("user denied")) {
			return "Signature request rejected. Please approve in your wallet to continue.";
		}
		if (lower.includes("wrong network") || lower.includes("unsupported chain") || lower.includes("chain id")) {
			return networkLabel ? "Wrong network. Switch to " + networkLabel + " in your wallet, then retry." : "Wrong network selected.";
		}
		if (lower.includes("expired") || lower.includes("timeout")) {
			return "Payment request expired. Please retry.";
		}
		if (status === 429) return "Too many attempts. Please wait a moment and try again.";
		if (status && status >= 500) return "Service error. Please try again shortly.";
		return raw || "Payment failed. Please try again.";
	}

	async function handlePay() {
		if (state.isPaying) return;
		if (!state.selected) return;
		state.hasAttemptedPay = true;
		setError(null);
		render();

		if (!ethereum) {
			setError("No EVM wallet detected. Install a compatible wallet extension and try again.");
			return;
		}

		try {
			state.isPaying = true;
			updatePayButton();

			if (!state.isConnected || !state.address) {
				const accounts = await ethereum.request({ method: "eth_requestAccounts" });
				state.address = accounts && accounts[0] ? String(accounts[0]) : null;
				state.isConnected = Boolean(state.address);
			}

			await ensureNetwork();
			await refreshChainId();
			await refreshBalance();

			if (state.hasEnough === false) {
				throw new Error("Insufficient balance. Add funds to your wallet and try again.");
			}
			if (state.activeChainId && requiredChainId && state.activeChainId !== requiredChainId) {
				const label = networkMeta ? networkMeta.label : "the required network";
				throw new Error("Wrong network. Please switch to " + label + ".");
			}

			const paymentHeader = await createPaymentHeader(state.selected);
			const resolvedUrl = (() => {
				const params = new URLSearchParams(window.location.search);
				const currentParam = params.get("current");
				if (currentParam) return new URL(currentParam, window.location.origin).toString();
				return new URL(bootstrap.currentUrl, window.location.origin).toString();
			})();

			const response = await fetch(resolvedUrl, {
				method: "GET",
				headers: {
					"X-PAYMENT": paymentHeader,
					Accept: "application/json",
				},
				cache: "no-store",
			});

			if (!response.ok) {
				let errorMessage = "";
				let reason;
				let code;
				if ((response.headers.get("content-type") || "").includes("application/json")) {
					try {
						const data = await response.json();
						errorMessage = data && (data.error || data.message || "");
						reason = data && data.reason;
						code = data && data.code;
					} catch {
						errorMessage = "";
					}
				} else {
					errorMessage = await response.text();
				}
				throw new Error(
					friendlyError(errorMessage || ("Payment failed (" + response.status + ")"), response.status, networkMeta && networkMeta.label),
				);
			}

			state.isPaid = true;
			render();

			const nextUrl = (() => {
				const info = state.info;
				if (info && info.ticker && info.action && info.amount) {
					const search = new URLSearchParams({ paid: "1", action: info.action, amount: info.amount }).toString();
					return "/" + info.ticker + "?" + search;
				}
				return "/";
			})();

			setTimeout(() => {
				try {
					if (window.top && typeof window.top.location.replace === "function") {
						window.top.location.replace(nextUrl);
					} else {
						window.location.href = nextUrl;
					}
				} catch {
					window.location.href = nextUrl;
				}
			}, 450);
		} catch (err) {
			state.isPaying = false;
			const message = friendlyError(err instanceof Error ? err : new Error(String(err)), undefined, networkMeta && networkMeta.label);
			setError(message);
			render();
		}
	}

	function handleCancel() {
		try {
			if (window.top && window.top.history) {
				window.top.history.back();
				return;
			}
		} catch {
			/* noop */
		}
		window.history.back();
	}

	async function bootstrapPaywall() {
		const params = new URLSearchParams(window.location.search);
		const currentParam = params.get("current");
		const resolvedUrl = currentParam || bootstrap.currentUrl;
		state.info = parseInfo(resolvedUrl);
		try {
			const response = await fetch(new URL(resolvedUrl, window.location.origin).toString(), {
				headers: { Accept: "application/json" },
				cache: "no-store",
			});
			const json = await response.json();
			state.requirements = json && Array.isArray(json.accepts) ? json.accepts : [];
			state.selected = selectRequirement(state.requirements);
		} catch {
			state.requirements = [];
			state.selected = null;
			setError("Unable to load payment requirements. Please refresh the page and try again.");
		} finally {
			state.loading = false;
			render();
		}
	}

	if (elements.payButton) {
		elements.payButton.addEventListener("click", handlePay);
	}
	if (elements.cancelButton) {
		elements.cancelButton.addEventListener("click", handleCancel);
	}

	if (ethereum && typeof ethereum.on === "function") {
		ethereum.on("chainChanged", () => {
			refreshChainId();
			refreshBalance().catch(() => undefined);
		});
		ethereum.on("accountsChanged", (accounts) => {
			if (accounts && accounts[0]) {
				state.address = String(accounts[0]);
				state.isConnected = true;
				refreshBalance().catch(() => undefined);
			} else {
				state.isConnected = false;
				state.address = null;
				state.balance = null;
				state.hasEnough = null;
				updateAlert();
			}
			render();
		});
		refreshChainId().catch(() => undefined);
	}

	if (bootstrap.amount && elements.amountValue) {
		const formatted = formatFiat(bootstrap.amount);
		if (formatted) {
			elements.amountValue.textContent = formatted + " " + bootstrap.assetName;
		}
	}

	render();
	bootstrapPaywall().catch(() => {
		state.loading = false;
		setError("Unable to load paywall. Please refresh and try again.");
		render();
	});
})();
