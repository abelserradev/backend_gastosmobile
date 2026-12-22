import {
  applyCorsHeaders,
  isCorsOriginAllowed,
  resolveCorsOrigin,
} from './cors-options';

describe('cors-options', () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevFrontend = process.env.FRONTEND_URL;

  afterEach(() => {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevFrontend === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = prevFrontend;
    }
  });

  it('resolveCorsOrigin parte FRONTEND_URL por comas', () => {
    expect(resolveCorsOrigin('https://a.example, https://b.example')).toEqual([
      'https://a.example',
      'https://b.example',
    ]);
  });

  it('isCorsOriginAllowed respeta la lista de FRONTEND_URL', () => {
    expect(
      isCorsOriginAllowed('https://app.example', 'https://app.example'),
    ).toBe(true);
    expect(
      isCorsOriginAllowed('https://evil.example', 'https://app.example'),
    ).toBe(false);
  });

  it('applyCorsHeaders solo escribe ACAO si el Origin está permitido', () => {
    const headers: Record<string, string> = {};
    const res = {
      setHeader: (name: string, value: string) => {
        headers[name] = value;
      },
    };
    applyCorsHeaders(res, 'https://app.example', 'https://app.example');
    expect(headers['Access-Control-Allow-Origin']).toBe('https://app.example');
    expect(headers['Access-Control-Allow-Credentials']).toBe('true');

    const denied: Record<string, string> = {};
    applyCorsHeaders(
      {
        setHeader: (name: string, value: string) => {
          denied[name] = value;
        },
      },
      'https://evil.example',
      'https://app.example',
    );
    expect(denied['Access-Control-Allow-Origin']).toBeUndefined();
  });
});
