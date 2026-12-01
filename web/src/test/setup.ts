import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";
import { resetApi, server } from "./server";

// msw chặn mọi request; request lạ → lỗi để test không âm thầm gọi mạng thật.
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
	cleanup();
	server.resetHandlers();
	resetApi();
});
afterAll(() => server.close());
