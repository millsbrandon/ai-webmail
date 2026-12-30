/** A schedule is immutable UTC; absence means the normal undo-delayed send. */
export function parseSendSchedule(value: unknown): Date | null | undefined {
	if (value === undefined || value === null) return null;
	if (
		typeof value !== "string" ||
		!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
	)
		return undefined;
	const date = new Date(value);
	return Number.isFinite(date.getTime()) && date.toISOString() === value
		? date
		: undefined;
}
export function newSendScheduleAllowed(schedule: Date | null, now: Date) {
	return (
		schedule === null ||
		(schedule > now && schedule.getTime() <= now.getTime() + 90 * 86400000)
	);
}
