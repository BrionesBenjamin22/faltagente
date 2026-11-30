import { vi } from 'vitest';

const dependencies = vi.hoisted(() => ({
  create: vi.fn(),
  configure: vi.fn(),
}));
vi.mock('@nestjs/core', () => ({
  NestFactory: { create: dependencies.create },
}));
vi.mock('./app.module.js', () => ({ AppModule: class {} }));
vi.mock('./configure-app.js', () => ({
  configureApplication: dependencies.configure,
}));

function mockApplication() {
  return {
    init: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    enableShutdownHooks: vi.fn(),
  };
}

describe('shared Nest application initialization', () => {
  beforeEach(() => {
    vi.resetModules();
    dependencies.create.mockReset();
    dependencies.configure.mockReset();
  });

  it('shares initialization between concurrent warm-worker callers', async () => {
    const app = mockApplication();
    let finish!: () => void;
    app.init.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    dependencies.create.mockResolvedValue(app);
    const { getApplication } = await import('./application.js');
    const first = getApplication();
    const second = getApplication();
    expect(first).toBe(second);
    await vi.waitFor(() => expect(app.init).toHaveBeenCalledOnce());
    finish();
    expect(await first).toBe(app);
    expect(await getApplication()).toBe(app);
    expect(dependencies.create).toHaveBeenCalledOnce();
    expect(dependencies.create).toHaveBeenCalledWith(expect.anything(), {
      abortOnError: false,
    });
  });

  it('closes partially initialized resources and permits a fresh attempt', async () => {
    const failed = mockApplication();
    failed.init.mockRejectedValue(new Error('initialization failed'));
    const ready = mockApplication();
    dependencies.create
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(ready);
    const { getApplication } = await import('./application.js');
    await expect(getApplication()).rejects.toThrow('initialization failed');
    expect(failed.close).toHaveBeenCalledOnce();
    expect(await getApplication()).toBe(ready);
    expect(dependencies.create).toHaveBeenCalledTimes(2);
  });

  it('retries factory rejection without terminating the worker', async () => {
    const app = mockApplication();
    dependencies.create
      .mockRejectedValueOnce(new Error('factory failed'))
      .mockResolvedValueOnce(app);
    const { getApplication } = await import('./application.js');
    await expect(getApplication()).rejects.toThrow('factory failed');
    expect(await getApplication()).toBe(app);
  });
});
