export type PriceQualifiers = {
	currency: string;
	currencyMinorDigits: number;
	tax: "included" | "excluded" | "not_applicable";
	minimumQuantity: number;
};
/** Supported currency convention from the pinned Node/ICU runtime, never guessed from a symbol. */
export function currencyMinorDigits(currency: unknown): number | null {
	if (
		typeof currency !== "string" ||
		!/^[A-Z]{3}$/.test(currency) ||
		!Intl.supportedValuesOf("currency").includes(currency)
	)
		return null;
	const options = new Intl.NumberFormat("en-US", {
		style: "currency",
		currency,
	}).resolvedOptions();
	return options.minimumFractionDigits ?? null;
}
export function validPriceQualifiers(scope: PriceQualifiers) {
	const digits = currencyMinorDigits(scope.currency);
	return (
		digits !== null &&
		digits === scope.currencyMinorDigits &&
		["included", "excluded", "not_applicable"].includes(scope.tax) &&
		Number.isSafeInteger(scope.minimumQuantity) &&
		scope.minimumQuantity >= 1 &&
		scope.minimumQuantity <= 100000
	);
}
