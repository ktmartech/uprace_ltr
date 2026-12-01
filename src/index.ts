import { type HealthResponse, healthResponseSchema } from "@shared/health";
import { Hono } from "hono";
import { type Env, envConfigMiddleware } from "./env";

export const app = new Hono<{ Bindings: Env }>();

// Middleware đầu tiên: kiểm tra cấu hình & secrets một lần mỗi isolate (T1.2)
app.use("*", envConfigMiddleware);

app.get("/api/health", (c) => {
	const payload: HealthResponse = healthResponseSchema.parse({ ok: true });
	return c.json(payload);
});

export default {
	fetch: app.fetch,
} satisfies ExportedHandler<Env>;
