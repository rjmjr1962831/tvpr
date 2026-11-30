// Routes eligible requests through AnswerShare and passes all other requests to the site.
// Use withAnswerShare(existingMiddleware, { env }) to compose with an existing middleware.
// Required env vars: ANSWERSHARE_TENANT (plain) and ANSWERSHARE_SITE_KEY (mark Sensitive in Vercel).
// Keep config as a literal object in this file because Next.js reads it statically.
// On Next.js 16, rename this file to proxy.ts and the export to proxy.
import { withAnswerShare } from './answershare.js';

// Next.js middleware only guarantees static process.env.NAME references, so never pass process.env as a whole object.
const env = {
  ANSWERSHARE_TENANT: process.env.ANSWERSHARE_TENANT,
  ANSWERSHARE_SITE_KEY: process.env.ANSWERSHARE_SITE_KEY,
  ANSWERSHARE_EDGE: process.env.ANSWERSHARE_EDGE,
  ANSWERSHARE_PROBE: process.env.ANSWERSHARE_PROBE,
  ANSWERSHARE_EXTRA_NEVER_PREFIXES: process.env.ANSWERSHARE_EXTRA_NEVER_PREFIXES,
  ANSWERSHARE_CLIENT_IP_HEADER: process.env.ANSWERSHARE_CLIENT_IP_HEADER,
};

export const middleware = withAnswerShare(undefined, { env });
export const config = {
  matcher: ['/((?!_next/static|_next/image|_next/data|favicon.ico).*)'],
};
