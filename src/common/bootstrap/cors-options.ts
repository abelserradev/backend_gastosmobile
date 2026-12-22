/**
 * CORS explícito en producción (validado por env); en dev permite reflejo amplio si no hay FRONTEND_URL.
 */
export function resolveCorsOrigin(raw: string | undefined): boolean | string[] {
  const trimmed = raw?.trim();
  if (trimmed) {
    return trimmed
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
  }
  if (process.env.NODE_ENV === 'production') {
    return false;
  }
  return true;
}

/** True si el Origin del request puede recibir ACAO (misma regla que enableCors). */
export function isCorsOriginAllowed(
  requestOrigin: string | undefined,
  frontendUrlEnv: string | undefined = process.env.FRONTEND_URL,
): boolean {
  if (!requestOrigin?.trim()) {
    return false;
  }
  const allowed = resolveCorsOrigin(frontendUrlEnv);
  if (allowed === true) {
    return true;
  }
  if (allowed === false) {
    return false;
  }
  return allowed.includes(requestOrigin);
}

/**
 * Reaplica ACAO en respuestas de error: si el proxy o un filtro corta el pipeline
 * de cors(), el navegador ve MissingAllowOriginHeader aunque el status sea Nest.
 */
export function applyCorsHeaders(
  res: { setHeader(name: string, value: string): void },
  requestOrigin: string | undefined,
  frontendUrlEnv: string | undefined = process.env.FRONTEND_URL,
): void {
  if (!isCorsOriginAllowed(requestOrigin, frontendUrlEnv) || !requestOrigin) {
    return;
  }
  res.setHeader('Access-Control-Allow-Origin', requestOrigin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Vary', 'Origin');
}
