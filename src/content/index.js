const MESSAGE_SOURCE = 'yandex-music-exporter';
const COMMAND_EVENT = 'YME_COMMAND';
const CAPTURE_EVENT = 'YME_CAPTURE_RESPONSE';

let panelHost = null;
let panelRoot = null;
let panelOpen = false;
let activeMode = 'richTracks';
let activeView = 'main';
let panelWidth = null;
let selectedTrackKeys = new Set();
let knownTrackKeys = new Set();
let lastUrl = window.location.href;
let currentStatus = {
  collectionEnabled: false,
  collectionMode: 'richTracks',
  panelOpen: false,
  responsesCount: 0,
  playlistResponsesCount: 0,
  passiveResponsesCount: 0,
  lastCapturedAt: null,
  playlistResult: null,
  accumulationResult: {
    tracksCount: 0,
  },
};

const sendRuntimeMessage = (message) => new Promise((resolve, reject) => {
  chrome.runtime.sendMessage(message, (response) => {
    if (chrome.runtime.lastError) {
      reject(chrome.runtime.lastError);
      return;
    }

    if (!response?.ok) {
      reject(new Error(response?.error || 'Unknown extension error'));
      return;
    }

    resolve(response.response);
  });
});

const postPageCommand = (command, payload = {}) => {
  window.postMessage({
    source: MESSAGE_SOURCE,
    type: COMMAND_EVENT,
    command,
    ...payload,
  }, window.location.origin);
};

const formatDateTime = (value) => {
  if (!value) {
    return 'Never';
  }

  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      day: '2-digit',
      month: '2-digit',
    }).format(new Date(value));
  } catch (_) {
    return value;
  }
};

const formatDuration = (durationMs) => {
  if (!durationMs) {
    return '';
  }

  const totalSeconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
};

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;');

