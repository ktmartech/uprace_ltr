import { type HealthResponse, healthResponseSchema } from "@shared/health";
import { Hono } from "hono";
import type { Env } from "./env";

export const app = new Hono<{ Bindings: Env }>();

app.get("/api/health", (c) => {
	const payload: HealthResponse = healthResponseSchema.parse({ ok: true });
	return c.json(payload);
});

export default {
	fetch: app.fetch,
} satisfies ExportedHandler<Env>;
