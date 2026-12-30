"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	isNavigationLocked,
	navigationBlockedEvent,
	navigationRecoveryEvent,
	setNavigationLocked,
} from "../components/navigation-guard";
import {
	emptyInboxRoute,
	type InboxRoute,
	inboxHref,
	parseInboxRoute,
} from "./inbox-route";
export type InboxNavigate = (
	patch: Partial<InboxRoute> | ((route: InboxRoute) => InboxRoute),
	mode?: "push" | "replace",
) => void;
export function useInboxRoute(locked: boolean) {
	const [navigation, setNavigation] = useState({
		route: emptyInboxRoute,
		invalid: false,
		ready: false,
		sequence: 0,
		mode: "external" as "external" | "push" | "replace",
	});
	const [notice, setNotice] = useState("");

	const lock = useRef(locked);
	lock.current = locked;
	useEffect(() => {
		setNavigationLocked(locked);
		if (!isNavigationLocked()) setNotice("");
		return () => setNavigationLocked(false);
	}, [locked]);
	useEffect(() => {
		setNavigation((previous) => ({
			...parseInboxRoute(window.location.search),
			ready: true,
			sequence: previous.sequence + 1,
			mode: "external",
		}));
		const pop = () => {
			if (lock.current) return;
			setNotice("");
			setNavigation((previous) => ({
				...parseInboxRoute(window.location.search),
				ready: true,
				sequence: previous.sequence + 1,
				mode: "external",
			}));
		};
		const blocked = () => {
			setNotice(
				"Finish or close your current edit before navigating history. Your work is preserved.",
			);
		};
		const recovery = () =>
			setNotice(
				"Your edit remains open, but browser history could not return automatically. Save or close your edit before reloading the inbox.",
			);
		window.addEventListener(navigationRecoveryEvent, recovery);
		window.addEventListener("popstate", pop);
		window.addEventListener(navigationBlockedEvent, blocked);
		return () => {
			window.removeEventListener(navigationRecoveryEvent, recovery);
			window.removeEventListener("popstate", pop);
			window.removeEventListener(navigationBlockedEvent, blocked);
		};
	}, []);
	useEffect(() => {
		if (!navigation.ready || navigation.mode === "external") return;
		const href = inboxHref(navigation.route);
		if (href === window.location.pathname + window.location.search) return;
		window.history[navigation.mode === "push" ? "pushState" : "replaceState"](
			{ ...window.history.state },
			"",
			href,
		);
	}, [navigation]);
	const navigate = useCallback<InboxNavigate>((patch, mode = "push") => {
		if (lock.current || isNavigationLocked()) {
			window.dispatchEvent(new Event(navigationBlockedEvent));
			return;
		}
		setNotice("");
		setNavigation((previous) => ({
			...previous,
			route:
				typeof patch === "function"
					? patch(previous.route)
					: { ...previous.route, ...patch },
			invalid: false,
			sequence: previous.sequence + 1,
			mode,
		}));
	}, []);
	return { ...navigation, navigate, notice };
}
