import { normalizePanTimeoutSeconds, testOpenlistConnection } from './openlist';

describe('OpenList timeout handling', () => {
  afterEach(() => jest.restoreAllMocks());

  it('normalizes legacy and out-of-range timeout values consistently', () => {
    expect(normalizePanTimeoutSeconds(undefined)).toBe(12);
    expect(normalizePanTimeoutSeconds(0)).toBe(1);
    expect(normalizePanTimeoutSeconds(121)).toBe(120);
    expect(normalizePanTimeoutSeconds(5.6)).toBe(6);
  });

  it('keeps the abort timeout active while consuming a stalled response body', async () => {
    jest.useFakeTimers();
    jest.spyOn(global, 'clearTimeout').mockImplementation(() => undefined);
    const fetchMock = jest.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      Promise.resolve({
        ok: true,
        json: () =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError'))
            );
          }),
      } as Response)
    );
    Object.defineProperty(global, 'fetch', {
      configurable: true,
      value: fetchMock,
    });

    const resultPromise = testOpenlistConnection(
      'http://openlist',
      undefined,
      '/',
      1
    );
    await Promise.resolve();
    jest.runOnlyPendingTimers();
    const result = await resultPromise;
    expect(result.ok).toBe(false);
    expect(result.message).toContain('超时 (1秒)');
  });
});
