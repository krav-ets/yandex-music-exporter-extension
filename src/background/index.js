const STORAGE_KEYS = {
  responses: 'ymeResponses',
  responseHashes: 'ymeResponseHashes',
  collectionEnabled: 'ymeCollectionEnabled',
  collectionMode: 'ymeCollectionMode',
  panelOpen: 'ymePanelOpen',
};

const DEFAULT_STATE = {
  [STORAGE_KEYS.responses]: [],
  [STORAGE_KEYS.responseHashes]: [],
  [STORAGE_KEYS.collectionEnabled]: false,
  [STORAGE_KEYS.collectionMode]: 'richTracks',
  [STORAGE_KEYS.panelOpen]: false,
};

const getStoredState = async () => chrome.storage.local.get(DEFAULT_STATE);

const isSupportedTabUrl = (url) => {
  try {
    const { hostname, protocol } = new URL(url || '');
    return protocol === 'https:'
      && (
        hostname === 'music.yandex.ru'
        || hostname.endsWith('.music.yandex.ru')
        || hostname === 'music.yandex.com'
        || hostname.endsWith('.music.yandex.com')
      );
  } catch (_) {
    return false;
  }
};

const updateActionState = async (tabId, url) => {
  if (!tabId) {
    return;
  }

  if (isSupportedTabUrl(url)) {
    await chrome.action.enable(tabId);
  } else {
    await chrome.action.disable(tabId);
  }
};

const updateAllActionStates = async () => {
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => updateActionState(tab.id, tab.url)));
};

const stableStringify = (value) => {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }

  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => (
      `${JSON.stringify(key)}:${stableStringify(value[key])}`
    )).join(',')}}`;
  }

  return JSON.stringify(value);
};

const hashString = async (value) => {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
};

const buildResponseHash = async (response) => hashString(stableStringify({
  mode: response.mode,
  source: response.source,
  method: response.method,
  status: response.status,
  requestUrl: response.requestUrl,
  data: response.data,
}));

const getResponseGroup = (response) => (
  response.mode === 'playlist_rich_tracks' ? 'richTracks' : 'accumulation'
);

const extractRawTracks = (responseData) => {
  if (Array.isArray(responseData)) {
    return responseData.filter(Boolean);
  }

  if (responseData && Array.isArray(responseData.tracks)) {
    return responseData.tracks
      .map((item) => item?.track || item)
      .filter(Boolean);
  }

  return [];
};

const normalizeKeyPart = (value) => String(value || '').trim().toLowerCase();

const getTrackKey = (track, artistNames) => {
  if (track?.realId || track?.id) {
    return String(track.realId || track.id);
  }

  const fallbackKey = [
    normalizeKeyPart(track?.title),
    normalizeKeyPart(artistNames.join(',')),
    track?.durationMs || '',
  ].join('|');

  return fallbackKey.replaceAll('|', '') ? fallbackKey : `opaque:${stableStringify(track)}`;
};

const normalizeTrack = (track, index) => {
  const preferredTrack = track?.substituted
    ? { ...track, ...track.substituted }
    : track;
  const album = preferredTrack?.albums?.[0] || track?.albums?.[0];
  const artistNames = Array.isArray(preferredTrack?.artists)
    ? preferredTrack.artists.map((artist) => artist?.name).filter(Boolean)
    : [];

  return {
    key: getTrackKey(preferredTrack, artistNames),
    title: preferredTrack?.title || '',
    artist: artistNames.join(', '),
    album: album?.title || '',
    durationMs: preferredTrack?.durationMs || null,
    available: preferredTrack?.available ?? null,
    version: preferredTrack?.version || '',
    year: album?.year || '',
    genre: album?.genre || '',
  };
};

const getExtractedTracks = (responses) => {
  const trackMap = new Map();

  responses.forEach((response) => {
    extractRawTracks(response.data).forEach((track, index) => {
      const normalizedTrack = normalizeTrack(track, index);
      trackMap.set(normalizedTrack.key, normalizedTrack);
    });
  });

  return [...trackMap.values()];
};

const summarizeExtractedTracks = (responses) => {
  const tracks = getExtractedTracks(responses);

  return {
    tracksCount: tracks.length,
    tracks,
  };
};

const saveCapturedResponse = async (response) => {
  const state = await getStoredState();
  const hash = await buildResponseHash(response);
  const responseGroup = getResponseGroup(response);
  const storedResponses = state[STORAGE_KEYS.responses].filter((item) => (
    getResponseGroup(item) === responseGroup
  ));
  const storedHashes = storedResponses.length === state[STORAGE_KEYS.responses].length
    ? state[STORAGE_KEYS.responseHashes]
    : [];

  if (storedHashes.includes(hash)) {
    return {
      saved: false,
      duplicate: true,
      responsesCount: storedResponses.length,
    };
  }

  const responses = responseGroup === 'richTracks'
    ? [response]
    : [...storedResponses, response];
  const responseHashes = responseGroup === 'richTracks'
    ? [hash]
    : [...storedHashes, hash];

  await chrome.storage.local.set({
    [STORAGE_KEYS.responses]: responses,
    [STORAGE_KEYS.responseHashes]: responseHashes,
  });

  return {
    saved: true,
    duplicate: false,
    responsesCount: responses.length,
  };
};

const getStatus = async () => {
  const state = await getStoredState();
  const responses = state[STORAGE_KEYS.responses];
  const playlistResponses = responses.filter((item) => item.mode === 'playlist_rich_tracks');
  const passiveResponses = responses.filter((item) => item.mode === 'passive_fetch');
  const lastPlaylistResponse = playlistResponses.at(-1);
  const playlistData = lastPlaylistResponse?.data;
  const playlistTracks = lastPlaylistResponse ? getExtractedTracks([lastPlaylistResponse]) : [];
  const accumulationResult = summarizeExtractedTracks(passiveResponses);

  return {
    collectionEnabled: state[STORAGE_KEYS.collectionEnabled],
    collectionMode: state[STORAGE_KEYS.collectionMode],
    panelOpen: state[STORAGE_KEYS.panelOpen],
    responsesCount: responses.length,
    playlistResponsesCount: playlistResponses.length,
    passiveResponsesCount: passiveResponses.length,
    lastCapturedAt: responses.at(-1)?.capturedAt || null,
    playlistResult: playlistData && Array.isArray(playlistData.tracks) ? {
      title: playlistData.title || 'Untitled playlist',
      tracksCount: playlistTracks.length,
      tracks: playlistTracks,
      declaredTrackCount: playlistData.trackCount ?? null,
      capturedAt: lastPlaylistResponse.capturedAt,
    } : null,
    accumulationResult,
  };
};

const setCollectionEnabled = async (enabled) => {
  await chrome.storage.local.set({
    [STORAGE_KEYS.collectionEnabled]: Boolean(enabled),
  });
  return getStatus();
};

const setCollectionMode = async (mode) => {
  await chrome.storage.local.set({
    [STORAGE_KEYS.collectionMode]: mode === 'accumulation' ? 'accumulation' : 'richTracks',
  });
  return getStatus();
};

const setPanelOpen = async (open) => {
  await chrome.storage.local.set({
    [STORAGE_KEYS.panelOpen]: Boolean(open),
  });
  return getStatus();
};

const clearResponses = async () => {
  await chrome.storage.local.set({
    [STORAGE_KEYS.responses]: [],
    [STORAGE_KEYS.responseHashes]: [],
  });
  return getStatus();
};

const downloadResponses = async () => {
  const state = await getStoredState();
  const responses = state[STORAGE_KEYS.responses];
  const exportPayload = {
    exportedAt: new Date().toISOString(),
    responsesCount: responses.length,
    responses,
  };
  const json = JSON.stringify(exportPayload, null, 2);
  const url = `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

  await chrome.downloads.download({
    url,
    filename: `yandex-music-raw-responses-${timestamp}.json`,
    saveAs: true,
  });

  return getStatus();
};

