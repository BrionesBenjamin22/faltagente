import { HttpRequest, InvocationContext } from '@azure/functions';
import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';
import type { Response } from 'express';
import { cookieName, cookieOptions } from '../src/auth/cookies.js';
import { CsrfService } from '../src/auth/csrf.service.js';
import { AuthController } from '../src/auth/auth.controller.js';
import { AuthService } from '../src/auth/auth.service.js';
import { configureApplication } from '../src/configure-app.js';
import { HealthController } from '../src/health/health.controller.js';
import { getApplication } from '../src/application.js';
import {
  handleAzureRequest,
  parseHostClientIp,
} from '../src/azure-functions.js';

vi.mock('../src/application.js', () => ({ getApplication: vi.fn() }));

@Controller('transport-test')
class TransportController {
  @Get() get(@Query() query: unknown) {
    return query;
  }
  @Post() post(@Body() body: unknown) {
    return body;
  }
}

describe('Azure Functions v4 adapter boundary', () => {
  let nest: Awaited<ReturnType<typeof getApplication>>;
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      controllers: [HealthController, AuthController, TransportController],
      providers: [
        CsrfService,
        {
          provide: AuthService,
          useValue: {
            login: (_dto: unknown, _req: unknown, res: Response) => {
              res.cookie(cookieName('access'), 'access', cookieOptions);
              res.cookie(cookieName('refresh'), 'refresh', cookieOptions);
              return { authenticated: true };
            },
            refresh: (_req: unknown, res: Response) => {
              res.cookie(cookieName('access'), 'rotated', cookieOptions);
              res.cookie(cookieName('refresh'), 'rotated', cookieOptions);
              return { authenticated: true };
            },
            logout: (_req: unknown, res: Response) => {
              res.clearCookie(cookieName('access'), cookieOptions);
              res.clearCookie(cookieName('refresh'), cookieOptions);
            },
          },
        },
      ],
    }).compile();
    nest = module.createNestApplication();
    configureApplication(nest);
    await nest.init();
    vi.mocked(getApplication).mockResolvedValue(nest);
  }, 60000);
  afterAll(async () => {
    await nest.close();
  });

  const invoke = (
    url: string,
    init: Partial<ConstructorParameters<typeof HttpRequest>[0]> = {},
  ) =>
    handleAzureRequest(
      new HttpRequest({
        method: 'GET',
        url: `http://localhost${url}`,
        ...init,
      }),
      new InvocationContext(),
    );

  it('validates only the platform client IP', () => {
    expect(parseHostClientIp('203.0.113.8:443')).toBe('203.0.113.8');
    expect(parseHostClientIp('[2001:db8::1]:443')).toBe('2001:db8::1');
    expect(parseHostClientIp('2001:db8::1')).toBe('2001:db8::1');
    expect(parseHostClientIp('203.0.113.8:99999')).toBeUndefined();
    expect(parseHostClientIp('spoofed')).toBeUndefined();
  });

  it('preserves health, repeated query, security headers and cookies', async () => {
    const response = await invoke('/health');
    expect(response.status).toBe(200);
    expect(JSON.parse(String(response.body))).toEqual({ status: 'ok' });
    expect(response.headers).toMatchObject({
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
    const query = await invoke('/api/v1/transport-test?a=one&a=two');
    expect(JSON.parse(String(query.body))).toEqual({ a: ['one', 'two'] });
    const reserved = await invoke('/api/v1/transport-test?toString=legal');
    expect(reserved.status).toBe(200);
    expect(JSON.parse(String(reserved.body))).toEqual({ toString: 'legal' });
    const csrf = await invoke('/api/v1/auth/csrf');
    expect(csrf.status).toBe(200);
    expect(csrf.cookies?.map((cookie) => cookie.name)).toEqual(
      expect.arrayContaining(['furvo-browser', 'furvo-csrf']),
    );
    expect(
      csrf.cookies?.every((cookie) => cookie.httpOnly && cookie.sameSite),
    ).toBe(true);
  });

  it('rejects invalid CSRF and oversized bodies', async () => {
    const denied = await invoke('/api/v1/transport-test', {
      method: 'POST',
      body: { string: '{"a":1}' },
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
      },
    });
    expect(denied.status).toBe(403);
    expect(JSON.parse(String(denied.body)).code).toBe('CSRF_INVALID');
    const tooLarge = await invoke('/api/v1/transport-test', {
      method: 'POST',
      body: { string: 'x'.repeat(102401) },
    });
    expect(tooLarge.status).toBe(413);
  });

  it('accepts a valid CSRF token and forwards the JSON body', async () => {
    const csrf = await invoke('/api/v1/auth/csrf');
    const token = JSON.parse(String(csrf.body)).csrfToken as string;
    const cookie = csrf
      .cookies!.map((item) => `${item.name}=${item.value}`)
      .join('; ');
    const response = await invoke('/api/v1/transport-test', {
      method: 'POST',
      body: { string: '{"name":"test"}' },
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
        cookie,
        'x-csrf-token': token,
      },
    });
    expect(response.status).toBe(201);
    expect(JSON.parse(String(response.body))).toEqual({ name: 'test' });
    expect(response.headers).toMatchObject({
      'access-control-allow-origin': 'http://localhost:3000',
    });
  });

  it('fails closed without a trusted client IP in production', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const response = await invoke('/health', {
        headers: {
          'x-forwarded-for': '203.0.113.4',
          'x-client-ip': '203.0.113.4',
        },
      });
      expect(response.status).toBe(503);
      expect(response.jsonBody).toMatchObject({
        code: 'TRUSTED_CLIENT_IP_UNAVAILABLE',
      });
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
  it('transports login, refresh and logout cookies in production', async () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const platform = { 'client-ip': '203.0.113.4' };
      const csrf = await invoke('/api/v1/auth/csrf', { headers: platform });
      const token = JSON.parse(String(csrf.body)).csrfToken as string;
      const cookie = csrf
        .cookies!.map((item) => `${item.name}=${item.value}`)
        .join('; ');
      const headers = {
        ...platform,
        origin: 'http://localhost:3000',
        cookie,
        'x-csrf-token': token,
        'content-type': 'application/json',
      };
      const login = await invoke('/api/v1/auth/login', {
        method: 'POST',
        headers,
        body: { string: '{"email":"test@example.com","password":"password"}' },
      });
      expect(login.status).toBe(200);
      expect(login.cookies).toHaveLength(2);
      for (const item of login.cookies!) {
        expect(item.name).toMatch(/^__Host-/);
        expect(item).toMatchObject({
          secure: true,
          httpOnly: true,
          sameSite: 'Lax',
          path: '/',
        });
        expect(item.domain).toBeUndefined();
      }
      const refresh = await invoke('/api/v1/auth/refresh', {
        method: 'POST',
        headers,
      });
      expect(refresh.status).toBe(200);
      expect(refresh.cookies).toHaveLength(2);
      const logout = await invoke('/api/v1/auth/logout', {
        method: 'POST',
        headers,
      });
      expect(logout.status).toBe(204);
      expect(logout.cookies).toHaveLength(2);
      expect(
        logout.cookies!.every(
          (item) =>
            item.expires instanceof Date &&
            item.expires.getTime() <= Date.now(),
        ),
      ).toBe(true);
    } finally {
      process.env.NODE_ENV = previous;
    }
  });
});
