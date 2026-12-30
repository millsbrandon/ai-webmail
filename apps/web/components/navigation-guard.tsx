"use client";
import { useEffect } from "react";

let locked = false;
let restoring = false;
export function isNavigationLocked() {
	return locked || restoring;
}
export function setNavigationLocked(value: boolean) {
	locked = value;
}
export const navigationRecoveryEvent = "webmail-navigation-recovery";
export const navigationBlockedEvent = "webmail-navigation-blocked";
/** Index all app-router history entries, including routes outside the inbox.
 * A blocked traversal is reversed without replacing its destination entry.
 * Full-document departures use the browser's beforeunload protection.
 */
export function NavigationGuard() {
	useEffect(() => {
		let cancelled = false;
		let uninstall = () => {};
		let correction: ReturnType<typeof setTimeout> | undefined;
		let retries = 0;
		let position = Number.isSafeInteger(window.history.state?.webmailPosition)
			? window.history.state.webmailPosition
			: 0;
		const reconcile = () => {
			const current = window.history.state?.webmailPosition;
			if (!Number.isSafeInteger(current) || current === position) {
				restoring = false;
				return;
			}
			if (retries++ < 20) {
				window.history.go(position - current);
				// A competing full-document traversal may cancel go without a pop.
				correction = setTimeout(reconcile, 50);
			} else {
				window.dispatchEvent(new Event(navigationRecoveryEvent));
			}
		};
		const pop = (event: PopStateEvent) => {
			const next = event.state?.webmailPosition;
			if (!Number.isSafeInteger(next)) return;
			if (locked || restoring) {
				event.stopImmediatePropagation();
				clearTimeout(correction);
				if (!restoring) retries = 0;
				restoring = next !== position;
				if (restoring) {
					window.dispatchEvent(new Event(navigationBlockedEvent));
					// Recompute from the latest observed entry after queued traversals.
					// A reversal can itself land short when another Back was queued.
					correction = setTimeout(reconcile, 0);
				}
				return;
			}
			position = next;
		};
		const unload = (event: BeforeUnloadEvent) => {
			if (locked) {
				event.preventDefault();
				event.returnValue = "";
			}
		};
		window.addEventListener("popstate", pop, true);
		window.addEventListener("beforeunload", unload);
		queueMicrotask(() => {
			if (cancelled) return;
			const originalPush = window.history.pushState;
			const originalReplace = window.history.replaceState;
			originalReplace.call(
				window.history,
				{ ...window.history.state, webmailPosition: position },
				"",
				window.location.href,
			);
			const push: History["pushState"] = (data, title, url) => {
				if (restoring) {
					window.dispatchEvent(new Event(navigationBlockedEvent));
					return;
				}
				const next = position + 1;
				originalPush.call(
					window.history,
					{ ...data, webmailPosition: next },
					title,
					url,
				);
				position = next;
			};
			const replace: History["replaceState"] = (data, title, url) => {
				if (restoring) return;
				originalReplace.call(
					window.history,
					{ ...data, webmailPosition: position },
					title,
					url,
				);
			};
			window.history.pushState = push;
			window.history.replaceState = replace;
			uninstall = () => {
				if (window.history.pushState === push)
					window.history.pushState = originalPush;
				if (window.history.replaceState === replace)
					window.history.replaceState = originalReplace;
			};
		});
		return () => {
			cancelled = true;
			restoring = false;
			clearTimeout(correction);
			window.removeEventListener("popstate", pop, true);
			window.removeEventListener("beforeunload", unload);
			uninstall();
		};
	}, []);
	return null;
}
