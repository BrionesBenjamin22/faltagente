import {
  app as functionsApp,
  HttpRequest,
  InvocationContext,
  type HttpResponseInit,
} from '@azure/functions';
import { ServerlessAdapter } from '@h4ad/serverless-adapter';
import { HttpTriggerV4Adapter } from '@h4ad/serverless-adapter/adapters/azure';
import { ExpressFramework } from '@h4ad/serverless-adapter/frameworks/express';
import { AzureHandler } from '@h4ad/serverless-adapter/handlers/azure';
import { PromiseResolver } from '@h4ad/serverless-adapter/resolvers/promise';
import { isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import { getApplication } from './application.js';

type LegacyAzureRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  query: Record<string, string | string[]>;
  body?: string;
  rawBody?: Buffer;
};

export function parseHostClientIp(
  value: string | undefined,
): string | undefined {
  if (!value) return undefined;
  const candidate = value.trim();
  if (isIP(candidate)) return candidate;
  const bracketed = candidate.match(/^\[([^\]]+)\]:(\d{1,5})$/);
  const ipv4 = candidate.match(/^([^:]+):(\d{1,5})$/);
  const host = bracketed?.[1] ?? ipv4?.[1];
  const port = Number(bracketed?.[2] ?? ipv4?.[2]);
  if (host && port <= 65_535 && isIP(host)) return host;
  return undefined;
}

export async function handleAzureRequest(
  request: HttpRequest,
  context: InvocationContext,
): Promise<HttpResponseInit> {
  const rawBody = await readBoundedBody(request, 100 * 1024);
  if (!rawBody) {
    return {
      status: 413,
      jsonBody: {
        code: 'REQUEST_TOO_LARGE',
        message: 'El contenido supera el tamaño permitido.',
        requestId: randomUUID(),
      },
      headers: {
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
      },
    };
  }
  const headers = Object.fromEntries(request.headers.entries());
  // Azure App Service replaces `client-ip` with the peer address at its front
  // end. The adapter trusts XFF as remoteAddress, so synthesize it only from
  // this validated platform header and discard the caller-controlled XFF.
  const hostClientIp = parseHostClientIp(headers['client-ip']);
  delete headers['x-forwarded-for'];
  if (hostClientIp) headers['x-forwarded-for'] = hostClientIp;
  else if (process.env.NODE_ENV === 'production') {
    return {
      status: 503,
      jsonBody: {
        code: 'TRUSTED_CLIENT_IP_UNAVAILABLE',
        message: 'No pudimos validar el origen de la solicitud.',
        requestId: randomUUID(),
      },
      headers: {
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    };
  }
  const legacyRequest: LegacyAzureRequest = {
    method: request.method,
    url: request.url,
    headers,
    query: Array.from(request.query.entries()).reduce<
      Record<string, string | string[]>
    >(
      (query, [key, value]) => {
        const existing = Object.hasOwn(query, key) ? query[key] : undefined;
        Object.defineProperty(query, key, {
          value:
            existing === undefined
              ? value
              : Array.isArray(existing)
                ? [...existing, value]
                : [existing, value],
          enumerable: true,
          configurable: true,
        });
        return query;
      },
      Object.defineProperty({}, Symbol.toPrimitive, {
        value: () => '[object Object]',
      }),
    ),
    rawBody,
    body: rawBody.toString('utf8'),
  };
  const legacyContext = {
    traceContext: context.traceContext ?? {},
    bindingDefinitions: [],
    bindingData: {},
    log: {
      info: context.info.bind(context),
      verbose: context.debug.bind(context),
      error: context.error.bind(context),
      warn: context.warn.bind(context),
    },
  };
  const adapter = await getServerlessAdapter();
  // The adapter's v4 transport consumes HttpRequest, but its Azure handler still
  // expects the legacy invocation context. Only that context shape is normalized.
  const result = await adapter(legacyContext, legacyRequest);
  if (result.statusCode === 500 && !result.body) {
    return {
      status: 500,
      jsonBody: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'No pudimos procesar la solicitud. Intente nuevamente.',
        requestId: randomUUID(),
      },
      headers: {
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    };
  }
  return {
    status: result.statusCode,
    body: result.body,
    headers: result.headers,
    cookies: result.cookies,
    enableContentNegotiation: false,
  };
}

async function readBoundedBody(
  request: HttpRequest,
  maxBytes: number,
): Promise<Buffer | undefined> {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
}

let serverlessAdapterPromise:
  | Promise<
      (
        context: unknown,
        event: unknown,
      ) => Promise<{
        statusCode: number;
        body?: HttpResponseInit['body'];
        headers?: Record<string, string>;
        cookies?: HttpResponseInit['cookies'];
      }>
    >
  | undefined;

function getServerlessAdapter() {
  if (!serverlessAdapterPromise) {
    serverlessAdapterPromise = getApplication()
      .then(
        (nest) =>
          ServerlessAdapter.new(nest.getHttpAdapter().getInstance())
            .setFramework(new ExpressFramework())
            .setRespondWithErrors(false)
            .setLogger({
              debug() {},
              verbose() {},
              info() {},
              warn() {},
              error() {},
            })
            .setHandler(new AzureHandler())
            .setResolver(new PromiseResolver())
            .addAdapter(new HttpTriggerV4Adapter())
            .build() as (
            context: unknown,
            event: unknown,
          ) => Promise<{
            statusCode: number;
            body?: HttpResponseInit['body'];
            headers?: Record<string, string>;
            cookies?: HttpResponseInit['cookies'];
          }>,
      )
      .catch((error: unknown) => {
        serverlessAdapterPromise = undefined;
        throw error;
      });
  }
  return serverlessAdapterPromise;
}

functionsApp.http('falta-gente-api', {
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  authLevel: 'anonymous',
  route: '{*segments}',
  handler: handleAzureRequest,
});
