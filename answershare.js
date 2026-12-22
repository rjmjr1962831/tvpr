export const VERSION = '1.0.1';
const DEFAULT_EDGE = 'https://edge.answershare.com';
const MAX_MCP_BODY = 64 * 1024;
// IndexNow key verification file: /<key>.txt (the edge decides whether the key exists; any miss falls through to the origin).
const INDEXNOW_KEY_PATH_RE = /^\/([A-Za-z0-9-]{8,128})\.txt$/;

const LAYER_PATHS = new Set([
	'/llms.txt',
	'/llms-full.txt',
	'/ai-content-index.json',
	'/.well-known/mcp.json',
	'/.well-known/mcp/server-card.json',
	'/sitemap-geo.xml',
	'/for-ai',
	'/mcp',
]);

const FIXED_BOT_PATTERNS = [
	'GPTBot',
	'OAI-SearchBot',
	'ChatGPT-User',
	'ClaudeBot',
	'Claude-User',
	'Claude-SearchBot',
	'anthropic-ai',
	'PerplexityBot',
	'Perplexity-User',
	'Google-Extended',
	'GoogleOther',
	'Applebot-Extended',
	'Bytespider',
	'CCBot',
	'Amazonbot',
	'meta-externalagent',
	'meta-externalfetcher',
	'FacebookExternalHit',
	'DuckAssistBot',
	'MistralAI-User',
	'cohere-ai',
	'YouBot',
	'Diffbot',
	'AnswerShareBot',
];

const LINK_PREVIEW_PATTERNS = [
	'facebookexternalhit',
	'facebot',
	'twitterbot',
	'slackbot',
	'linkedinbot',
	'whatsapp',
	'discordbot',
	'telegrambot',
	'pinterestbot',
	'redditbot',
	'embedly',
	'imessage',
	'apple-linkpreview',
	'applenewsbot',
];

const STATIC_EXTENSIONS = new Set([
	'css', 'js', 'mjs', 'map', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico',
	'woff', 'woff2', 'ttf', 'otf', 'eot', 'mp4', 'webm', 'mp3', 'wav', 'pdf', 'zip', 'gz',
	'xml', 'txt', 'json',
]);

const NEVER_PREFIXES = [
	'/login',
	'/logout',
	'/register',
	'/signup',
	'/account',
	'/accounts',
	'/my-account',
	'/cart',
	'/checkout',
	'/checkouts',
	'/orders',
	'/admin',
	'/wp-admin',
	'/wp-login.php',
	'/wp-json',
	'/xmlrpc.php',
	'/api',
	'/graphql',
	'/oauth',
	'/auth',
	'/cdn-cgi',
	'/.well-known/acme-challenge',
	'/password',
	'/reset',
	'/pubshare',
	// Retain the WordPress plugin's additional origin-only safety prefixes.
	'/wp-signup.php',
	'/wp-activate.php',
	'/wp-register.php',
	'/wp-content',
	'/wp-includes',
	'/wp-cron.php',
	'/feed',
];

function decodePathPass(value) {
	try {
		return decodeURIComponent(value);
	} catch {
		// Preserve malformed escapes while decoding valid percent-encoded bytes.
		return value.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
	}
}

