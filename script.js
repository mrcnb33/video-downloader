const API = '';
let currentUrl = '';

const urlInput    = document.getElementById('urlInput');
const analyzeBtn  = document.getElementById('analyzeBtn');
const errorMsg    = document.getElementById('errorMsg');
const loadingSection = document.getElementById('loadingSection');
const resultSection  = document.getElementById('resultSection');
const toast       = document.getElementById('toast');
const toastMsg    = document.getElementById('toastMsg');

const themeSelect = document.getElementById('themeSelect');

/* ── Theme Logic ── */
function applyTheme(theme) {
  if (theme === 'system') {
    const isLight = window.matchMedia('(prefers-color-scheme: light)').matches;
    document.documentElement.setAttribute('data-theme', isLight ? 'light' : 'dark');
  } else {
    document.documentElement.setAttribute('data-theme', theme);
  }
}

const savedTheme = localStorage.getItem('theme') || 'system';
themeSelect.value = savedTheme;
applyTheme(savedTheme);

themeSelect.addEventListener('change', (e) => {
  const theme = e.target.value;
  localStorage.setItem('theme', theme);
  applyTheme(theme);
});

window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
  if (themeSelect.value === 'system') applyTheme('system');
});

/* ── Event listeners ── */
analyzeBtn.addEventListener('click', analyzeVideo);
urlInput.addEventListener('keydown', e => { if (e.key === 'Enter') analyzeVideo(); });

const donateBtn = document.getElementById('donateBtn');
if (donateBtn) {
  donateBtn.addEventListener('click', async () => {
    try {
      donateBtn.disabled = true;
      donateBtn.textContent = 'Wait...';
      const response = await fetch(`${API}/api/donate`, { method: 'POST' });
      const session = await response.json();
      if (session.url) {
        window.location.href = session.url; // Redirect to Stripe Checkout
      } else {
        alert(session.error || 'Check backend console. Stripe key may be missing.');
        donateBtn.disabled = false;
        donateBtn.textContent = '☕ Donate';
      }
    } catch (e) {
      alert('Network error connecting to payment gateway.');
      donateBtn.disabled = false;
      donateBtn.textContent = '☕ Donate';
    }
  });
}

/* ── Helpers ── */
function showError(msg) {
  errorMsg.textContent = msg;
  errorMsg.classList.add('show');
}
function hideError() { errorMsg.classList.remove('show'); }

function showLoading(show) {
  loadingSection.classList.toggle('hidden', !show);
  analyzeBtn.disabled = show;
}

function showResult(show) {
  resultSection.classList.toggle('hidden', !show);
  if (show) resultSection.classList.add('fade-in');
}

let toastTimer;
function showToast(msg, duration = 4000) {
  toastMsg.textContent = msg;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), duration);
}

function isValidUrl(url) {
  return /youtube\.com|youtu\.be|instagram\.com/.test(url);
}

/* ── Analyze ── */
async function analyzeVideo() {
  const url = urlInput.value.trim();
  if (!url)            return showError('Please paste a video URL.');
  if (!isValidUrl(url)) return showError('Only YouTube and Instagram URLs are supported.');

  currentUrl = url;
  hideError();
  showResult(false);
  showLoading(true);

  try {
    const res  = await fetch(`${API}/api/info`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error || 'Failed to analyze video.');

    renderVideoInfo(data);
    showResult(true);
  } catch (err) {
    showError(err.message);
  } finally {
    showLoading(false);
  }
}

/* ── Render video info ── */
function renderVideoInfo(info) {
  const thumb    = document.getElementById('thumb');
  const title    = document.getElementById('videoTitle');
  const uploader = document.getElementById('videoUploader');
  const duration = document.getElementById('videoDuration');
  const tag      = document.getElementById('platformTag');

  thumb.src          = info.thumbnail || '';
  thumb.onerror      = () => { thumb.style.display = 'none'; };
  title.textContent  = info.title || 'Untitled';
  uploader.textContent = info.uploader ? `👤 ${info.uploader}` : '';
  duration.textContent = info.duration  ? `⏱ ${info.duration}` : '';

  const platform = (info.platform || 'other').toLowerCase();
  tag.textContent  = info.platform || 'Video';
  tag.className    = `platform-tag ${platform}`;
}

/* ── Download ── */
window.download = function(quality, type) {
  if (!currentUrl) return;

  const labels = {
    'video-audio': quality === 2160 ? '4K video + audio' : `${quality}p video + audio`,
    'video-only':  quality === 2160 ? '4K video (no audio)' : `${quality}p video only`,
    'audio':       'MP3 audio'
  };

  showToast(`⬇ Preparing ${labels[type] || 'download'}… this may take a moment.`, 8000);

  const params = new URLSearchParams({ url: currentUrl, type });
  if (quality) params.set('quality', quality);

  // Trigger browser download
  const a = document.createElement('a');
  a.href = `${API}/api/download?${params.toString()}`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
};

/* ── PWA Service Worker Registration ── */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(reg => console.log('Service Worker registered', reg))
      .catch(err => console.error('Service Worker registration failed', err));
  });
}
