import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";
import { resetApi, server } from "./server";

configure({ asyncUtilTimeout: 5_000 });

class NoopWebSocket {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSING = 2;
	static readonly CLOSED = 3;
	readonly url: string;
	readyState = NoopWebSocket.CONNECTING;
	onopen: ((ev: Event) => unknown) | null = null;
	onmessage: ((ev: MessageEvent) => unknown) | null = null;
	onerror: ((ev: Event) => unknown) | null = null;
	onclose: ((ev: CloseEvent) => unknown) | null = null;
	constructor(url: string | URL) {
		this.url = String(url);
	}
	send(_data: string): void {}
	close(code = 1000, reason = ""): void {
		if (this.readyState === NoopWebSocket.CLOSED) return;
		this.readyState = NoopWebSocket.CLOSED;
		this.onclose?.(new CloseEvent("close", { code, reason }));
	}
}

const OriginalWebSocket = globalThis.WebSocket;

// msw chặn mọi request; request lạ → lỗi để test không âm thầm gọi mạng thật.
beforeAll(() => {
	Object.defineProperty(globalThis, "WebSocket", {
		configurable: true,
		writable: true,
		value: NoopWebSocket,
	});
	server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => {
	cleanup();
	Object.defineProperty(globalThis, "WebSocket", {
		configurable: true,
		writable: true,
		value: NoopWebSocket,
	});
	server.resetHandlers();
	resetApi();
});
afterAll(() => {
	Object.defineProperty(globalThis, "WebSocket", {
		configurable: true,
		writable: true,
		value: OriginalWebSocket,
	});
	server.close();
});
