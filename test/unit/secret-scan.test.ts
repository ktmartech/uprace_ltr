import { findSecretLeaks } from "@shared/secret-scan";
import { describe, expect, it } from "vitest";

// T1.0 — "không secret nào nằm trong repo" (docs/17 §6, rule 02/07).
// Token mẫu ghép lúc chạy (`${"cfat"}_…`) để chính file này không bị `pnpm check:secrets` bắt.
describe("findSecretLeaks (unit)", () => {
	const scan = (path: string, content = "") =>
		findSecretLeaks([{ path, content }]);

	it.each([
		".dev.vars",
		"web/.env",
		".env.production",
		"keys/server.pem",
		"clb-race-backup-20261203T190000Z.sql.enc",
		"tmp/clb-race-backup.sql.enc.sha256",
		"backup.sql",
		"restored-prod.sql",
	])("flags forbidden file %s", (path) => {
		expect(scan(path)).toEqual([
			{ path, line: 0, rule: "forbidden-file", masked: "" },
		]);
	});

	it("allows committed schema, migration, seed SQL, and example env files", () => {
		expect(
			findSecretLeaks([
				{
					path: ".dev.vars.example",
					content: "TOKEN_ENC_KEY=\nSESSION_SECRET=\n",
				},
				{ path: "docs/schema.sql", content: "CREATE TABLE users (id INT);" },
				{
					path: "migrations/0001_init.sql",
					content: "CREATE TABLE events (id INT);",
				},
				{ path: "seed/dev.sql", content: "INSERT INTO events VALUES (1);" },
			]),
		).toEqual([]);
	});

	it("detects real-looking secret assignments and masks the value", () => {
		const findings = scan(
			"src/config.ts",
			'const a = 1;\nSESSION_SECRET="Zq8vN3kP0w9rT5yL2mX7cB4hJ6dF1sGa"\n',
		);
		expect(findings).toHaveLength(1);
		expect(findings[0]).toMatchObject({
			path: "src/config.ts",
			line: 2,
			rule: "assignment:SESSION_SECRET",
		});
		expect(findings[0]?.masked).toBe("Zq8v…(32)");
		expect(JSON.stringify(findings)).not.toContain(
			"Zq8vN3kP0w9rT5yL2mX7cB4hJ6dF1sGa",
		);
	});

	it("detects known token prefixes (Cloudflare, GitHub, private keys)", () => {
		const rules = scan(
			"notes.md",
			[
				`token ${"cfat"}_FAKEexampleTOKENfakeEXAMPLE0123456789`,
				`gh ${"ghp"}_abcdefghijklmnopqrstuvwxyz0123456789`,
				`-----BEGIN RSA ${"PRIVATE"} KEY-----`,
			].join("\n"),
		).map((f) => f.rule);
		expect(rules).toEqual([
			"cloudflare-api-token",
			"github-token",
			"private-key",
		]);
	});

	it("ignores test fixtures and placeholders", () => {
		const content = [
			'STRAVA_CLIENT_SECRET: "test-strava-client-secret",',
			'TOKEN_ENC_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",',
			'access_token: "plain-access-token",',
			"client_secret=your_client_secret_here",
			'refresh_token: opts.refresh ?? "refresh-SECRET-1"',
		].join("\n");
		expect(scan("test/fixture.ts", content)).toEqual([]);
	});

	it("does not flag code references, only literal values", () => {
		const content = [
			"client_secret: this.clientSecret,",
			"STRAVA_CLIENT_SECRET: record.STRAVA_CLIENT_SECRET,",
			"access_token: tokens.access_token,",
			"TOKEN_ENC_KEY: tokenEncKeySchema,",
		].join("\n");
		expect(scan("src/x.ts", content)).toEqual([]);
	});

	it("flags env-file style lines without quotes", () => {
		const findings = scan(
			"deploy/notes.txt",
			"export STRAVA_CLIENT_SECRET=a3f9c1e7b2d84f60a1c5e9b7d3f2a8c4e6b1d9f0\n",
		);
		expect(findings.map((f) => f.rule)).toEqual([
			"assignment:STRAVA_CLIENT_SECRET",
		]);
	});

	it("handles CRLF and reports correct 1-based line numbers", () => {
		const findings = scan(
			"a.txt",
			"x\r\ny\r\nCLOUDFLARE_API_TOKEN=Rk2mPq9ZtW4xYb7NcV1sLd8Hf3Gj6Ka0\r\n",
		);
		expect(findings.map((f) => f.line)).toEqual([3]);
	});

	it("detects OPS_TOKEN literal assignments and masks the secret (T5.2)", () => {
		const secret = ["Qp9w", "M4kR", "8vT2", "nL6x", "B3cH", "7dF1"].join("");
		const findings = scan(
			"src/ops.ts",
			`const x = { OPS_TOKEN: "${secret}" };`,
		);
		expect(findings).toHaveLength(1);
		expect(findings[0]).toMatchObject({
			path: "src/ops.ts",
			line: 1,
			rule: "assignment:OPS_TOKEN",
		});
		expect(JSON.stringify(findings)).not.toContain(secret);
	});

	it("detects BACKUP_PASSPHRASE leaks (including multi-word passphrases with spaces) while ignoring GitHub Actions secret expressions (T5.3)", () => {
		const passphrase = ["Kp9!wM4@", "rT8#vN2$", "xL6%bC3^", "hF7&dG1*"].join(
			"",
		);
		const spacedPassphrase = [
			"horse battery",
			"staple purple",
			"monkey 2026!",
		].join(" ");
		const findings = scan(
			"scripts/leak.sh",
			[
				`BACKUP_PASSPHRASE: ${"$"}{{ secrets.BACKUP_PASSPHRASE }}`,
				"# BACKUP_PASSPHRASE=",
				`export BACKUP_PASSPHRASE=${passphrase}`,
				`BACKUP_PASSPHRASE="${spacedPassphrase}"`,
			].join("\n"),
		);
		expect(findings).toHaveLength(2);
		expect(findings[0]).toMatchObject({
			path: "scripts/leak.sh",
			line: 3,
			rule: "assignment:BACKUP_PASSPHRASE",
		});
		expect(findings[1]).toMatchObject({
			path: "scripts/leak.sh",
			line: 4,
			rule: "assignment:BACKUP_PASSPHRASE",
		});
		expect(JSON.stringify(findings)).not.toContain(passphrase);
		expect(JSON.stringify(findings)).not.toContain(spacedPassphrase);
	});
});
