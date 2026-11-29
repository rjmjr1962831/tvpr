export const VERSION: string;

export function normalizePath(path: string): string;
export function isNeverPath(path: string, extra?: string[]): boolean;
export function isLayerPath(path: string): boolean;
export function matchesBot(userAgent: string | null | undefined): boolean;
export function queryAllowsForward(rawQuery: string): boolean;
export function classify(
	request: Request,
	extra?: string[],
): { type: string; path?: string; [key: string]: unknown };
export function resetBreaker(): void;

export interface AnswerShareEnv {
	ANSWERSHARE_TENANT?: string;
	ANSWERSHARE_SITE_KEY?: string;
	ANSWERSHARE_EDGE?: string;
	ANSWERSHARE_PROBE?: string;
	ANSWERSHARE_EXTRA_NEVER_PREFIXES?: string;
	ANSWERSHARE_CLIENT_IP_HEADER?: string;
}

export interface AnswerShareOptions {
	env?: AnswerShareEnv;
	fetch?: typeof fetch;
}

export function answershare(
	request: Request,
	options?: AnswerShareOptions,
): Promise<Response | undefined>;

export function withAnswerShare<E = unknown>(
	next?: (request: Request, event: E) => unknown,
	options?: AnswerShareOptions,
): (request: Request, event: E) => Promise<unknown>;
