import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { LoginDto, RegisterDto, ChangePasswordDto } from './auth.dto.js';
import { AuthService, hashToken } from './auth.service.js';

describe('authentication input and credential boundaries', () => {
  it('preserves password bytes and requires both password change credentials', async () => {
    const dto = plainToInstance(ChangePasswordDto, {
      currentPassword: '  current password  ',
      newPassword: '  replacement password  ',
    });
    expect(dto.currentPassword).toBe('  current password  ');
    expect(dto.newPassword).toBe('  replacement password  ');
    expect(await validate(dto)).toEqual([]);
    expect(
      (
        await validate(
          plainToInstance(ChangePasswordDto, {
            currentPassword: 'short',
            newPassword: null,
          }),
        )
      ).map((error) => error.property),
    ).toEqual(expect.arrayContaining(['currentPassword', 'newPassword']));
  });
  it('normalizes emails without modifying password bytes', async () => {
    const dto = plainToInstance(LoginDto, {
      email: '  TEST@EXAMPLE.COM ',
      password: ' a valid password ',
    });
    expect(dto.email).toBe('test@example.com');
    expect(dto.password).toBe(' a valid password ');
    expect(await validate(dto)).toEqual([]);
  });
  it('rejects weak passwords and non UUID locality references', async () => {
    const dto = plainToInstance(RegisterDto, {
      name: 'Test',
      email: 'test@example.com',
      password: 'short',
      primaryLocationId: 'Tolosa',
    });
    expect((await validate(dto)).map((error) => error.property)).toEqual(
      expect.arrayContaining(['password', 'primaryLocationId']),
    );
  });
  it('hashes high entropy credentials before persistence', () => {
    expect(hashToken('credential')).toMatch(/^[a-f0-9]{64}$/);
    expect(hashToken('credential')).not.toBe('credential');
  });
  it('waits for password reset delivery behind the generic response floor', async () => {
    vi.useFakeTimers();
    const service = Object.create(AuthService.prototype) as AuthService;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    Object.assign(service, {
      db: {
        user: {
          findUnique: async () => ({ id: 'user', email: 'test@example.com' }),
        },
      },
      logger: { warn: vi.fn() },
      issueEmail: vi.fn(() => pending),
    });
    let settled = false;
    const result = service.forgot('test@example.com').then((response) => {
      settled = true;
      return response;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(service.issueEmail).toHaveBeenCalled();
    expect(settled).toBe(false);
    release();
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(11_000);
    const response = await result;
    expect(response.message).toContain('Si existe');
    vi.useRealTimers();
  });
  it.each([
    ['email delivery failure', new Error('private-reset-token@example.test')],
    ['email timeout', new DOMException('private-reset-token@example.test', 'AbortError')],
  ])('returns the same generic forgot response for %s and an unknown address', async (_scenario, failure) => {
    vi.useFakeTimers();
    const genericMessage =
      'Si existe una cuenta con ese email, recibir\u00e1 instrucciones para continuar.';
    const createService = (foundUser: boolean) => {
      const logger = { warn: vi.fn() };
      const issueEmail = vi.fn(async () => {
        throw failure;
      });
      const service = Object.create(AuthService.prototype) as AuthService;
      Object.assign(service, {
        db: {
          user: {
            findUnique: async () =>
              foundUser ? { id: 'internal-user-id', email: 'private@example.test' } : null,
          },
        },
        logger,
        issueEmail,
      });
      return { service, logger, issueEmail };
    };

    try {
      const knownAccount = createService(true);
      const knownResponsePromise = knownAccount.service.forgot('private@example.test');
      await Promise.resolve();
      await Promise.resolve();
      expect(knownAccount.issueEmail).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(11_000);
      const knownResponse = await knownResponsePromise;

      const unknownAccount = createService(false);
      const unknownResponsePromise = unknownAccount.service.forgot('unknown@example.test');
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(11_000);
      const unknownResponse = await unknownResponsePromise;

      expect(knownResponse).toEqual(unknownResponse);
      expect(knownResponse.message).toBe(genericMessage);
      expect(knownResponse.message).not.toContain('private@example.test');
      expect(knownResponse.message).not.toContain('private-reset-token');
      expect(knownAccount.logger.warn).toHaveBeenCalledWith({
        event: 'email.dispatch_failed',
        kind: 'RESET',
      });
      expect(unknownAccount.issueEmail).not.toHaveBeenCalled();
      expect(unknownAccount.logger.warn).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