const isPlaylistPage = () => /\/playlists\/[^/?#]+/i.test(window.location.pathname);

const getDefaultPanelWidth = () => Math.round(window.innerWidth * 0.25);
const getMinPanelWidth = () => Math.round(window.innerWidth * 0.2);
const getMaxPanelWidth = () => Math.max(360, Math.round(window.innerWidth * 0.75));

const getPanelWidth = () => {
  const width = panelWidth ?? getDefaultPanelWidth();
  return Math.min(Math.max(width, getMinPanelWidth()), getMaxPanelWidth());
};

const PANEL_TRANSITION_MS = 220;
const PANEL_CLOSED_TRANSFORM = 'translateX(calc(100% + 12px))';
const PANEL_OPEN_TRANSFORM = 'translateX(0)';

const wait = (ms) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

const animatePanelTransform = async (transform) => {
  const panel = panelRoot?.querySelector('.panel');
  if (!panel) {
    return;
  }

  panel.getBoundingClientRect();
  panel.style.transform = transform;
  await wait(PANEL_TRANSITION_MS);
};

const getModeCommandValue = () => (
  activeMode === 'sequentialTracks' ? 'accumulation' : 'richTracks'
);

const setActiveModeFromCommandValue = (mode) => {
  activeMode = mode === 'accumulation' ? 'sequentialTracks' : 'richTracks';
};

const getCurrentExtractedTracksCount = () => {
  if (activeMode === 'sequentialTracks') {
    return currentStatus.accumulationResult?.tracksCount || 0;
  }

  return currentStatus.playlistResult?.tracksCount || 0;
};

const getCurrentTracks = () => {
  if (activeMode === 'sequentialTracks') {
    return currentStatus.accumulationResult?.tracks || [];
  }

  return currentStatus.playlistResult?.tracks || [];
};

const syncSelectedTracks = () => {
  const tracks = getCurrentTracks();
  const availableKeys = new Set(tracks.map((track) => track.key));
  const newKeys = [...availableKeys].filter((key) => !knownTrackKeys.has(key));

  selectedTrackKeys = new Set([
    ...[...selectedTrackKeys].filter((key) => availableKeys.has(key)),
    ...newKeys,
  ]);
  knownTrackKeys = availableKeys;
};

const renderModeTabs = () => `
  <section class="tabs" aria-label="Collection modes">
    <button class="tab ${activeMode === 'richTracks' ? 'tabActive' : ''}" type="button" data-action="modeRich">
      All at once
    </button>
    <button class="tab ${activeMode === 'sequentialTracks' ? 'tabActive' : ''}" type="button" data-action="modeSequential">
      Accumulation
    </button>
  </section>
`;

const renderRichTracksContent = () => {
  if (currentStatus.playlistResult) {
    const {
      title,
      tracksCount,
      declaredTrackCount,
      capturedAt,
    } = currentStatus.playlistResult;

    return `
      <section class="result">
        <div>
          <span class="eyebrow">Playlist captured</span>
          <h2 class="resultTitle">${escapeHtml(title)}</h2>
        </div>
        <div class="metric metricWide">
          <span class="metricLabel">Tracks extracted</span>
          <span class="metricValue">${tracksCount}</span>
        </div>
        ${declaredTrackCount !== null ? `
          <p class="note">Declared by playlist: ${declaredTrackCount}</p>
        ` : ''}
        <p class="note">Captured: ${escapeHtml(formatDateTime(capturedAt))}</p>
      </section>
    `;
  }

  if (isPlaylistPage()) {
    return `
      <section class="instruction">
        <p class="instructionText">1. Go one level up to the playlist list.</p>
        <p class="instructionText">2. Open the playlist you want to export again.</p>
        <p class="instructionText">Or switch to accumulation mode.</p>
        <button class="button buttonPrimary" type="button" data-action="modeSequential">
          Open accumulation mode
        </button>
      </section>
    `;
  }

  return `
    <section class="instruction">
      <p class="instructionText">Open the playlist you want to extract.</p>
    </section>
  `;
};

const renderSequentialTracksContent = () => `
  <section class="placeholder">
    <h2 class="sectionTitle">Accumulation</h2>
    <p class="instructionText">This mode progressively collects tracks as you scroll through the list.</p>
    <div class="metric metricWide">
      <span class="metricLabel">Tracks extracted</span>
      <span class="metricValue">${currentStatus.accumulationResult?.tracksCount || 0}</span>
    </div>
  </section>
`;

const renderModeContent = () => (
  activeMode === 'richTracks' ? renderRichTracksContent() : renderSequentialTracksContent()
);

const renderTrackListView = () => `
  <section class="trackListView">
    <div class="trackList">
      ${getCurrentTracks().map((track) => `
        <label class="trackRow">
          <input
            class="trackCheckbox"
            type="checkbox"
            data-track-key="${escapeHtml(track.key)}"
            ${selectedTrackKeys.has(track.key) ? 'checked' : ''}
          />
          <span class="trackCheckmark" aria-hidden="true"></span>
          <span class="trackInfo">
            <span class="trackTitle">${escapeHtml(track.title || 'Untitled track')}</span>
            <span class="trackArtist">${escapeHtml(track.artist || 'Unknown artist')}</span>
          </span>
          <span class="trackDuration">${escapeHtml(formatDuration(track.durationMs))}</span>
        </label>
      `).join('') || '<p class="instructionText">No tracks extracted yet.</p>'}
    </div>

    <section class="actions">
      <label class="selectAllRow">
        <input
          class="trackCheckbox"
          type="checkbox"
          data-action="toggleAllTracks"
          ${getCurrentTracks().length && selectedTrackKeys.size === getCurrentTracks().length ? 'checked' : ''}
          ${getCurrentTracks().length ? '' : 'disabled'}
        />
        <span class="trackCheckmark" aria-hidden="true"></span>
        <span>${getCurrentTracks().length && selectedTrackKeys.size === getCurrentTracks().length ? 'Clear all' : 'Select all'}</span>
      </label>
      <button class="button buttonPrimary" type="button" data-action="downloadTracks" ${selectedTrackKeys.size ? '' : 'disabled'}>
        Export tracks
      </button>
      <button class="button" type="button" data-action="backToMain">Back</button>
    </section>
  </section>
`;

const renderMainView = () => `
  ${renderModeTabs()}

  ${renderModeContent()}

  <section class="actions">
    <button class="button ${getCurrentExtractedTracksCount() > 0 ? 'buttonSuccess' : ''}" type="button" data-action="openTrackList" ${getCurrentExtractedTracksCount() > 0 ? '' : 'disabled'}>
      Open track list
    </button>
    <button class="button buttonPrimary" type="button" data-action="download" ${currentStatus.responsesCount ? '' : 'disabled'}>
      Download raw JSON
    </button>
    <button class="button" type="button" data-action="clear" ${currentStatus.responsesCount ? '' : 'disabled'}>
      Clear collected data
    </button>
  </section>
`;

const renderPanel = () => {
  if (!panelRoot) {
    return;
  }

  panelRoot.innerHTML = `
    <style>
      :host {
        all: initial;
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        pointer-events: none;
        font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
      }

      .panel {
        position: fixed;
        top: 5px;
        right: 5px;
        width: ${getPanelWidth()}px;
        min-width: ${getMinPanelWidth()}px;
        max-width: calc(100vw - 24px);
        height: calc(100vh - 10px);
        box-sizing: border-box;
        padding: 18px;
        color: #16181d;
        background: #ffffff;
        border: 1px solid #d9dde5;
        border-radius: 10px;
        box-shadow: -10px 10px 30px rgba(22, 24, 29, 0.18);
        transform: ${panelOpen ? PANEL_OPEN_TRANSFORM : PANEL_CLOSED_TRANSFORM};
        transition: transform 220ms ease;
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        gap: 16px;
        overflow: hidden;
      }

      .resizeHandle {
        position: absolute;
        top: 0;
        left: -5px;
        width: 10px;
        height: 100%;
        cursor: ew-resize;
        touch-action: none;
      }

      .resizeHandle::after {
        content: "";
        position: absolute;
        top: 0;
        left: 4px;
        width: 1px;
        height: 100%;
        background: transparent;
      }

      .resizeHandle:hover::after {
        background: #aab2bf;
      }

      .header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
      }

      .title {
        margin: 0;
        font-size: 18px;
        line-height: 1.25;
        font-weight: 700;
        letter-spacing: 0;
      }

      .close {
        width: 32px;
        height: 32px;
        border: 1px solid #d9dde5;
        border-radius: 6px;
        background: #ffffff;
        color: #30343b;
        cursor: pointer;
        font-size: 22px;
        line-height: 28px;
      }

      .close:hover {
        background: #f4f6f8;
      }

      .tabs {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
        padding: 4px;
        border: 1px solid #d9dde5;
        border-radius: 8px;
        background: #f4f6f8;
      }

      .tab {
        min-height: 34px;
        border: 1px solid transparent;
        border-radius: 6px;
        background: transparent;
        color: #30343b;
        cursor: pointer;
        font-size: 12px;
        font-weight: 700;
      }

      .tabActive {
        background: #ffffff;
        border-color: #d9dde5;
        color: #16181d;
        box-shadow: 0 1px 2px rgba(22, 24, 29, 0.08);
      }

      .metric {
        border: 1px solid #d9dde5;
        border-radius: 8px;
        padding: 12px;
        background: #f8f9fb;
      }

      .metricLabel {
        display: block;
        color: #606774;
        font-size: 12px;
        line-height: 1.2;
      }

      .metricValue {
        display: block;
        margin-top: 6px;
        color: #16181d;
        font-size: 22px;
        line-height: 1.1;
        font-weight: 700;
      }

      .metricWide {
        background: #ffffff;
      }

      .instruction,
      .placeholder,
      .result,
      .trackListView {
        display: grid;
        gap: 12px;
        border: 1px solid #d9dde5;
        border-radius: 8px;
        padding: 14px;
        background: #ffffff;
      }

      .trackListView {
        min-height: 0;
        flex: 1;
        grid-template-rows: minmax(0, 1fr) auto;
      }

      .trackList {
        min-height: 0;
        overflow: auto;
        display: grid;
        align-content: start;
        gap: 2px;
      }

      .trackRow {
        display: grid;
        grid-template-columns: 18px minmax(0, 1fr) auto;
        align-items: center;
        gap: 10px;
        min-height: 50px;
        padding: 6px 2px;
        cursor: pointer;
      }

      .trackCheckbox {
        position: absolute;
        width: 1px;
        height: 1px;
        margin: 0;
        opacity: 0;
        pointer-events: none;
      }

      .trackCheckmark {
        width: 14px;
        height: 14px;
        box-sizing: border-box;
        border: 1px solid #9aa3af;
        border-radius: 4px;
        background: #ffffff;
        display: inline-grid;
        place-items: center;
      }

      .trackCheckbox:checked + .trackCheckmark {
        border-color: #8d95a3;
        background: #f0f1f3;
      }

      .trackCheckbox:checked + .trackCheckmark::after {
        content: "";
        width: 7px;
        height: 4px;
        border-left: 2px solid #30343b;
        border-bottom: 2px solid #30343b;
        transform: rotate(-45deg) translate(1px, -1px);
      }

      .trackCheckbox:focus-visible + .trackCheckmark {
        outline: 2px solid #bfc6d2;
        outline-offset: 2px;
      }

      .trackInfo {
        min-width: 0;
        display: grid;
        gap: 3px;
      }

      .trackTitle {
        overflow: hidden;
        color: #16181d;
        font-size: 13px;
        line-height: 1.25;
        font-weight: 700;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .trackArtist {
        overflow: hidden;
        color: #606774;
        font-size: 12px;
        line-height: 1.25;
        font-weight: 600;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .trackDuration {
        color: #606774;
        font-size: 12px;
        line-height: 1;
        font-weight: 700;
      }

      .selectAllRow {
        display: inline-grid;
        grid-template-columns: 18px auto;
        align-items: center;
        gap: 8px;
        justify-self: start;
        color: #30343b;
        cursor: pointer;
        font-size: 13px;
        font-weight: 700;
      }

      .instructionText {
        margin: 0;
        color: #30343b;
        font-size: 13px;
        line-height: 1.45;
      }

      .sectionTitle,
      .resultTitle {
        margin: 0;
        color: #16181d;
        font-size: 18px;
        line-height: 1.25;
        font-weight: 700;
        letter-spacing: 0;
      }

      .eyebrow {
        display: block;
        margin-bottom: 5px;
        color: #59b36a;
        font-size: 12px;
        line-height: 1.2;
        font-weight: 700;
        text-transform: uppercase;
      }

      .note {
        margin: 0;
        color: #606774;
        font-size: 12px;
        line-height: 1.35;
      }

      .button {
        min-height: 36px;
        border: 1px solid #bfc6d2;
        border-radius: 6px;
        background: #ffffff;
        color: #16181d;
        cursor: pointer;
        font-size: 13px;
        font-weight: 700;
        padding: 0 12px;
      }

      .button:disabled {
        color: #8d95a3;
        cursor: default;
        background: #f4f6f8;
      }

      .button:not(:disabled):hover {
        background: #f4f6f8;
      }

      .buttonPrimary {
        background: #ffdb4d;
        border-color: #efc900;
      }

      .buttonPrimary:not(:disabled):hover {
        background: #f5cf35;
      }

      .buttonSuccess {
        background: #dff6e4;
        border-color: #8fd49d;
        color: #176326;
      }

      .buttonSuccess:not(:disabled):hover {
        background: #cfefd6;
      }

      .actions {
        display: grid;
        grid-template-columns: 1fr;
        gap: 10px;
      }

      @media (max-width: 900px) {
        .panel {
          width: min(420px, 88vw);
          min-width: min(320px, 80vw);
        }
      }
    </style>

    <aside class="panel" aria-label="Yandex Music Playlist Exporter">
      <div class="resizeHandle" data-action="resize" aria-hidden="true"></div>

      <div class="header">
        <div>
          <h1 class="title">Yandex Music Playlist Exporter</h1>
        </div>
        <button class="close" type="button" data-action="close" aria-label="Close">×</button>
      </div>

      ${activeView === 'trackList' ? renderTrackListView() : renderMainView()}

    </aside>
  `;

  panelRoot.querySelector('[data-action="close"]')?.addEventListener('click', () => {
    setPanelOpen(false);
  });

  panelRoot.querySelector('[data-action="resize"]')?.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startWidth = getPanelWidth();
    const minWidth = getMinPanelWidth();
    const maxWidth = getMaxPanelWidth();
    const panel = panelRoot.querySelector('.panel');

    panel?.setPointerCapture?.(pointerId);

    const onPointerMove = (moveEvent) => {
      const nextWidth = startWidth + (startX - moveEvent.clientX);
      panelWidth = Math.min(Math.max(nextWidth, minWidth), maxWidth);
      panelRoot.querySelector('.panel').style.width = `${panelWidth}px`;
    };

    const onPointerUp = () => {
      panel?.releasePointerCapture?.(pointerId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderPanel();
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  });

  panelRoot.querySelectorAll('[data-action="modeRich"]').forEach((button) => {
    button.addEventListener('click', async () => {
      await setActiveMode('richTracks');
    });
  });

  panelRoot.querySelectorAll('[data-action="modeSequential"]').forEach((button) => {
    button.addEventListener('click', async () => {
      await setActiveMode('sequentialTracks');
    });
  });

  panelRoot.querySelector('[data-action="openTrackList"]')?.addEventListener('click', () => {
    activeView = 'trackList';
    renderPanel();
  });

  panelRoot.querySelector('[data-action="backToMain"]')?.addEventListener('click', () => {
    activeView = 'main';
    renderPanel();
  });

  panelRoot.querySelectorAll('[data-track-key]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      const key = checkbox.getAttribute('data-track-key');
      if (!key) {
        return;
      }

      if (checkbox.checked) {
        selectedTrackKeys.add(key);
      } else {
        selectedTrackKeys.delete(key);
      }

      renderPanel();
    });
  });

  panelRoot.querySelector('[data-action="toggleAllTracks"]')?.addEventListener('change', (event) => {
    const tracks = getCurrentTracks();
    if (event.target.checked) {
      selectedTrackKeys = new Set(tracks.map((track) => track.key));
    } else {
      selectedTrackKeys = new Set();
    }

    renderPanel();
  });

  panelRoot.querySelector('[data-action="downloadTracks"]')?.addEventListener('click', async () => {
    const tracks = getCurrentTracks().filter((track) => selectedTrackKeys.has(track.key));
    await runStatusAction({
      type: 'YME_DOWNLOAD_TRACKS_CSV',
      tracks,
    });
  });

  panelRoot.querySelector('[data-action="download"]')?.addEventListener('click', async () => {
    await runStatusAction({ type: 'YME_DOWNLOAD_RESPONSES' });
  });

  panelRoot.querySelector('[data-action="clear"]')?.addEventListener('click', async () => {
    await runStatusAction({ type: 'YME_CLEAR_RESPONSES' });
  });
};

