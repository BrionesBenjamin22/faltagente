export function functionsDatasourceUrl(
  environment: NodeJS.ProcessEnv,
): string | undefined {
  if (environment.FALTA_GENTE_RUNTIME !== 'azure-functions') return undefined;
  if (!environment.DATABASE_URL)
    throw new Error('DATABASE_URL es obligatoria.');
  let url: URL;
  try {
    url = new URL(environment.DATABASE_URL);
  } catch {
    throw new Error('DATABASE_URL debe ser una URL válida.');
  }
  const configured =
    environment.DATABASE_CONNECTION_LIMIT ??
    url.searchParams.get('connection_limit') ??
    '3';
  if (
    !/^\d+$/.test(configured) ||
    Number(configured) < 1 ||
    Number(configured) > 20
  ) {
    throw new Error(
      'DATABASE_CONNECTION_LIMIT debe ser un entero entre 1 y 20.',
    );
  }
  url.searchParams.set('connection_limit', String(Number(configured)));
  if (!url.searchParams.has('pool_timeout'))
    url.searchParams.set('pool_timeout', '10');
  return url.toString();
}
