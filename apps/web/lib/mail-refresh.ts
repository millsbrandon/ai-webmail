"use client";

import { useEffect, useState } from "react";

/** Reconcile on a bounded visible-tab interval and after returning online. */
export function useMailRefresh() {
	const [revision, setRevision] = useState(0);
	useEffect(() => {
		const refresh = () => {
			if (document.visibilityState === "visible") setRevision((r) => r + 1);
		};
		const timer = setInterval(refresh, 15000);
		window.addEventListener("online", refresh);
		window.addEventListener("focus", refresh);
		window.addEventListener("pageshow", refresh);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			clearInterval(timer);
			window.removeEventListener("online", refresh);
			window.removeEventListener("focus", refresh);
			window.removeEventListener("pageshow", refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, []);
	return [revision, setRevision] as const;
}