export function normalizePath(path) {
	let value = String(path ?? '');
	value = decodePathPass(decodePathPass(value));
	value = value.split(/[?#]/, 1)[0].toLowerCase().replace(/\\/g, '/');

	const segments = [];
	for (const rawSegment of value.split('/')) {
		const segment = rawSegment.split(';', 1)[0].replace(/[\x00-\x1f\x7f]/g, '').trim();
		if (segment === '' || segment === '.' || segment === 'index.php') {
			continue;
		}
		if (segment === '..') {
			segments.pop();
			continue;
		}
		segments.push(segment.trim());
	}

	return `/${segments.join('/')}`;
}

function hasPrefix(path, prefix) {
	return path === prefix || path.startsWith(`${prefix}/`);
}

export function isNeverPath(path, extraNeverPrefixes = []) {
	const normalizedPath = normalizePath(path);
	const prefixes = NEVER_PREFIXES.concat(
		Array.isArray(extraNeverPrefixes) ? extraNeverPrefixes : String(extraNeverPrefixes ?? '').split(',')
	);

	return prefixes.some((prefix) => {
		const normalizedPrefix = normalizePath(prefix);
		return normalizedPrefix !== '/' && hasPrefix(normalizedPath, normalizedPrefix);
	});
}

export function isLayerPath(path) {
	return LAYER_PATHS.has(normalizePath(path));
}

export function matchesBot(userAgent) {
	const ua = String(userAgent ?? '').toLowerCase();

	if (LINK_PREVIEW_PATTERNS.some((pattern) => ua.includes(pattern))) {
		return false;
	}
	// Applebot-Extended is a fixed crawler; ordinary Applebot link previews are not.
	if (ua.includes('applebot') && !ua.includes('applebot-extended')) {
		return false;
	}

	return FIXED_BOT_PATTERNS.some((pattern) => ua.includes(pattern.toLowerCase()));
}

export function queryAllowsForward(rawQuery) {
	const query = String(rawQuery ?? '').replace(/^\?/, '');
	for (const pair of query.split('&')) {
		if (pair === '') {
			continue;
		}
		const equals = pair.indexOf('=');
		const rawKey = equals === -1 ? pair : pair.slice(0, equals);
		let key;
		try {
			// URLSearchParams would also translate "+" to a space; the plugin's rawurldecode does not.
			key = decodeURIComponent(rawKey);
		} catch {
			return false;
		}
		if (key.includes('[') || !/^(utm_[a-z0-9_]+|gclid|fbclid|msclkid|srsltid|ref)$/.test(key)) {
			return false;
		}
	}
	return true;
}

function requestParts(request) {
	const requestUrl = new URL(request.url);
	const rawUrl = request.url;
	const questionMark = rawUrl.indexOf('?');
	const rawQuery = questionMark === -1 ? '' : rawUrl.slice(questionMark + 1).split('#', 1)[0];

	return {
		path: requestUrl.pathname,
		query: rawQuery,
		method: String(request.method ?? 'GET').toUpperCase(),
		userAgent: request.headers.get('user-agent') ?? '',
	};
}

export function classify(request, extraNeverPrefixes = []) {
	const parts = requestParts(request);
	const normalizedPath = normalizePath(parts.path);

	if (isNeverPath(normalizedPath, extraNeverPrefixes)) {
		return { type: 'passthrough', path: normalizedPath };
	}

	if (isIndexNowKeyPath(normalizedPath)) {
		return ['GET', 'HEAD'].includes(parts.method)
			? { type: 'layer', path: normalizedPath }
			: { type: 'passthrough', path: normalizedPath };
	}

	if (LAYER_PATHS.has(normalizedPath)) {
		const allowedMethod = parts.method === 'GET'
			|| parts.method === 'HEAD'
			|| (normalizedPath === '/mcp' && ['POST', 'DELETE', 'OPTIONS'].includes(parts.method));
		if (allowedMethod) {
			return { type: 'layer', path: normalizedPath };
		}
		return { type: 'passthrough', path: normalizedPath };
	}

	if (
		['GET', 'HEAD'].includes(parts.method)
		&& matchesBot(parts.userAgent)
		&& !hasStaticExtension(normalizedPath)
		&& queryAllowsForward(parts.query)
	) {
		return { type: 'page', path: normalizedPath };
	}

	return { type: 'passthrough', path: normalizedPath };
}

function isIndexNowKeyPath(path) {
	return INDEXNOW_KEY_PATH_RE.test(path) && !LAYER_PATHS.has(path);
}

function hasStaticExtension(path) {
	const basename = normalizePath(path).split('/').pop() ?? '';
	const dot = basename.lastIndexOf('.');
	if (dot === -1) {
		return false;
	}
	return STATIC_EXTENSIONS.has(basename.slice(dot + 1).toLowerCase());
}

function bounded(value, length) {
	return String(value ?? '').replace(/[\r\n]/g, '').slice(0, length);
}

function getEdgeBase(env) {
	const configured = env.ANSWERSHARE_EDGE === undefined
		? DEFAULT_EDGE
		: String(env.ANSWERSHARE_EDGE);
	let url;

	try {
		url = new URL(configured);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' || !url.host) {
		return null;
	}
	return url.origin;
}

function validConfiguration(env) {
	const tenant = typeof env.ANSWERSHARE_TENANT === 'string' ? env.ANSWERSHARE_TENANT.trim() : '';
	const siteKey = typeof env.ANSWERSHARE_SITE_KEY === 'string' ? env.ANSWERSHARE_SITE_KEY.trim() : '';
	const edge = getEdgeBase(env);
	const probe = env.ANSWERSHARE_PROBE;

	if (!/^[a-z0-9-]{1,64}$/.test(tenant) || !/^[!-~]{1,256}$/.test(siteKey) || !edge) {
		return null;
	}
	if (probe !== undefined && !/^[A-Za-z0-9._:-]{1,64}$/.test(String(probe))) {
		return null;
	}

	return { tenant, siteKey, edge, probe: probe === undefined ? null : String(probe) };
}

// Headers that carry credentials, visitor-controlled values, or AnswerShare's own configuration never supply the client IP.
const CLIENT_IP_HEADER_DENYLIST = new Set([
	'authorization',
	'proxy-authorization',
	'cookie',
	'set-cookie',
	'user-agent',
	'referer',
	'origin',
	'host',
	'forwarded',
]);
const CLIENT_IP_HEADER_DENIED_PREFIXES = ['x-forwarded-', 'x-answershare-'];

function clientIpHeaderName(env) {
	const configured = env.ANSWERSHARE_CLIENT_IP_HEADER;
	if (typeof configured !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(configured)) {
		return null;
	}
	const name = configured.toLowerCase();
	if (CLIENT_IP_HEADER_DENYLIST.has(name) || CLIENT_IP_HEADER_DENIED_PREFIXES.some((prefix) => name.startsWith(prefix))) {
		return null;
	}
	return name;
}

function extraPrefixes(env) {
	return typeof env.ANSWERSHARE_EXTRA_NEVER_PREFIXES === 'string'
		? env.ANSWERSHARE_EXTRA_NEVER_PREFIXES.split(',').map((prefix) => prefix.trim()).filter(Boolean)
		: [];
}

function isJsonLayer(path) {
	return path.endsWith('.json');
}

function corsHeaders(path) {
	const headers = new Headers({
		'Access-Control-Allow-Origin': '*',
		'Access-Control-Allow-Headers': path === '/mcp'
			? 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version'
			: 'Content-Type, Accept',
		'Access-Control-Allow-Methods': path === '/mcp'
			? 'GET, HEAD, POST, DELETE, OPTIONS'
			: 'GET, HEAD, OPTIONS',
	});
	return headers;
}

function copyPageHeaders(edgeHeaders, requestUrl, headers) {
	for (const name of ['Content-Language', 'Last-Modified', 'ETag']) {
		const value = edgeHeaders.get(name);
		if (value !== null) {
			headers.set(name, bounded(value, 256));
		}
	}

	const link = edgeHeaders.get('Link') ?? '';
	const canonicalLinks = [];
	for (const match of link.matchAll(/<([^>]+)>\s*([^,]*)/g)) {
		if (!/\brel\s*=\s*(?:"[^"]*\bcanonical\b[^"]*"|'[^']*\bcanonical\b[^']*'|canonical)(?:\s|$)/i.test(match[2])) {
			continue;
		}
		try {
			const target = new URL(match[1], requestUrl);
			if (
				(target.protocol === 'https:' || target.protocol === 'http:')
				&& target.host.toLowerCase() === requestUrl.host.toLowerCase()
			) {
				canonicalLinks.push(`<${target.href}>; rel="canonical"`);
			}
		} catch {
			// Invalid Link targets are not emitted.
		}
	}
	if (canonicalLinks.length) {
		headers.set('Link', canonicalLinks.join(', '));
	} else {
		// A served AI variant always names the human page as canonical.
		headers.set('Link', `<https://${requestUrl.host}${requestUrl.pathname}>; rel="canonical"`);
	}
}

function makeServedResponse(edgeResponse, path, type, request, timer) {
	const status = edgeResponse.status;
	if (!EDGE_OK_STATUS(status)) {
		return null;
	}
	// An IndexNow key file is served only on a 200; a 404/410 must fall through to the client origin, never mask its own files.
	if (isIndexNowKeyPath(path) && status !== 200) {
		return null;
	}
	if (edgeResponse.headers.has('Location') || edgeResponse.headers.has('Set-Cookie')) {
		return null;
	}

	const headers = new Headers();
	if (type === 'page') {
		headers.set('Content-Type', 'text/html; charset=utf-8');
		// Never cache the AI variant under a human URL: the connector is the counter, and a site CDN must not store it
		// (same rationale as the serve-bot-pages rewrite-origin exemption, geoai-85wbz).
		headers.set('Cache-Control', 'private, no-store, max-age=0');
		headers.set('Vary', 'User-Agent');
		headers.set('Content-Security-Policy', 'sandbox');
		headers.set('X-Content-Type-Options', 'nosniff');
		headers.set('Referrer-Policy', 'no-referrer');
		headers.set('X-AnswerShare', `served; v=${VERSION}`);
		copyPageHeaders(edgeResponse.headers, new URL(request.url), headers);
	} else {
		if (path === '/llms.txt' || path === '/llms-full.txt') {
			headers.set('Content-Type', 'text/plain; charset=utf-8');
		} else if (path === '/mcp') {
			headers.set(
				'Content-Type',
				(edgeResponse.headers.get('Content-Type') ?? '').trim().toLowerCase() === 'text/event-stream'
					? 'text/event-stream'
					: 'application/json',
			);
		} else if (isJsonLayer(path)) {
			headers.set('Content-Type', 'application/json');
		} else if (path === '/sitemap-geo.xml') {
			headers.set('Content-Type', 'application/xml');
		} else if (path === '/for-ai') {
			headers.set('Content-Type', 'text/html; charset=utf-8');
		} else {
			headers.set('Content-Type', 'text/plain; charset=utf-8');
		}

		headers.set('X-Content-Type-Options', 'nosniff');
		headers.set('Referrer-Policy', 'no-referrer');
		headers.set(
			'Content-Security-Policy',
			path === '/for-ai'
				? "sandbox; default-src 'none'; img-src https: data:; style-src 'unsafe-inline'"
				: "sandbox; default-src 'none'",
		);
		headers.set(
			'Cache-Control',
			path === '/for-ai' ? 'private, no-store' : path === '/mcp' ? 'no-store' : 'public, max-age=300',
		);

		if (path === '/mcp' || isJsonLayer(path)) {
			for (const [name, value] of corsHeaders(path)) {
				headers.set(name, value);
			}
		}
	}

	const noBody = request.method.toUpperCase() === 'HEAD' || status === 204 || status === 205;
	let body = null;
	if (!noBody && edgeResponse.body) {
		// Keep the deadline running until the body is fully streamed; the abort errors a stalled stream.
		body = edgeResponse.body.pipeThrough(new TransformStream({ flush() { clearTimeout(timer); } }));
	}
	return new Response(body, { status, headers });
}

async function readMcpBody(request) {
	if (!request.body) {
		return { body: null, tooLarge: false };
	}

	const reader = request.clone().body.getReader();
	const chunks = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			size += value.byteLength;
			if (size > MAX_MCP_BODY) {
				reader.cancel().catch(() => {});
				return { body: null, tooLarge: true };
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}

	const joined = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		joined.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return { body: joined, tooLarge: false };
}

function buildEdgeHeaders(request, configuration, classification, env) {
	const requestUrl = new URL(request.url);
	const headers = new Headers({
		'X-AnswerShare-Tenant': configuration.tenant,
		'X-AnswerShare-Site-Key': configuration.siteKey,
		'X-AnswerShare-Connector': `vercel/${VERSION}`,
		'X-Forwarded-Host': bounded(requestUrl.host, 255),
		'X-Forwarded-Proto': 'https',
		'X-Forwarded-Uri': bounded(`${requestUrl.pathname}${requestUrl.search}`, 2000),
		'X-Forwarded-Method': bounded(request.method.toUpperCase(), 16),
		'X-Forwarded-User-Agent': bounded(request.headers.get('User-Agent') ?? '', 512),
	});

	for (const name of ['Accept', 'Accept-Language']) {
		const value = request.headers.get(name);
		if (value !== null) {
			headers.set(name, bounded(value, 512));
		}
	}

	if (configuration.probe !== null) {
		headers.set('X-AnswerShare-Probe', configuration.probe);
	}
	if (classification.type === 'page' || classification.path === '/mcp') {
		const headerName = clientIpHeaderName(env);
		let ip = headerName === null ? null : request.headers.get(headerName);
		// A configured header that is missing or not an IP address falls back to the Vercel-set headers.
		if (ip === null || !/^[0-9a-fA-F:.]{3,64}$/.test(ip)) {
			ip = request.headers.get('x-real-ip');
			if (ip === null) {
				ip = request.headers.get('x-forwarded-for')?.split(',', 1)[0].trim() ?? null;
			}
		}
		if (ip !== null && /^[0-9a-fA-F:.]{3,64}$/.test(ip)) {
			headers.set('X-Forwarded-For', bounded(ip, 64));
		}
	}

	return headers;
}

function addMcpHeaders(request, headers) {
	for (const name of ['Content-Type', 'Accept', 'Mcp-Session-Id', 'Mcp-Protocol-Version']) {
		const value = request.headers.get(name);
		if (value !== null) {
			headers.set(name, bounded(value, 512));
		}
	}
}

let configWarningLogged = false;

// In-isolate circuit breaker: 5 consecutive edge failures open it for 300 s.
const BREAKER_THRESHOLD = 5;
const BREAKER_OPEN_MS = 300_000;
const breaker = { failures: 0, openUntil: 0 };

export function resetBreaker() {
	breaker.failures = 0;
	breaker.openUntil = 0;
	configWarningLogged = false;
}

function breakerOpen() {
	return Date.now() < breaker.openUntil;
}

function recordEdgeResult(ok) {
	if (ok) {
		breaker.failures = 0;
		return;
	}
	breaker.failures += 1;
	if (breaker.failures >= BREAKER_THRESHOLD) {
		breaker.openUntil = Date.now() + BREAKER_OPEN_MS;
		breaker.failures = 0;
	}
}

// The edge HTTP method is GET, HEAD or POST; the real method travels in X-Forwarded-Method.
function edgeHttpMethod(method) {
	return method === 'GET' || method === 'HEAD' ? method : 'POST';
}

// Some runtimes reject the cache option; probing the Request constructor decides before any request is sent.
const CACHE_OPTION_SUPPORTED = (() => {
	try {
		new Request('https://answershare.invalid/', { cache: 'no-store' });
		return true;
	} catch {
		return false;
	}
})();

const EDGE_OK_STATUS = (status) => (status >= 200 && status <= 299) || status === 404 || status === 410;

export async function answershare(request, options = {}) {
	try {
		const env = options.env ?? globalThis.process?.env ?? {};
		const configuration = validConfiguration(env);
		if (!configuration) {
			if (!configWarningLogged) {
				configWarningLogged = true;
				try {
					console.warn('AnswerShare connector disabled: ANSWERSHARE_TENANT, ANSWERSHARE_SITE_KEY, ANSWERSHARE_EDGE or ANSWERSHARE_PROBE is missing or invalid');
				} catch {
					// Logging must not affect request handling.
				}
			}
			return undefined;
		}

		let classification;
		try {
			classification = classify(request, extraPrefixes(env));
		} catch {
			return undefined;
		}
		if (classification.type === 'passthrough') {
			return undefined;
		}

		const path = classification.path;
		const method = request.method.toUpperCase();

		if (classification.type === 'layer' && path === '/mcp' && method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: corsHeaders(path) });
		}
		if (breakerOpen()) {
			return undefined;
		}

		const isMcp = classification.type === 'layer' && path === '/mcp';
		let body;
		if (isMcp && method === 'POST') {
			const declared = Number(request.headers.get('Content-Length'));
			if (Number.isFinite(declared) && declared > MAX_MCP_BODY) {
				return undefined;
			}
			const result = await readMcpBody(request).catch(() => ({ body: null, tooLarge: true }));
			if (result.tooLarge) {
				return undefined;
			}
			body = result.body ?? undefined;
		}

		const headers = buildEdgeHeaders(request, configuration, classification, env);
		if (isMcp) {
			addMcpHeaders(request, headers);
		}

		const controller = new AbortController();
		const timeout = isMcp ? 20_000 : classification.type === 'layer' ? 6_000 : 3_000;
		const timer = setTimeout(() => controller.abort(), timeout);
		if (typeof timer === 'object' && timer.unref) timer.unref();
		let keepTimer = false;

		const edgeFetch = options.fetch ?? globalThis.fetch;
		try {
			const init = {
				method: edgeHttpMethod(method),
				headers,
				body,
				redirect: 'manual',
				signal: controller.signal,
			};
			if (CACHE_OPTION_SUPPORTED) {
				init.cache = 'no-store';
			}
			let edgeResponse;
			try {
				edgeResponse = await edgeFetch(`${configuration.edge}/v1/route`, init);
			} catch (error) {
				if (
					!(error instanceof TypeError)
					|| !/cache/i.test(String(error?.message ?? ''))
					|| controller.signal.aborted
					|| body !== undefined
					|| !('cache' in init)
				) {
					throw error;
				}
				const retryInit = { ...init };
				delete retryInit.cache;
				edgeResponse = await edgeFetch(`${configuration.edge}/v1/route`, retryInit);
			}

			const result = (edgeResponse.headers.get('X-AnswerShare-Result') ?? '').toLowerCase();
			// The edge fails open (204 pass, or a stale-served 200) on upstream trouble and names the absorbed cause in
			// X-AnswerShare-Error; that still counts as an edge failure for the breaker.
			const absorbedError = (edgeResponse.headers.get('X-AnswerShare-Error') ?? '') !== '';
			const healthy = EDGE_OK_STATUS(edgeResponse.status) && (result === 'served' || result === 'pass');
			recordEdgeResult(healthy && !absorbedError);
			if (!healthy || result !== 'served') {
				return undefined;
			}

			let served = null;
			try {
				served = makeServedResponse(edgeResponse, path, classification.type, request, timer);
				keepTimer = served !== null && served.body !== null;
			} catch {
				served = null;
			}
			return served ?? undefined;
		} catch {
			recordEdgeResult(false);
			return undefined;
		} finally {
			if (!keepTimer) clearTimeout(timer);
		}
	} catch {
		return undefined;
	}
}

export function withAnswerShare(next, options = {}) {
	return async (request, event) => (await answershare(request, options)) ?? (next ? next(request, event) : undefined);
}
