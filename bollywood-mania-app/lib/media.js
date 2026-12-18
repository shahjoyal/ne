// File storage for images and MP3s: a GitHub repository (production) or a local folder (testing).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TYPES = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
};
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const AUDIO_EXT = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac']);

function kindOf(filename) {
  const ext = path.extname(filename || '').toLowerCase();
  if (IMAGE_EXT.has(ext)) return 'image';
  if (AUDIO_EXT.has(ext)) return 'audio';
  return null;
}
const contentType = (p) => TYPES[path.extname(p).toLowerCase()] || 'application/octet-stream';

function uniqueName(original) {
  const ext = path.extname(original || '').toLowerCase();
  const base = path.basename(original || 'file', ext).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'file';
  return `${Date.now()}-${crypto.randomBytes(3).toString('hex')}-${base}${ext}`;
}

/* ---------- local folder ---------- */
function openLocalMedia(dir) {
  const safe = (p) => {
    const full = path.resolve(dir, p);
    if (!full.startsWith(path.resolve(dir) + path.sep)) throw new Error('Bad path');
    return full;
  };
  return {
    kind: 'local folder (data/uploads)',
    async put(buffer, original) {
      fs.mkdirSync(dir, { recursive: true });
      const name = uniqueName(original);
      fs.writeFileSync(safe(name), buffer);
      return name;
    },
    async get(p) { try { return fs.readFileSync(safe(p)); } catch (e) { return null; } },
    async remove(p) { try { fs.unlinkSync(safe(p)); } catch (e) { /* already gone */ } },
  };
}

/* ---------- GitHub repository ---------- */
function openGithubMedia({ token, repo, branch, dir, cacheDir }) {
  const api = `https://api.github.com/repos/${repo}/contents`;
  const headers = (accept) => ({
    Authorization: `Bearer ${token}`,
    Accept: accept || 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'bollywood-mania',
  });
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const check = (p) => {
    if (!p.startsWith(dir + '/') || p.includes('..')) throw new Error('Bad path');
  };
  async function fail(res, what) {
    let msg = res.statusText;
    try { msg = (await res.json()).message || msg; } catch (e) { /* ignore */ }
    throw new Error(`GitHub ${what} failed (${res.status}): ${msg}`);
  }
  async function sha(p) {
    const res = await fetch(`${api}/${enc(p)}?ref=${encodeURIComponent(branch)}`, { headers: headers() });
    if (res.status === 404) return null;
    if (!res.ok) await fail(res, 'lookup');
    return (await res.json()).sha;
  }
  const cacheFile = (p) => path.join(cacheDir, crypto.createHash('sha1').update(p).digest('hex'));
  return {
    kind: `GitHub repo ${repo}@${branch}`,
    async put(buffer, original) {
      const p = `${dir}/${uniqueName(original)}`;
      const body = JSON.stringify({ message: `Add ${path.basename(p)}`, content: buffer.toString('base64'), branch });
      for (let attempt = 0; attempt < 3; attempt++) {
        const res = await fetch(`${api}/${enc(p)}`, { method: 'PUT', headers: { ...headers(), 'Content-Type': 'application/json' }, body });
        if (res.ok) return p;
        if (res.status === 409 && attempt < 2) { await new Promise((r) => setTimeout(r, 400 * (attempt + 1))); continue; }
        await fail(res, 'upload');
      }
    },
    async get(p) {
      check(p);
      const cf = cacheFile(p);
      try { return fs.readFileSync(cf); } catch (e) { /* not cached */ }
      const res = await fetch(`${api}/${enc(p)}?ref=${encodeURIComponent(branch)}`, { headers: headers('application/vnd.github.raw+json') });
      if (res.status === 404) return null;
      if (!res.ok) await fail(res, 'download');
      const buf = Buffer.from(await res.arrayBuffer());
      try { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cf, buf); } catch (e) { /* cache is optional */ }
      return buf;
    },
    async remove(p) {
      check(p);
      const s = await sha(p);
      if (!s) return;
      const res = await fetch(`${api}/${enc(p)}`, {
        method: 'DELETE',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `Remove ${path.basename(p)}`, sha: s, branch }),
      });
      if (!res.ok) await fail(res, 'delete');
      try { fs.unlinkSync(cacheFile(p)); } catch (e) { /* ignore */ }
    },
  };
}

function openMedia() {
  const dataDir = path.join(__dirname, '..', 'data');
  if (process.env.GITHUB_TOKEN) {
    if (!process.env.GITHUB_REPO) throw new Error('GITHUB_REPO is required when GITHUB_TOKEN is set (format: owner/repo).');
    return openGithubMedia({
      token: process.env.GITHUB_TOKEN,
      repo: process.env.GITHUB_REPO,
      branch: process.env.GITHUB_BRANCH || 'main',
      dir: (process.env.GITHUB_MEDIA_DIR || 'bollywood-mania-media').replace(/^\/+|\/+$/g, ''),
      cacheDir: path.join(dataDir, 'cache'),
    });
  }
  return openLocalMedia(path.join(dataDir, 'uploads'));
}

module.exports = { openMedia, kindOf, contentType };
