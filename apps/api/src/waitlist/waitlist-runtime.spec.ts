import { WaitlistService } from './waitlist.service.js';

describe('waitlist expiry runtime scheduling', () => {
  const previousRuntime = process.env.FALTA_GENTE_RUNTIME;
  afterEach(() => {
    if (previousRuntime === undefined) delete process.env.FALTA_GENTE_RUNTIME;
    else process.env.FALTA_GENTE_RUNTIME = previousRuntime;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('does not create a process interval or run a startup sweep in Functions', () => {
    process.env.FALTA_GENTE_RUNTIME = 'azure-functions';
    const interval = vi.spyOn(globalThis, 'setInterval');
    const service = Object.create(WaitlistService.prototype) as WaitlistService;
    service.onModuleInit();
    expect(interval).not.toHaveBeenCalled();
  });

  it('keeps the traditional server timer and startup sweep', () => {
    delete process.env.FALTA_GENTE_RUNTIME;
    vi.useFakeTimers();
    const interval = vi.spyOn(globalThis, 'setInterval');
    const sweep = vi.fn().mockResolvedValue(undefined);
    const service = Object.assign(Object.create(WaitlistService.prototype), {
      expireDue: sweep,
    }) as WaitlistService;
    service.onModuleInit();
    expect(interval).toHaveBeenCalledWith(expect.any(Function), 30_000);
    expect(sweep).toHaveBeenCalledOnce();
    service.onModuleDestroy();
  });
});