const ensurePanel = () => {
  if (panelHost) {
    return;
  }

  panelHost = document.createElement('yandex-music-exporter-panel');
  panelRoot = panelHost.attachShadow({ mode: 'open' });
  document.documentElement.appendChild(panelHost);
  renderPanel();
};

const handleUrlChanged = () => {
  if (window.location.href === lastUrl) {
    return;
  }

  lastUrl = window.location.href;
  if (panelOpen) {
    renderPanel();
  }
};

const installUrlChangeListener = () => {
  const originalPushState = history.pushState;
  const originalReplaceState = history.replaceState;

  history.pushState = function patchedPushState(...args) {
    const result = originalPushState.apply(this, args);
    queueMicrotask(handleUrlChanged);
    return result;
  };

  history.replaceState = function patchedReplaceState(...args) {
    const result = originalReplaceState.apply(this, args);
    queueMicrotask(handleUrlChanged);
    return result;
  };

  window.addEventListener('popstate', () => {
    queueMicrotask(handleUrlChanged);
  });

  setInterval(handleUrlChanged, 500);
};

const refreshStatus = async () => {
  currentStatus = await sendRuntimeMessage({ type: 'YME_GET_STATUS' });
  setActiveModeFromCommandValue(currentStatus.collectionMode);
  syncSelectedTracks();
  postPageCommand('setCollectionEnabled', {
    enabled: currentStatus.collectionEnabled,
  });
  postPageCommand('setCollectionMode', {
    mode: getModeCommandValue(),
  });
  renderPanel();
};

