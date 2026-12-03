// Quản lý Strava Webhook push_subscriptions (T2.13, docs/18 §5 & §8.5–8.6):
//   STRAVA_CLIENT_ID=302438 STRAVA_CLIENT_SECRET=... pnpm strava:webhook -- list
//   STRAVA_CLIENT_ID=302438 STRAVA_CLIENT_SECRET=... STRAVA_VERIFY_TOKEN=... STRAVA_WEBHOOK_PATH_SECRET=... pnpm strava:webhook -- create
//   (STRAVA_WEBHOOK_PATH_SECRET phải trùng Worker secret cùng tên; URL in ra console luôn che đoạn secret)
//   STRAVA_CLIENT_ID=302438 STRAVA_CLIENT_SECRET=... pnpm strava:webhook -- delete --id <id>
// Chỉ đọc credentials từ biến môi trường của phiên chạy; TUYỆT ĐỐI không đọc .dev.vars hay ghi secret ra file.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { AppError } from "../shared/errors.ts";
import {
	executeStravaWebhookCommand,
	PROD_STRAVA_APP_ID,
	parseStravaWebhookCli,
	resolveProdWebhookCallbackUrl,
	stripWebhookPathSecret,
	upsertWranglerSubscriptionId,
} from "../shared/strava-webhook-cli.ts";
import { redactWebhookPathSecret } from "../shared/webhooks.ts";

async function main() {
	const wranglerPath = resolve(process.cwd(), "wrangler.jsonc");
	const initialWrangler = existsSync(wranglerPath)
		? readFileSync(wranglerPath, "utf8")
		: undefined;
	const prodCallbackBaseUrl = resolveProdWebhookCallbackUrl(initialWrangler);

	const cmd = parseStravaWebhookCli(process.argv.slice(2), process.env, {
		prodCallbackBaseUrl,
	});
	const result = await executeStravaWebhookCommand(cmd);

	if (result.action === "list") {
		if (result.subscriptions.length === 0) {
			console.log("Strava push_subscriptions: (none)");
			return;
		}
		for (const sub of result.subscriptions) {
			console.log(
				`- id=${sub.id} callback_url=${redactWebhookPathSecret(sub.callback_url)}`,
			);
		}
		return;
	}

	if (result.action === "delete") {
		console.log(
			`OK: deleted Strava webhook subscription id=${result.deletedId}`,
		);
		return;
	}

	console.log(
		`OK: created Strava webhook subscription id=${result.subscriptionId} (${redactWebhookPathSecret(result.callbackUrl)})`,
	);

	if (
		cmd.action === "create" &&
		cmd.writeWrangler &&
		(stripWebhookPathSecret(cmd.callbackUrl) === prodCallbackBaseUrl ||
			cmd.clientId === PROD_STRAVA_APP_ID)
	) {
		const current = readFileSync(wranglerPath, "utf8");
		const updated = upsertWranglerSubscriptionId(
			current,
			result.subscriptionId,
		);
		writeFileSync(wranglerPath, updated, "utf8");
		console.log(
			`Updated wrangler.jsonc vars.STRAVA_SUBSCRIPTION_ID = "${result.subscriptionId}"`,
		);
	} else {
		console.log(
			`Set STRAVA_SUBSCRIPTION_ID=${result.subscriptionId} in your dev environment.`,
		);
	}
}

main().catch((err) => {
	if (err instanceof AppError) {
		console.error(`[${err.code}] ${err.message}`);
	} else {
		console.error(err instanceof Error ? err.name : "UnexpectedError");
	}
	process.exit(1);
});
