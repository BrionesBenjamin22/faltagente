import { functionsDatasourceUrl } from './functions-datasource.js';

describe('Functions Prisma connection budget', () => {
  const runtime = {
    FALTA_GENTE_RUNTIME: 'azure-functions',
    DATABASE_URL:
      'postgresql://local@localhost/test?schema=public&sslmode=require',
  };
  it('preserves the traditional runtime and bounds the Functions pool', () => {
    expect(
      functionsDatasourceUrl({ DATABASE_URL: runtime.DATABASE_URL }),
    ).toBeUndefined();
    const url = new URL(functionsDatasourceUrl(runtime)!);
    expect(url.searchParams.get('connection_limit')).toBe('3');
    expect(url.searchParams.get('pool_timeout')).toBe('10');
    expect(url.searchParams.get('sslmode')).toBe('require');
    expect(url.searchParams.get('schema')).toBe('public');
  });
  it('supports explicit limits and preserves configured pool timeout', () => {
    expect(
      new URL(
        functionsDatasourceUrl({
          ...runtime,
          DATABASE_URL: `${runtime.DATABASE_URL}&connection_limit=5&pool_timeout=4`,
        })!,
      ).searchParams.get('connection_limit'),
    ).toBe('5');
    const override = new URL(
      functionsDatasourceUrl({
        ...runtime,
        DATABASE_URL: `${runtime.DATABASE_URL}&connection_limit=5&pool_timeout=4`,
        DATABASE_CONNECTION_LIMIT: '2',
      })!,
    );
    expect(override.searchParams.get('connection_limit')).toBe('2');
    expect(override.searchParams.get('pool_timeout')).toBe('4');
  });
  it.each(['0', '-1', '21', '1.5', 'bad', ''])(
    'rejects invalid limits without exposing the URL (%s)',
    (limit) => {
      expect(() =>
        functionsDatasourceUrl({
          ...runtime,
          DATABASE_CONNECTION_LIMIT: limit,
        }),
      ).toThrow('DATABASE_CONNECTION_LIMIT');
    },
  );
});