const setActiveMode = async (mode) => {
  if (activeMode === mode) {
    activeView = 'main';
    renderPanel();
    return;
  }

  activeMode = mode;
  activeView = 'main';
  selectedTrackKeys = new Set();
  knownTrackKeys = new Set();
  postPageCommand('setCollectionMode', {
    mode: getModeCommandValue(),
  });
  currentStatus = await sendRuntimeMessage({
    type: 'YME_SET_COLLECTION_MODE',
    mode: getModeCommandValue(),
  }).catch(() => currentStatus);
  currentStatus = await sendRuntimeMessage({ type: 'YME_CLEAR_RESPONSES' }).catch(() => currentStatus);
  syncSelectedTracks();
  renderPanel();
};

const setPanelOpen = async (open) => {
  ensurePanel();
  const wasOpen = panelOpen;

  if (open && !wasOpen) {
    activeView = 'main';
    renderPanel();
    panelOpen = true;

    await sendRuntimeMessage({
      type: 'YME_SET_COLLECTION_ENABLED',
      enabled: true,
    }).catch(() => {});
    await sendRuntimeMessage({
      type: 'YME_SET_COLLECTION_MODE',
      mode: getModeCommandValue(),
    }).catch(() => {});
    postPageCommand('setCollectionEnabled', {
      enabled: true,
    });
    postPageCommand('setCollectionMode', {
      mode: getModeCommandValue(),
    });

    await animatePanelTransform(PANEL_OPEN_TRANSFORM);
    renderPanel();
  } else if (open) {
    panelOpen = true;
    renderPanel();
  }

  if (wasOpen && !open) {
    await animatePanelTransform(PANEL_CLOSED_TRANSFORM);
    panelOpen = false;
    currentStatus = await sendRuntimeMessage({ type: 'YME_CLEAR_RESPONSES' }).catch(() => currentStatus);
    selectedTrackKeys = new Set();
    knownTrackKeys = new Set();
    activeMode = 'richTracks';
    activeView = 'main';
    await sendRuntimeMessage({
      type: 'YME_SET_COLLECTION_MODE',
      mode: 'richTracks',
    }).catch(() => {});
    currentStatus = await sendRuntimeMessage({
      type: 'YME_SET_COLLECTION_ENABLED',
      enabled: false,
    }).catch(() => currentStatus);
    postPageCommand('setCollectionEnabled', {
      enabled: false,
    });
    postPageCommand('setCollectionMode', {
      mode: 'richTracks',
    });
    renderPanel();
  } else if (!open) {
    panelOpen = false;
    renderPanel();
  }

  await sendRuntimeMessage({
    type: 'YME_PANEL_STATUS_CHANGED',
    open: panelOpen,
  }).catch(() => {});

  if (panelOpen) {
    await refreshStatus().catch(() => {});
  }
};

