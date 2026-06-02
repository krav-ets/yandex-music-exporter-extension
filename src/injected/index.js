(function initYandexMusicExporterInterceptor() {
  const MESSAGE_SOURCE = 'yandex-music-exporter';
  const CAPTURE_EVENT = 'YME_CAPTURE_RESPONSE';
  const COMMAND_EVENT = 'YME_COMMAND';

  if (window.__yandexMusicExporterFetchPatched) {
    return;
  }

  window.__yandexMusicExporterFetchPatched = true;

  let collectionEnabled = false;
  let collectionMode = 'richTracks';
  const originalFetch = window.fetch.bind(window);

  const isHttpUrl = (value) => /^https?:\/\//i.test(value);

  const getRequestUrl = (input) => {
    if (typeof input === 'string') {
      return input;
    }

    if (input instanceof URL) {
      return input.toString();
    }

    if (input instanceof Request) {
      return input.url;
    }

    return '';
  };

  const getRequestMethod = (input, init) => {
    if (init?.method) {
      return String(init.method).toUpperCase();
    }

    if (input instanceof Request && input.method) {
      return String(input.method).toUpperCase();
    }

    return 'GET';
  };

  const isYandexMusicUrl = (url) => {
    try {
      const { hostname } = new URL(url);
      return hostname === 'music.yandex.ru'
        || hostname.endsWith('.music.yandex.ru')
        || hostname === 'music.yandex.com'
        || hostname.endsWith('.music.yandex.com')
        || hostname.includes('music.yandex');
    } catch (_) {
      return false;
    }
  };

  const isPlaylistApiUrl = (url) => {
    try {
      const parsedUrl = new URL(url);
      return isYandexMusicUrl(url) && /\/playlist(?:\/|$)/i.test(parsedUrl.pathname);
    } catch (_) {
      return false;
    }
  };

  const isFallbackCandidateUrl = (url) => (
    isYandexMusicUrl(url)
    && /(tracks?|playlist|likes?|library|albums?|artists?)/i.test(url)
  );

  const isTracksApiUrl = (url) => (
    isYandexMusicUrl(url)
    && /tracks?/i.test(url)
  );

  const addRichTracks = (url) => {
    try {
      const parsedUrl = new URL(url);
      parsedUrl.searchParams.set('richTracks', 'true');
      return parsedUrl.toString();
    } catch (_) {
      return url;
    }
  };

  const hasTrackLikeShape = (value, depth = 0) => {
    if (!value || depth > 5) {
      return false;
    }

    if (Array.isArray(value)) {
      return value.slice(0, 20).some((item) => hasTrackLikeShape(item, depth + 1));
    }

    if (typeof value !== 'object') {
      return false;
    }

    const keys = Object.keys(value);
    const keySet = new Set(keys);
    const hasTrackFields = (
      keySet.has('track')
      || keySet.has('tracks')
      || keySet.has('trackIds')
      || keySet.has('artists')
      || keySet.has('albums')
      || keySet.has('durationMs')
      || keySet.has('available')
      || keySet.has('realId')
    );

    if (hasTrackFields) {
      return true;
    }

    return keys.slice(0, 30).some((key) => hasTrackLikeShape(value[key], depth + 1));
  };

  const buildFetchInput = (input, init, requestUrl) => {
    if (typeof input === 'string') {
      return requestUrl;
    }

    if (input instanceof URL) {
      return new URL(requestUrl);
    }

    if (input instanceof Request) {
      return new Request(requestUrl, input);
    }

    return input;
  };

  const emitCapture = (payload) => {
    window.postMessage({
      source: MESSAGE_SOURCE,
      type: CAPTURE_EVENT,
      payload,
    }, window.location.origin);
  };

  const captureResponse = async ({
    response,
    mode,
    method,
    originalUrl,
    requestUrl,
  }) => {
    if (!collectionEnabled || !response) {
      return;
    }

    const contentType = response.headers?.get?.('content-type') || '';
    const likelyJson = contentType.includes('json') || isFallbackCandidateUrl(requestUrl);

    if (!likelyJson) {
      return;
    }

    try {
      const data = await response.clone().json();
      if (mode !== 'playlist_rich_tracks' && !hasTrackLikeShape(data)) {
        return;
      }

      emitCapture({
        capturedAt: new Date().toISOString(),
        mode,
        source: 'fetch',
        method,
        status: response.status,
        originalUrl,
        requestUrl,
        data,
      });
    } catch (_) {
      // Ignore non-JSON and already-consumed edge cases. The original response is untouched.
    }
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.source !== MESSAGE_SOURCE) {
      return;
    }

    if (event.data.type !== COMMAND_EVENT) {
      return;
    }

    if (event.data.command === 'setCollectionEnabled') {
      collectionEnabled = Boolean(event.data.enabled);
    }

    if (event.data.command === 'setCollectionMode') {
      collectionMode = event.data.mode === 'accumulation' ? 'accumulation' : 'richTracks';
    }
  });

  window.fetch = async function patchedFetch(input, init) {
    const originalUrl = getRequestUrl(input);
    const method = getRequestMethod(input, init);
    let requestUrl = originalUrl;
    let requestInput = input;
    let mode = null;

    if (
      collectionEnabled
      && collectionMode === 'richTracks'
      && originalUrl
      && isHttpUrl(originalUrl)
      && method === 'GET'
      && isPlaylistApiUrl(originalUrl)
    ) {
      requestUrl = addRichTracks(originalUrl);
      requestInput = buildFetchInput(input, init, requestUrl);
      mode = 'playlist_rich_tracks';
    } else if (
      collectionEnabled
      && collectionMode === 'accumulation'
      && originalUrl
      && isHttpUrl(originalUrl)
      && (isTracksApiUrl(originalUrl) || isFallbackCandidateUrl(originalUrl))
    ) {
      mode = 'passive_fetch';
    }

    const response = await originalFetch(requestInput, init);

    if (mode) {
      captureResponse({
        response,
        mode,
        method,
        originalUrl,
        requestUrl,
      });
    }

    return response;
  };
}());