const escapeCsvCell = (value) => {
  const stringValue = String(value ?? '');
  if (/[;"\n\r]/.test(stringValue)) {
    return `"${stringValue.replaceAll('"', '""')}"`;
  }

  return stringValue;
};

const downloadTracksCsv = async (tracks) => {
  const rows = [
    ['title', 'artist', 'album'],
    ...(Array.isArray(tracks) ? tracks : []).map((track) => [
      track.title,
      track.artist,
      track.album,
    ]),
  ];
  const csv = rows
    .map((row) => row.map(escapeCsvCell).join(';'))
    .join('\n');
  const url = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

  await chrome.downloads.download({
    url,
    filename: `yandex-music-tracks-${timestamp}.csv`,
    saveAs: true,
  });

  return getStatus();
};

const sendTabMessage = async (tabId, message) => {
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch (_) {
    // The action may be clicked before the content script is available.
  }
};

chrome.action.onClicked.addListener((tab) => {
  if (!tab?.id || !isSupportedTabUrl(tab.url)) {
    return;
  }

  sendTabMessage(tab.id, {
    type: 'YME_TOGGLE_PANEL',
  });
});

chrome.runtime.onInstalled.addListener(() => {
  updateAllActionStates().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  updateAllActionStates().catch(() => {});
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    await updateActionState(tab.id, tab.url);
  } catch (_) {
    // Ignore tabs Chrome does not expose to this extension.
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || tab.url) {
    updateActionState(tabId, changeInfo.url || tab.url).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message?.type) {
    return false;
  }

  const handleMessage = async () => {
    switch (message.type) {
      case 'YME_CAPTURE_RESPONSE':
        return saveCapturedResponse(message.payload);
      case 'YME_GET_STATUS':
        return getStatus();
      case 'YME_SET_COLLECTION_ENABLED':
        return setCollectionEnabled(message.enabled);
      case 'YME_SET_COLLECTION_MODE':
        return setCollectionMode(message.mode);
      case 'YME_CLEAR_RESPONSES':
        return clearResponses();
      case 'YME_DOWNLOAD_RESPONSES':
        return downloadResponses();
      case 'YME_DOWNLOAD_TRACKS_CSV':
        return downloadTracksCsv(message.tracks);
      case 'YME_PANEL_STATUS_CHANGED':
        await setPanelOpen(message.open);
        if (sender.tab?.id) {
          await sendTabMessage(sender.tab.id, {
            type: 'YME_PANEL_STATUS_CHANGED',
            open: Boolean(message.open),
          });
        }
        return getStatus();
      default:
        return null;
    }
  };

  handleMessage()
    .then((response) => sendResponse({ ok: true, response }))
    .catch((error) => sendResponse({
      ok: false,
      error: error?.message || String(error),
    }));

  return true;
});