const reopenPanelAfterReload = async () => {
  ensurePanel();
  activeView = 'main';
  selectedTrackKeys = new Set();
  knownTrackKeys = new Set();
  renderPanel();
  panelOpen = true;

  currentStatus = await sendRuntimeMessage({ type: 'YME_CLEAR_RESPONSES' }).catch(() => currentStatus);
  currentStatus = await sendRuntimeMessage({
    type: 'YME_SET_COLLECTION_ENABLED',
    enabled: true,
  }).catch(() => currentStatus);
  await sendRuntimeMessage({
    type: 'YME_SET_COLLECTION_MODE',
    mode: getModeCommandValue(),
  }).catch(() => {});

  postPageCommand('setCollectionEnabled', {
    enabled: true,
  });
  postPageCommand('setCollectionMode', {
    mode: getModeCommandValue(),
  });
  await animatePanelTransform(PANEL_OPEN_TRANSFORM);
  renderPanel();
  await refreshStatus().catch(() => {});
};

const togglePanel = () => {
  setPanelOpen(!panelOpen);
};

const runStatusAction = async (message) => {
  currentStatus = await sendRuntimeMessage(message);
  syncSelectedTracks();
  renderPanel();
};

window.addEventListener('message', async (event) => {
  if (event.source !== window || event.data?.source !== MESSAGE_SOURCE) {
    return;
  }

  if (event.data.type !== CAPTURE_EVENT) {
    return;
  }

  try {
    const result = await sendRuntimeMessage({
      type: 'YME_CAPTURE_RESPONSE',
      payload: event.data.payload,
    });

    currentStatus = {
      ...currentStatus,
      responsesCount: result.responsesCount ?? currentStatus.responsesCount,
    };
    await refreshStatus();
  } catch (_) {
    // Storage failures are surfaced when the panel requests status or export.
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'YME_TOGGLE_PANEL') {
    togglePanel();
  }
});

const restoreCollectionMode = async () => {
  currentStatus = await sendRuntimeMessage({ type: 'YME_GET_STATUS' });
  setActiveModeFromCommandValue(currentStatus.collectionMode);
  syncSelectedTracks();

  if (currentStatus.panelOpen) {
    await reopenPanelAfterReload();
    return;
  }

  currentStatus = await sendRuntimeMessage({
    type: 'YME_SET_COLLECTION_ENABLED',
    enabled: false,
  }).catch(() => ({
    ...currentStatus,
    collectionEnabled: false,
  }));

  postPageCommand('setCollectionEnabled', {
    enabled: false,
  });
  postPageCommand('setCollectionMode', {
    mode: getModeCommandValue(),
  });
};

installUrlChangeListener();
restoreCollectionMode().catch(() => {});
