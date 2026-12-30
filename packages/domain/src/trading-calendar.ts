export function createTradingCalendar(zone: string) {
	const f = new Intl.DateTimeFormat("en-CA", {
		timeZone: zone,
		calendar: "iso8601",
		numberingSystem: "latn",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
	});
	const parts = (ms: number) => {
		const p = Object.fromEntries(
			f.formatToParts(ms).map((v) => [v.type, v.value]),
		);
		return {
			day: `${p.year}-${p.month}-${p.day}`,
			hour: Number(p.hour),
			minute: Number(p.minute),
			second: Number(p.second),
		};
	};
	// Enumerate observed offsets around the calendar day, then verify each exact wall time.
	// Missing/repeated cutoff wall times fail closed; no implicit DST choice.
	const boundaries = new Map<string, number | null>();
	const boundary = (day: string, minute: number) => {
		const key = `${day}|${minute}`;
		if (boundaries.has(key)) return boundaries.get(key) ?? null;
		const naive = Date.parse(`${day}T00:00:00.000Z`) + minute * 60000;
		const offsets = new Set<number>();
		for (let h = -36; h <= 36; h += 3) {
			const sample = naive + h * 3600000,
				p = parts(sample);
			offsets.add(
				Date.parse(`${p.day}T00:00:00.000Z`) +
					(p.hour * 3600 + p.minute * 60 + p.second) * 1000 -
					sample,
			);
		}
		const candidates = [...offsets]
			.map((offset) => naive - offset)
			.filter((candidate) => {
				const p = parts(candidate);
				return (
					p.day === day && p.hour * 60 + p.minute === minute && p.second === 0
				);
			});
		const result = candidates.length === 1 ? candidates[0] : null;
		boundaries.set(key, result);
		return result;
	};
	return { parts, boundary };
}
