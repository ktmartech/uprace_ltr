import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchMe, giveConsent, logout } from "@/lib/api";

export const meQueryKey = ["me"] as const;

export function useMe() {
	return useQuery({ queryKey: meQueryKey, queryFn: fetchMe });
}

export function useGiveConsent() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: giveConsent,
		onSuccess: (me) => client.setQueryData(meQueryKey, me),
	});
}

export function useLogout() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: logout,
		onSuccess: () => client.setQueryData(meQueryKey, null),
	});
}
