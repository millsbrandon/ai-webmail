import { createTradingCalendar } from "./trading-calendar";

const object = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number): v is string =>
	typeof v === "string" &&
	!!v.trim() &&
	Buffer.byteLength(v) <= max &&
	Buffer.from(v).toString("utf8") === v &&
	!Array.from(v).some(
		(c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
	);
const key = (v: unknown): v is string =>
	typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(v);
const venueKey = (v: unknown): v is string =>
	typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(v);
const instant = (v: unknown): v is string =>
	typeof v === "string" &&
	v >= "1900-01-01" &&
	v < "2200-01-01" &&
	Number.isFinite(Date.parse(v)) &&
	new Date(v).toISOString() === v;
const date = (v: unknown): v is string =>
	typeof v === "string" &&
	/^\d{4}-\d{2}-\d{2}$/.test(v) &&
	instant(`${v}T00:00:00.000Z`);
const nextDay = (v: string) =>
	new Date(Date.parse(`${v}T00:00:00.000Z`) + 86400000)
		.toISOString()
		.slice(0, 10);
function reference(v: unknown): v is string {
	if (!text(v, 1000)) return false;
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) {
		try {
			const u = new URL(v);
			return (
				u.protocol === "https:" &&
				!u.username &&
				!u.password &&
				!u.search &&
				!u.hash
			);
		} catch {
			return false;
		}
	}
	return !/[\r\n]/.test(v);
}
export type CalendarOccurrence = {
	id: string;
	tradingDate: string;
	startsAt: string;
	endsAt: string;
	evidenceReference: string;
};
export type CalendarCoverage = {
	tradingDate: string;
	state: "no_events" | "events";
	occurrenceIds: string[];
};
export type CalendarEvidence = {
	venueId: string;
	timezone: string;
	cutoffMinute: number;
	sourceDescription: string;
	sourceReference: string;
	observedAt: string;
	freshUntil: string;
	coverage: CalendarCoverage[];
	occurrences: CalendarOccurrence[];
};
/** An explicitly attested manual calendar, not independent source verification. Missing dates remain unknown. */
export function parseCalendarEvidence(v: unknown): CalendarEvidence | null {
	if (
		!object(v) ||
		Object.keys(v).some(
			(k) =>
				![
					"venueId",
					"timezone",
					"cutoffMinute",
					"sourceDescription",
					"sourceReference",
					"observedAt",
					"freshUntil",
					"coverage",
					"occurrences",
				].includes(k),
		) ||
		!venueKey(v.venueId) ||
		!text(v.timezone, 100) ||
		!Number.isSafeInteger(v.cutoffMinute) ||
		Number(v.cutoffMinute) < 0 ||
		Number(v.cutoffMinute) > 1439 ||
		!text(v.sourceDescription, 1000) ||
		!reference(v.sourceReference) ||
		!instant(v.observedAt) ||
		!instant(v.freshUntil) ||
		Date.parse(v.freshUntil) <= Date.parse(v.observedAt) ||
		Date.parse(v.freshUntil) - Date.parse(v.observedAt) > 86400000 ||
		!Array.isArray(v.coverage) ||
		!v.coverage.length ||
		v.coverage.length > 366 ||
		!Array.isArray(v.occurrences) ||
		v.occurrences.length > 100
	)
		return null;
	let calendar: ReturnType<typeof createTradingCalendar>;
	try {
		calendar = createTradingCalendar(v.timezone);
	} catch {
		return null;
	}
	const coverage: CalendarCoverage[] = [],
		occurrences: CalendarOccurrence[] = [];
	const dates = new Set<string>(),
		ids = new Set<string>();
	for (const d of v.coverage) {
		if (
			!object(d) ||
			Object.keys(d).some(
				(k) => !["tradingDate", "state", "occurrenceIds"].includes(k),
			) ||
			!date(d.tradingDate) ||
			dates.has(d.tradingDate) ||
			!["no_events", "events"].includes(d.state as string) ||
			!Array.isArray(d.occurrenceIds) ||
			d.occurrenceIds.length > 100 ||
			!d.occurrenceIds.every(key) ||
			new Set(d.occurrenceIds).size !== d.occurrenceIds.length ||
			(d.state === "no_events"
				? d.occurrenceIds.length !== 0
				: d.occurrenceIds.length === 0)
		)
			return null;
		try {
			if (
				calendar.boundary(d.tradingDate, Number(v.cutoffMinute)) === null ||
				calendar.boundary(nextDay(d.tradingDate), Number(v.cutoffMinute)) ===
					null
			)
				return null;
		} catch {
			return null;
		}
		dates.add(d.tradingDate);
		coverage.push({
			tradingDate: d.tradingDate,
			state: d.state as CalendarCoverage["state"],
			occurrenceIds: [...d.occurrenceIds].sort(),
		});
	}
	for (const e of v.occurrences) {
		if (
			!object(e) ||
			Object.keys(e).some(
				(k) =>
					![
						"id",
						"tradingDate",
						"startsAt",
						"endsAt",
						"evidenceReference",
					].includes(k),
			) ||
			!key(e.id) ||
			ids.has(e.id) ||
			!date(e.tradingDate) ||
			!dates.has(e.tradingDate) ||
			!instant(e.startsAt) ||
			!instant(e.endsAt) ||
			Date.parse(e.startsAt) >= Date.parse(e.endsAt) ||
			!reference(e.evidenceReference)
		)
			return null;
		const a = calendar.boundary(e.tradingDate, Number(v.cutoffMinute)),
			b = calendar.boundary(nextDay(e.tradingDate), Number(v.cutoffMinute));
		if (
			a === null ||
			b === null ||
			Date.parse(e.startsAt) < a ||
			Date.parse(e.endsAt) > b
		)
			return null;
		ids.add(e.id);
		occurrences.push({
			id: e.id,
			tradingDate: e.tradingDate,
			startsAt: e.startsAt,
			endsAt: e.endsAt,
			evidenceReference: e.evidenceReference,
		});
	}
	for (const d of coverage) {
		const events = occurrences
			.filter((e) => e.tradingDate === d.tradingDate)
			.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
		if (
			JSON.stringify(events.map((e) => e.id).sort()) !==
			JSON.stringify(d.occurrenceIds)
		)
			return null;
		if (events.some((e, i) => i > 0 && e.startsAt < events[i - 1].endsAt))
			return null;
	}
	const result = {
		venueId: v.venueId,
		timezone: v.timezone,
		cutoffMinute: Number(v.cutoffMinute),
		sourceDescription: v.sourceDescription,
		sourceReference: v.sourceReference,
		observedAt: v.observedAt,
		freshUntil: v.freshUntil,
		coverage: coverage.sort((a, b) =>
			a.tradingDate.localeCompare(b.tradingDate),
		),
		occurrences: occurrences.sort((a, b) =>
			a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
		),
	};
	return Buffer.byteLength(JSON.stringify(result)) <= 200000 ? result : null;
}
