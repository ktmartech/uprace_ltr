import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import type { Env as AppEnv } from "../src/env";

declare global {
	namespace Cloudflare {
		interface Env extends AppEnv {
			TEST_MIGRATIONS: D1Migration[];
			SCHEMA_SQL: string;
			MIGRATION_SQL: string;
			DEV_SEED_SQL: string;
			PILOT_EVENT_JSON: string;
			STATIC_HEADERS: string;
			D1_BACKUP_WORKFLOW_YML: string;
			DEPLOY_WORKFLOW_YML: string;
			OPENSSL_CLI_PROBE: {
				available: boolean;
				samplePlaintext: string;
				samplePassphrase: string;
				specialCharsPassphrase: string;
				ciphertextB64: string;
				cliRoundtripMatched: boolean;
				cliSaltsRandomized: boolean;
				specialCharsRoundtripMatched: boolean;
				cliWrongPassphraseRejected: boolean;
			};
		}
	}
}
