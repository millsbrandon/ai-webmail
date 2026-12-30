/** Resolve wall-clock minutes in this device's timezone, including repeated DST times. */
export function localSendCandidates(value: string): string[] {
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return [];
	const [year, month, day, hour, minute] = value.split(/[-T:]/).map(Number);
	const wall = Date.UTC(year, month - 1, day, hour, minute);
	if (!Number.isFinite(wall)) return [];
	const candidates: string[] = [];
	for (let offset = -840; offset <= 840; offset++) {
		const d = new Date(wall + offset * 60000);
		if (
			d.getFullYear() === year &&
			d.getMonth() === month - 1 &&
			d.getDate() === day &&
			d.getHours() === hour &&
			d.getMinutes() === minute
		)
			candidates.push(d.toISOString());
	}
	return candidates;
}
export function describeSendTime(iso: string) {
	const label = new Intl.DateTimeFormat(undefined, {
		dateStyle: "full",
		timeStyle: "long",
	}).format(new Date(iso));
	const offset = new Intl.DateTimeFormat("en", { timeZoneName: "longOffset" })
		.formatToParts(new Date(iso))
		.find((part) => part.type === "timeZoneName")?.value;
	return `${label} (${offset})`;
}
