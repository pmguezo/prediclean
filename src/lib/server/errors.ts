export class ValidationError extends Error {
	field?: string;
	constructor(message: string, field?: string) {
		super(message);
		this.field = field;
	}
}

/** A write refused because the data changed underneath (stale baseline, concurrent acceptance). */
export class ConflictError extends Error {
	details?: unknown;
	constructor(message: string, details?: unknown) {
		super(message);
		this.details = details;
	}
}
