/**
 * Quét secret trong các file của repo (T1.0 — "không secret nào nằm trong repo", docs/17 §6).
 * Hàm thuần, không đụng fs: script `scripts/check-secrets.mjs` đọc file rồi gọi hàm này.
 * Chỉ là lưới an toàn nhanh; gitleaks vẫn là công cụ đầy đủ.
 */

export interface ScannedFile {
	path: string;
	content: string;
}

export interface SecretFinding {
	path: string;
	/** 1-based; 0 = cả file (file bị cấm theo tên). */
	line: number;
	rule: string;
	/** Giá trị đã che, chỉ giữ 4 ký tự đầu — không bao giờ in secret ra log. */
	masked: string;
}

/** File không bao giờ được commit (chứa secret thật hoặc bản sao lưu/dump DB theo quy ước dự án). */
const FORBIDDEN_FILE =
	/(^|\/)(\.dev\.vars|\.env(\.[^/]*)?|[^/]*\.pem|[^/]*\.key|[^/]*\.sql\.enc(\.sha256)?|(?:backup|restored?|dump)[^/]*\.sql)$/i;
const ALLOWED_FILE = /(^|\/)(\.dev\.vars\.example|\.env\.example)$/;

/** Tiền tố token đã biết. */
const TOKEN_PATTERNS: { rule: string; re: RegExp }[] = [
	{ rule: "cloudflare-api-token", re: /\bcfat_[A-Za-z0-9]{30,}/g },
	{
		rule: "github-token",
		re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g,
	},
	{ rule: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/g },
	{ rule: "private-key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
];

/**
 * Gán giá trị cho tên secret của dự án. Chỉ tính khi giá trị là chuỗi literal trong nháy
 * (`TOKEN_ENC_KEY: "..."`) hoặc dòng kiểu file env (`SESSION_SECRET=...`) — tham chiếu trong
 * code như `client_secret: this.clientSecret` không phải secret.
 */
const SECRET_NAMES =
	"STRAVA_CLIENT_SECRET|STRAVA_VERIFY_TOKEN|STRAVA_WEBHOOK_PATH_SECRET|ATHLETE_HASH_KEY|SESSION_SECRET|TOKEN_ENC_KEY|OPS_TOKEN|BACKUP_PASSPHRASE|CLOUDFLARE_API_TOKEN|client_secret|refresh_token|access_token";
const SECRET_VALUE_BODY =
	"[A-Za-z0-9+/_\\-.=!@#%^&*~][A-Za-z0-9+/_\\-.=!@#%^&*~$]{15,}";
const QUOTED_ASSIGNMENT = new RegExp(
	String.raw`\b(${SECRET_NAMES})\b["']?\s*[:=]\s*(["'\`])(${SECRET_VALUE_BODY})\2`,
	"gi",
);
const QUOTED_PASSPHRASE_WITH_SPACES =
	/\b(BACKUP_PASSPHRASE)\b["']?\s*[:=]\s*(["'`])((?!\2)[\x21-\x7e](?:(?!\2)[\x20-\x7e]){14,}(?!\2)[\x21-\x7e])\2/gi;
const ENV_LINE_ASSIGNMENT = new RegExp(
	String.raw`^\s*(?:export\s+)?(${SECRET_NAMES})\s*=\s*(${SECRET_VALUE_BODY})\s*$`,
	"gi",
);

/** Giá trị rõ ràng là giả: test/ví dụ, placeholder, toàn một ký tự (vd khoá 32 byte 0x00). */
function isPlaceholder(value: string): boolean {
	const v = value.toLowerCase();
	if (
		/(test|example|dummy|placeholder|changeme|your[_-]|xxx|xyz|fake|mock|secret-|-secret|secret_|plain-|vitest|never_leak)/.test(
			v,
		)
	) {
		return true;
	}
	const core = value.replace(/=+$/, "");
	return core.length > 0 && new Set(core).size <= 2;
}

function mask(value: string): string {
	return `${value.slice(0, 4)}…(${value.length})`;
}

export function findSecretLeaks(files: ScannedFile[]): SecretFinding[] {
	const findings: SecretFinding[] = [];

	for (const file of files) {
		const path = file.path.replace(/\\/g, "/");
		if (FORBIDDEN_FILE.test(path) && !ALLOWED_FILE.test(path)) {
			findings.push({ path, line: 0, rule: "forbidden-file", masked: "" });
			continue;
		}

		const lines = file.content.split(/\r?\n/);
		lines.forEach((text, i) => {
			for (const { rule, re } of TOKEN_PATTERNS) {
				for (const m of text.matchAll(re)) {
					findings.push({ path, line: i + 1, rule, masked: mask(m[0]) });
				}
			}
			const assignments = [
				...[...text.matchAll(QUOTED_ASSIGNMENT)].map((m) => [m[1], m[3]]),
				...[...text.matchAll(QUOTED_PASSPHRASE_WITH_SPACES)]
					.filter((m) => (m[3] ?? "").includes(" "))
					.map((m) => [m[1], m[3]]),
				...[...text.matchAll(ENV_LINE_ASSIGNMENT)].map((m) => [m[1], m[2]]),
			];
			for (const [name = "", value = ""] of assignments) {
				if (!isPlaceholder(value)) {
					findings.push({
						path,
						line: i + 1,
						rule: `assignment:${name.toUpperCase()}`,
						masked: mask(value),
					});
				}
			}
		});
	}
	return findings;
}
