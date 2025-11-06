"use strict";

const { copyFileSync, mkdirSync } = require("node:fs");
const { dirname, resolve } = require("node:path");

const assets = ["paywall.html", "paywall.css", "paywall.client.js"];

for (const asset of assets) {
	const source = resolve(__dirname, "..", "src", asset);
	const target = resolve(__dirname, "..", "dist", asset);
	mkdirSync(dirname(target), { recursive: true });
	copyFileSync(source, target);
}
