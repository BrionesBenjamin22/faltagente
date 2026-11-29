import { vi } from 'vitest';

const runtime = vi.hoisted(() => ({
  listen: vi.fn().mockResolvedValue(undefined),
  get: vi.fn(() => ({ get: () => 3001 })),
}));
const getApplication = vi.hoisted(() => vi.fn().mockResolvedValue(runtime));

vi.mock('@nestjs/config', () => ({ ConfigService: class {} }));
vi.mock('./application.js', () => ({ getApplication }));

describe('API process lifecycle', () => {
  it('listens on the configured port using the shared initialized Nest app', async () => {
    vi.stubEnv('PORT', '3001');
    await import('./main.js');

    expect(getApplication).toHaveBeenCalledOnce();
    expect(runtime.listen).toHaveBeenCalledWith(3001);
    vi.unstubAllEnvs();
  }, 15_000);
});
