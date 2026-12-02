import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { eventKeys, fetchMe, giveConsent, logout } from "@/lib/api";

export const meQueryKey = ["me"] as const;

export function useMe() {
	return useQuery({ queryKey: meQueryKey, queryFn: fetchMe });
}

export function useGiveConsent() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: giveConsent,
		onSuccess: async (me) => {
			client.setQueryData(meQueryKey, me);
			await client.invalidateQueries({ queryKey: eventKeys.all });
		},
	});
}

export function useLogout() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: logout,
		onSuccess: () => {
			client.setQueryData(meQueryKey, null);
			client.removeQueries({ queryKey: eventKeys.all });
		},
	});
}
