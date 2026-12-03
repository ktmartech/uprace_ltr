import {
	executeStravaWebhookCommand,
	extractWranglerAppUrl,
	PROD_STRAVA_APP_ID,
	PROD_WEBHOOK_CALLBACK_URL,
	parseStravaWebhookCli,
	resolveProdWebhookCallbackUrl,
	STRAVA_PUSH_SUBSCRIPTIONS_URL,
	stripWebhookPathSecret,
	upsertWranglerSubscriptionId,
} from "@shared/strava-webhook-cli";
import { redactWebhookPathSecret } from "@shared/webhooks";
import { describe, expect, it } from "vitest";

const SAMPLE_WRANGLER_JSONC = `{
\t"name": "ltr",
\t// Giữ nguyên comment JSONC
\t"vars": {
\t\t"APP_URL": "https://ltr.uprace.workers.dev",
\t\t"DEFAULT_TZ": "Asia/Ho_Chi_Minh"
\t}
}`;

describe("T2.13 — pnpm strava:webhook CLI parser, HTTP client & wrangler.jsonc updater (unit)", () => {
	const prodEnv = {
		STRAVA_CLIENT_ID: PROD_STRAVA_APP_ID,
		STRAVA_CLIENT_SECRET: "SUPER_SECRET_CLIENT_CANARY",
		STRAVA_VERIFY_TOKEN: "SUPER_SECRET_VERIFY_CANARY",
	};
	const PATH_SECRET = "PathSecretCanary_0123456789abcdef";
	const prodCreateEnv = { ...prodEnv, STRAVA_WEBHOOK_PATH_SECRET: PATH_SECRET };

	it("1) parses list, create (default prod URL), and delete commands while enforcing prod app 302438 guardrails", () => {
		const listCmd = parseStravaWebhookCli(["--", "list"], prodEnv);
		expect(listCmd).toEqual({
			action: "list",
			clientId: PROD_STRAVA_APP_ID,
			clientSecret: "SUPER_SECRET_CLIENT_CANARY",
		});

		const createCmd = parseStravaWebhookCli(["create"], prodCreateEnv);
		expect(createCmd).toEqual({
			action: "create",
			clientId: PROD_STRAVA_APP_ID,
			clientSecret: "SUPER_SECRET_CLIENT_CANARY",
			verifyToken: "SUPER_SECRET_VERIFY_CANARY",
			callbackUrl: `${PROD_WEBHOOK_CALLBACK_URL}/${PATH_SECRET}`,
			writeWrangler: true,
		});

		// Review S1: callback prod bắt buộc có secret trong path
		expect(() => parseStravaWebhookCli(["create"], prodEnv)).toThrow(
			/STRAVA_WEBHOOK_PATH_SECRET/,
		);
		expect(() =>
			parseStravaWebhookCli(["create"], {
				...prodEnv,
				STRAVA_WEBHOOK_PATH_SECRET: "too-short",
			}),
		).toThrow(/24-128/);

		const deleteCmd = parseStravaWebhookCli(
			["--", "delete", "--id", "120475"],
			prodEnv,
		);
		expect(deleteCmd).toEqual({
			action: "delete",
			clientId: PROD_STRAVA_APP_ID,
			clientSecret: "SUPER_SECRET_CLIENT_CANARY",
			subscriptionId: 120_475,
		});

		// Chặn đăng ký localhost, plain http, gắn nhầm app dev lên prod URL, hoặc gắn app prod 302438 vào tunnel dev
		expect(() =>
			parseStravaWebhookCli(
				["create", "--callback-url", "https://localhost:8787/webhooks/strava"],
				prodEnv,
			),
		).toThrow(/localhost/);

		expect(() =>
			parseStravaWebhookCli(
				[
					"create",
					"--callback-url",
					"http://ltr.uprace.workers.dev/webhooks/strava",
				],
				prodEnv,
			),
		).toThrow(/https/);

		expect(() =>
			parseStravaWebhookCli(["create"], {
				...prodCreateEnv,
				STRAVA_CLIENT_ID: "999999",
			}),
		).toThrow(/302438/);

		expect(() =>
			parseStravaWebhookCli(
				[
					"create",
					"--callback-url",
					"https://dev-tunnel.trycloudflare.com/webhooks/strava",
				],
				prodEnv,
			),
		).toThrow(/separate dev app/);
	});

	it("1b) strips and redacts the secret path segment so it never reaches console output", () => {
		const url = `${PROD_WEBHOOK_CALLBACK_URL}/${PATH_SECRET}`;
		expect(stripWebhookPathSecret(url)).toBe(PROD_WEBHOOK_CALLBACK_URL);
		expect(stripWebhookPathSecret(PROD_WEBHOOK_CALLBACK_URL)).toBe(
			PROD_WEBHOOK_CALLBACK_URL,
		);
		const redacted = redactWebhookPathSecret(url);
		expect(redacted).not.toContain(PATH_SECRET);
		expect(redacted).toBe(`${PROD_WEBHOOK_CALLBACK_URL}/[REDACTED]`);
	});

	it("2) executes list, create, and delete against Strava push_subscriptions and never leaks secrets on upstream errors", async () => {
		const listRes = await executeStravaWebhookCommand(
			{
				action: "list",
				clientId: PROD_STRAVA_APP_ID,
				clientSecret: "SUPER_SECRET_CLIENT_CANARY",
			},
			async (input) => {
				const url = new URL(String(input));
				expect(`${url.origin}${url.pathname}`).toBe(
					STRAVA_PUSH_SUBSCRIPTIONS_URL,
				);
				expect(url.searchParams.get("client_id")).toBe(PROD_STRAVA_APP_ID);
				expect(url.searchParams.get("client_secret")).toBe(
					"SUPER_SECRET_CLIENT_CANARY",
				);
				return Response.json([
					{ id: 120_475, callback_url: PROD_WEBHOOK_CALLBACK_URL },
				]);
			},
		);
		expect(listRes).toEqual({
			action: "list",
			subscriptions: [{ id: 120_475, callback_url: PROD_WEBHOOK_CALLBACK_URL }],
		});

		const createRes = await executeStravaWebhookCommand(
			{
				action: "create",
				clientId: PROD_STRAVA_APP_ID,
				clientSecret: "SUPER_SECRET_CLIENT_CANARY",
				verifyToken: "SUPER_SECRET_VERIFY_CANARY",
				callbackUrl: PROD_WEBHOOK_CALLBACK_URL,
				writeWrangler: true,
			},
			async (input, init) => {
				expect(String(input)).toBe(STRAVA_PUSH_SUBSCRIPTIONS_URL);
				expect(init?.method).toBe("POST");
				const body = new URLSearchParams(String(init?.body ?? ""));
				expect(body.get("callback_url")).toBe(PROD_WEBHOOK_CALLBACK_URL);
				expect(body.get("verify_token")).toBe("SUPER_SECRET_VERIFY_CANARY");
				return Response.json({ id: 120_475 }, { status: 201 });
			},
		);
		expect(createRes).toEqual({
			action: "create",
			subscriptionId: 120_475,
			callbackUrl: PROD_WEBHOOK_CALLBACK_URL,
		});

		const deleteRes = await executeStravaWebhookCommand(
			{
				action: "delete",
				clientId: PROD_STRAVA_APP_ID,
				clientSecret: "SUPER_SECRET_CLIENT_CANARY",
				subscriptionId: 120_475,
			},
			async (input, init) => {
				const url = new URL(String(input));
				expect(url.pathname).toBe("/api/v3/push_subscriptions/120475");
				expect(init?.method).toBe("DELETE");
				return new Response(null, { status: 204 });
			},
		);
		expect(deleteRes).toEqual({ action: "delete", deletedId: 120_475 });

		// Khi Strava trả lỗi 400/401, thông báo lỗi không bao giờ chứa client_secret hay verify_token
		let caughtMessage = "";
		try {
			await executeStravaWebhookCommand(
				{
					action: "create",
					clientId: PROD_STRAVA_APP_ID,
					clientSecret: "SUPER_SECRET_CLIENT_CANARY",
					verifyToken: "SUPER_SECRET_VERIFY_CANARY",
					callbackUrl: PROD_WEBHOOK_CALLBACK_URL,
					writeWrangler: true,
				},
				async () =>
					new Response(
						'{"message":"Bad Request","secret":"SUPER_SECRET_CLIENT_CANARY"}',
						{ status: 400 },
					),
			);
		} catch (err) {
			caughtMessage = (err as Error).message;
		}
		expect(caughtMessage).toContain("400");
		expect(caughtMessage).not.toContain("SUPER_SECRET_CLIENT_CANARY");
		expect(caughtMessage).not.toContain("SUPER_SECRET_VERIFY_CANARY");
	});

	it("3) inserts and updates STRAVA_SUBSCRIPTION_ID in wrangler.jsonc while preserving comments", () => {
		const inserted = upsertWranglerSubscriptionId(
			SAMPLE_WRANGLER_JSONC,
			120_475,
		);
		expect(inserted).toContain("// Giữ nguyên comment JSONC");
		expect(inserted).toContain('"STRAVA_SUBSCRIPTION_ID": "120475"');

		const updated = upsertWranglerSubscriptionId(inserted, 987_654);
		expect(updated).toContain('"STRAVA_SUBSCRIPTION_ID": "987654"');
		expect(updated).not.toContain("120475");
	});

	it("4) supports custom CLB domain migration (T5.12 / docs/22 §6.1) via wrangler APP_URL or --allow-custom-target without exposing path secret in argv", () => {
		const customWrangler = SAMPLE_WRANGLER_JSONC.replace(
			"https://ltr.uprace.workers.dev",
			"https://race.clbchaybo.vn/",
		);
		expect(extractWranglerAppUrl(customWrangler)).toBe(
			"https://race.clbchaybo.vn",
		);
		const resolvedBase = resolveProdWebhookCallbackUrl(customWrangler);
		expect(resolvedBase).toBe("https://race.clbchaybo.vn/webhooks/strava");

		// Sau khi sửa APP_URL trong wrangler.jsonc (Bước 2 docs/22 §6.1), `create` tự dùng domain mới + nối secret từ env
		const fromWranglerCmd = parseStravaWebhookCli(["create"], prodCreateEnv, {
			prodCallbackBaseUrl: resolvedBase,
		});
		expect(fromWranglerCmd).toEqual({
			action: "create",
			clientId: PROD_STRAVA_APP_ID,
			clientSecret: "SUPER_SECRET_CLIENT_CANARY",
			verifyToken: "SUPER_SECRET_VERIFY_CANARY",
			callbackUrl: `https://race.clbchaybo.vn/webhooks/strava/${PATH_SECRET}`,
			writeWrangler: true,
		});

		// Khi truyền --allow-custom-target --callback-url không kèm secret trên argv, CLI tự nối STRAVA_WEBHOOK_PATH_SECRET từ env
		const explicitDomainCmd = parseStravaWebhookCli(
			[
				"--",
				"create",
				"--allow-custom-target",
				"--callback-url",
				"https://race.clbchaybo.vn/webhooks/strava",
			],
			prodCreateEnv,
		);
		expect(explicitDomainCmd).toEqual({
			action: "create",
			clientId: PROD_STRAVA_APP_ID,
			clientSecret: "SUPER_SECRET_CLIENT_CANARY",
			verifyToken: "SUPER_SECRET_VERIFY_CANARY",
			callbackUrl: `https://race.clbchaybo.vn/webhooks/strava/${PATH_SECRET}`,
			writeWrangler: true,
		});

		// App prod 302438 dùng --allow-custom-target nhưng quên đặt STRAVA_WEBHOOK_PATH_SECRET vẫn bị chặn tuyệt đối
		expect(() =>
			parseStravaWebhookCli(
				[
					"create",
					"--allow-custom-target",
					"--callback-url",
					"https://race.clbchaybo.vn/webhooks/strava",
				],
				prodEnv,
			),
		).toThrow(/STRAVA_WEBHOOK_PATH_SECRET/);
	});
});
