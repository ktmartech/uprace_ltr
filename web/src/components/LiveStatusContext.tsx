import {
	createContext,
	type ReactNode,
	useContext,
	useMemo,
	useState,
} from "react";

export type LiveConnectionStatus = "idle" | "ws" | "polling";

interface LiveStatusContextValue {
	status: LiveConnectionStatus;
	setStatus: (status: LiveConnectionStatus) => void;
}

const LiveStatusContext = createContext<LiveStatusContextValue>({
	status: "idle",
	setStatus: () => {},
});

export interface LiveStatusProviderProps {
	initialStatus?: LiveConnectionStatus;
	children: ReactNode;
}

/**
 * Trạng thái kết nối BXH thời gian thực hiển thị trên topbar (`LIVE · WS` / `Cập nhật 30 s`).
 * Hook `useLeaderboardLive` (T3.11c) gọi `setStatus` khi mở/đóng WebSocket hoặc chuyển sang poll.
 */
export function LiveStatusProvider({
	initialStatus = "idle",
	children,
}: LiveStatusProviderProps) {
	const [status, setStatus] = useState<LiveConnectionStatus>(initialStatus);
	const value = useMemo(() => ({ status, setStatus }), [status]);

	return (
		<LiveStatusContext.Provider value={value}>
			{children}
		</LiveStatusContext.Provider>
	);
}

export function useLiveStatus(): LiveStatusContextValue {
	return useContext(LiveStatusContext);
}
