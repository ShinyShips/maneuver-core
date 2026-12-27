import type { Handler } from '@netlify/functions';

type Provider = 'tba' | 'nexus' | 'match13' | 'statbotics';

const TBA_BASE_URL = 'https://www.thebluealliance.com/api/v3';
const NEXUS_BASE_URL = 'https://frc.nexus/api/v1';
const BASE_URLS: Record<Provider, string> = {
  tba: TBA_BASE_URL,
  nexus: NEXUS_BASE_URL,
  match13: 'https://actions.match13.com',
  statbotics: 'https://api.statbotics.io/v3',
};

// These answers are the same for everyone, and every device at an event asks for them.
const SHARED_PROVIDERS: Provider[] = ['match13', 'statbotics'];
const SHARED_SECONDS = 5 * 60;
const MAX_SHARED_ANSWERS = 50;
const sharedAnswers = new Map<string, { expiresAt: number; body: string }>();

const match13Allowed = [
  /^\/v1\/events\/\d{4}[a-z0-9]+\/teams$/,
  /^\/v1\/years\/\d{4}\/teams\?page=\d{1,2}&limit=1000$/,
];

const statboticsAllowed = [/^\/team_events\?event=\d{4}[a-z0-9]+$/];

const tbaAllowed = [
  /^\/events\/\d+(?:\/simple)?$/,
  /^\/event\/[a-z0-9]+\/matches(?:\/simple)?$/i,
  /^\/event\/[a-z0-9]+\/teams\/keys$/i,
  /^\/match\/[a-z0-9_]+$/i,
];

const nexusAllowed = [
  /^\/events$/,
  /^\/event\/[a-z0-9]+$/i,
  /^\/event\/[a-z0-9]+\/pits$/i,
  /^\/event\/[a-z0-9]+\/map$/i,
];

function isAllowedEndpoint(provider: Provider, endpoint: string): boolean {
  const rules = {
    tba: tbaAllowed,
    nexus: nexusAllowed,
    match13: match13Allowed,
    statbotics: statboticsAllowed,
  }[provider];
  return rules.some(rule => rule.test(endpoint));
}

function getServerApiKey(provider: Provider): string | undefined {
  if (provider === 'tba') {
    return process.env.TBA_API_KEY || process.env.TBA_AUTH_KEY || process.env.VITE_TBA_API_KEY;
  }
  if (provider === 'match13') return process.env.MATCH13_API_KEY;
  if (provider === 'statbotics') return undefined;
  return process.env.NEXUS_API_KEY || process.env.NEXUS_AUTH_KEY || process.env.VITE_NEXUS_API_KEY;
}

export const handler: Handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, X-Client-Api-Key',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Content-Type': 'application/json',
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'GET') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  try {
    const provider = (event.queryStringParameters?.provider || '').toLowerCase() as Provider;
    const endpoint = event.queryStringParameters?.endpoint || '';

    if (!Object.hasOwn(BASE_URLS, provider)) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid provider' }) };
    }

    if (!endpoint.startsWith('/') || !isAllowedEndpoint(provider, endpoint)) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Endpoint not allowed' }) };
    }

    const isShared = SHARED_PROVIDERS.includes(provider);
    const sharedHeaders = {
      ...headers,
      'Netlify-CDN-Cache-Control': `public, durable, max-age=${SHARED_SECONDS}`,
    };
    const answerId = `${provider}:${endpoint}`;
    const shared = sharedAnswers.get(answerId);
    if (shared && shared.expiresAt > Date.now()) {
      return { statusCode: 200, headers: sharedHeaders, body: shared.body };
    }

    const overrideKey = isShared ? undefined : event.headers['x-client-api-key'] || event.headers['X-Client-Api-Key'];
    const apiKey = overrideKey || getServerApiKey(provider);

    if (!apiKey && provider === 'match13') {
      return {
        statusCode: 503,
        headers,
        body: JSON.stringify({ error: 'match13 is not set up on this server. Set MATCH13_API_KEY.' }),
      };
    }
    if (!apiKey && provider !== 'statbotics') {
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({
          error: `${provider.toUpperCase()} API key not configured on server. Set ${provider === 'tba' ? 'TBA_API_KEY (preferred) or TBA_AUTH_KEY (or VITE_TBA_API_KEY for local dev)' : 'NEXUS_API_KEY (preferred) or NEXUS_AUTH_KEY (or VITE_NEXUS_API_KEY for local dev)'}`,
        }),
      };
    }

    const upstreamHeaders: Record<string, string> = {
      Accept: 'application/json',
      ...(apiKey && provider === 'tba' ? { 'X-TBA-Auth-Key': apiKey } : {}),
      ...(apiKey && provider === 'nexus' ? { 'Nexus-Api-Key': apiKey } : {}),
      ...(apiKey && provider === 'match13' ? { Authorization: `Bearer ${apiKey}` } : {}),
    };

    const upstreamResponse = await fetch(`${BASE_URLS[provider]}${endpoint}`, {
      method: 'GET',
      headers: upstreamHeaders,
    });

    const text = await upstreamResponse.text();

    if (isShared && upstreamResponse.ok) {
      // The oldest one goes first. A server that stays up must not keep every event forever.
      if (sharedAnswers.size >= MAX_SHARED_ANSWERS) {
        sharedAnswers.delete(sharedAnswers.keys().next().value!);
      }
      sharedAnswers.set(answerId, { expiresAt: Date.now() + SHARED_SECONDS * 1000, body: text });
      return { statusCode: 200, headers: sharedHeaders, body: text };
    }

    return {
      statusCode: upstreamResponse.status,
      headers,
      body: text || JSON.stringify({}),
    };
  } catch (error) {
    console.error('api-proxy error', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: error instanceof Error ? error.message : 'Proxy error' }),
    };
  }
};