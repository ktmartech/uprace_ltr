import { createContext, useContext } from "react";

interface ConsentDialogContextValue {
	openConsentDialog: () => void;
}

export const ConsentDialogContext = createContext<ConsentDialogContextValue>({
	openConsentDialog: () => {},
});

export function useConsentDialog(): ConsentDialogContextValue {
	return useContext(ConsentDialogContext);
}
