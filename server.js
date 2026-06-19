require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname)));

const TEMP_DIR = path.join(__dirname, 'temp');
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });

const IS_WIN = process.platform === 'win32';
const BIN_NAME = IS_WIN ? 'yt-dlp.exe' : 'yt-dlp';
const BIN_PATH = path.join(__dirname, BIN_NAME);

let YTDlpWrap, ytDlp;

async function initYtDlp() {
  YTDlpWrap = require('yt-dlp-wrap').default;
  if (!fs.existsSync(BIN_PATH)) {
    console.log('⬇ Downloading yt-dlp binary...');
    try {
      await YTDlpWrap.downloadFromGithub(BIN_PATH);
      console.log('✓ yt-dlp downloaded');
    } catch (e) {
      console.log('  Could not auto-download, trying system yt-dlp...');
    }
  }
  ytDlp = new YTDlpWrap(fs.existsSync(BIN_PATH) ? BIN_PATH : undefined);
  try {
    const v = await ytDlp.getVersion();
    console.log(`✓ yt-dlp ${v}`);
  } catch (e) {
    console.error('✗ yt-dlp not found. Install from https://github.com/yt-dlp/yt-dlp');
    process.exit(1);
  }
}

function detectPlatform(url) {
  if (/youtube\.com|youtu\.be/.test(url)) return 'YouTube';
  if (/instagram\.com/.test(url)) return 'Instagram';
  return 'Other';
}

function formatDuration(sec) {
  if (!sec) return null;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// GET video info
app.post('/api/info', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL required' });
  try {
    const info = await ytDlp.getVideoInfo([url, '--no-playlist']);
    res.json({
      title: info.title,
      thumbnail: info.thumbnail,
      duration: formatDuration(info.duration),
      uploader: info.uploader || info.channel || '',
      platform: detectPlatform(url),
    });
  } catch (err) {
    console.error(err.message);
    res.status(400).json({ error: 'Could not fetch video info. Check the URL and try again.' });
  }
});

// Download video
app.get('/api/download', async (req, res) => {
  const { url, quality, type } = req.query;
  if (!url) return res.status(400).json({ error: 'URL required' });

  const id = uuidv4();
  const outputTemplate = path.join(TEMP_DIR, `${id}.%(ext)s`);
  const q = parseInt(quality) || 720;

  let formatArg, extraArgs = [], isAudio = false;

  if (type === 'audio') {
    formatArg = 'bestaudio/best';
    extraArgs = ['--extract-audio', '--audio-format', 'mp3', '--audio-quality', '0'];
    isAudio = true;
  } else if (type === 'video-only') {
    formatArg = `bestvideo[height<=${q}][ext=mp4]/bestvideo[height<=${q}]`;
    extraArgs = ['--remux-video', 'mp4'];
  } else {
    // Video + Audio — prefer MP4 streams, merge to MP4
    formatArg = `bestvideo[height<=${q}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${q}]+bestaudio/best[height<=${q}]/best`;
    extraArgs = ['--merge-output-format', 'mp4'];
  }

  const args = [url, '-f', formatArg, '-o', outputTemplate, '--no-playlist', '--no-warnings', ...extraArgs];

  console.log(`⬇ Download: type=${type} quality=${q} url=${url}`);
  console.log(`  args: ${args.join(' ')}`);

  try {
    const output = await ytDlp.execPromise(args);
    console.log(`  yt-dlp output: ${output}`);

    const files = fs.readdirSync(TEMP_DIR).filter(f => f.startsWith(id));
    if (!files.length) throw new Error('Output file not found');

    const filePath = path.join(TEMP_DIR, files[0]);
    const ext = path.extname(files[0]).slice(1);
    const stat = fs.statSync(filePath);
    const downloadName = isAudio ? 'audio.mp3' : `video_${q}p.${ext}`;

    console.log(`  ✓ Serving: ${downloadName} (${(stat.size / 1048576).toFixed(1)} MB)`);

    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Type', isAudio ? 'audio/mpeg' : 'video/mp4');

    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
    stream.on('close', () => fs.unlink(filePath, () => {}));
  } catch (err) {
    console.error(err.message);
    if (!res.headersSent) res.status(500).json({ error: 'Download failed: ' + err.message });
  }
});

// Create Stripe Checkout Session for Donation
app.post('/api/donate', async (req, res) => {
  try {
    const origin = req.headers.origin || `http://${req.headers.host}`;
    
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: {
              name: 'Donation - Universal Video Downloader',
              description: 'Thank you for supporting this open source project!',
            },
            unit_amount: 500, // $5.00 fixed donation amount
          },
          quantity: 1,
        },
      ],
      mode: 'payment',
      success_url: `${origin}/?success=true`,
      cancel_url: `${origin}/?canceled=true`,
    });

    res.json({ url: session.url });
  } catch (error) {
    console.error('Stripe error:', error.message);
    res.status(500).json({ error: 'Failed to create checkout session. Ensure STRIPE_SECRET_KEY is valid.' });
  }
});

// Cleanup temp files older than 30 min
setInterval(() => {
  const now = Date.now();
  try {
    fs.readdirSync(TEMP_DIR).forEach(f => {
      const fp = path.join(TEMP_DIR, f);
      if (now - fs.statSync(fp).mtimeMs > 1800000) fs.unlink(fp, () => {});
    });
  } catch (e) {}
}, 600000);

initYtDlp().then(() => {
  app.listen(PORT, () => console.log(`🚀 Running at http://localhost:${PORT}`));
});
