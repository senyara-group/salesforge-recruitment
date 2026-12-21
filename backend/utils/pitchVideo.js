// Pitch vidéo candidat (spécification du 14/12/2026) : réception du fichier,
// compression 720p et vignette avec ffmpeg quand il est installé, stockage privé,
// liens signés à durée limitée et règle de visibilité « après match ».
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const VIDEO_BUCKET = process.env.VIDEO_BUCKET || 'candidate-videos';
const MAX_VIDEO_UPLOAD_BYTES = 100 * 1024 * 1024; // import : 100 Mo
const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
const MIN_DURATION_S = 10;
const MAX_DURATION_S = 60;
// Un enregistrement arrêté à 60 s pile peut mesurer quelques centièmes de plus.
const DURATION_TOLERANCE_S = 0.6;
const SIGNED_URL_TTL_S = 60 * 60;
const VISIBILITIES = new Set(['all', 'after_match']);
const VIDEO_TYPES = new Map([
  ['.mp4', 'video/mp4'],
  ['.m4v', 'video/mp4'],
  ['.mov', 'video/quicktime'],
  ['.webm', 'video/webm'],
]);
const DURATION_MESSAGE = 'Ta vidéo doit durer entre 10 et 60 secondes.';

function videoError(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

// Lit le corps de la requête en mémoire, en refusant au-delà de maxBytes.
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let exceeded = false;
    req.on('data', (chunk) => {
      if (exceeded) return;
      size += chunk.length;
      if (size > maxBytes) {
        exceeded = true;
        chunks.length = 0;
        reject(videoError('VIDEO_TOO_LARGE', 'Vidéo trop lourde (100 Mo maximum).', 413));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!exceeded) resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

// Découpe un corps multipart/form-data sans le convertir en texte (fichiers binaires).
function parseMultipart(body, contentType = '') {
  const match = String(contentType).match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  const boundary = match?.[1] || match?.[2];
  if (!boundary) throw videoError('VIDEO_BAD_FORM', 'Formulaire invalide.');
  const delimiter = Buffer.from(`--${boundary}`);
  const fields = {};
  const files = {};
  let start = body.indexOf(delimiter);
  while (start !== -1) {
    const partStart = start + delimiter.length;
    if (body.slice(partStart, partStart + 2).toString() === '--') break;
    const next = body.indexOf(delimiter, partStart);
    if (next === -1) break;
    const part = body.slice(partStart + 2, next - 2); // retire \r\n de début et de fin
    const headerEnd = part.indexOf('\r\n\r\n');
    if (headerEnd !== -1) {
      const headers = part.slice(0, headerEnd).toString('utf8');
      const content = part.slice(headerEnd + 4);
      const name = headers.match(/name="([^"]*)"/i)?.[1];
      const filename = headers.match(/filename="([^"]*)"/i)?.[1];
      const type = headers.match(/content-type:\s*([^\r\n;]+)/i)?.[1]?.trim().toLowerCase() || '';
      if (name && filename !== undefined) files[name] = { filename, contentType: type, buffer: content };
      else if (name) fields[name] = content.toString('utf8');
    }
    start = next;
  }
  return { fields, files };
}

function videoExtension(file) {
  const ext = path.extname(String(file?.filename || '')).toLowerCase();
  if (VIDEO_TYPES.has(ext)) return ext;
  const type = String(file?.contentType || '');
  if (type.startsWith('video/mp4')) return '.mp4';
  if (type.startsWith('video/quicktime')) return '.mov';
  if (type.startsWith('video/webm')) return '.webm';
  return null;
}

function checkDuration(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value < MIN_DURATION_S || value > MAX_DURATION_S + DURATION_TOLERANCE_S) {
    throw videoError('VIDEO_DURATION', DURATION_MESSAGE);
  }
  return Math.min(MAX_DURATION_S, Math.round(value * 10) / 10);
}

let ffmpegAvailable;
function hasFfmpeg() {
  if (ffmpegAvailable === undefined) {
    try {
      ffmpegAvailable = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'], { timeout: 5000 }).status === 0
        && spawnSync(process.env.FFPROBE_PATH || 'ffprobe', ['-version'], { timeout: 5000 }).status === 0;
    } catch (e) {
      ffmpegAvailable = false;
    }
  }
  return ffmpegAvailable;
}

function run(command, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(`${path.basename(command)} a échoué (${code}) ${stderr}`));
    });
  });
}

// Compression 720p (H.264 + AAC, lecture iPhone / Android / ordinateur) et vignette.
// Sans ffmpeg (poste de développement), la vidéo est gardée telle quelle.
async function processVideo(buffer, ext, declaredDuration) {
  if (!hasFfmpeg()) {
    return {
      duration: checkDuration(declaredDuration),
      video: buffer,
      videoExt: ext === '.mov' ? '.mov' : ext,
      thumbnail: null,
    };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pitch-'));
  const input = path.join(dir, `in${ext}`);
  const output = path.join(dir, 'out.mp4');
  const thumb = path.join(dir, 'thumb.jpg');
  try {
    fs.writeFileSync(input, buffer);
    const probe = await run(process.env.FFPROBE_PATH || 'ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', input,
    ], 30000).catch(() => '');
    const probed = Number.parseFloat(probe);
    const duration = checkDuration(Number.isFinite(probed) && probed > 0 ? probed : declaredDuration);
    const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
    // Le petit côté passe à 720 px au plus (portrait comme paysage).
    await run(ffmpeg, [
      '-y', '-i', input,
      '-vf', "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'",
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', '-t', String(MAX_DURATION_S + 1),
      output,
    ]);
    await run(ffmpeg, ['-y', '-ss', '1', '-i', output, '-frames:v', '1', '-vf', 'scale=-2:480', '-q:v', '4', thumb], 30000)
      .catch(() => null);
    return {
      duration,
      video: fs.readFileSync(output),
      videoExt: '.mp4',
      thumbnail: fs.existsSync(thumb) ? fs.readFileSync(thumb) : null,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const CONTENT_TYPES = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm' };

function newStoragePaths(candidateId, videoExt) {
  const key = crypto.randomUUID();
  return {
    video: `${candidateId}/${key}${videoExt}`,
    thumbnail: `${candidateId}/${key}.jpg`,
    contentType: CONTENT_TYPES[videoExt] || 'video/mp4',
  };
}

async function signedUrl(client, storagePath) {
  if (!storagePath) return '';
  const { data, error } = await client.storage.from(VIDEO_BUCKET).createSignedUrl(storagePath, SIGNED_URL_TTL_S);
  return error ? '' : (data?.signedUrl || '');
}

async function removeFiles(client, paths) {
  const list = paths.filter(Boolean);
  if (!list.length) return;
  const { error } = await client.storage.from(VIDEO_BUCKET).remove(list);
  if (error) throw error;
}

// Supprime toutes les vidéos d'un candidat (fichiers compris).
async function deleteCandidateVideos(client, candidateId) {
  const { data, error } = await client.from('candidate_videos')
    .select('id,storage_path,thumbnail_path').eq('candidate_id', candidateId);
  if (error) throw error;
  const rows = data || [];
  await removeFiles(client, rows.flatMap((row) => [row.storage_path, row.thumbnail_path]));
  if (rows.length) {
    const { error: deleteError } = await client.from('candidate_videos').delete().eq('candidate_id', candidateId);
    if (deleteError) throw deleteError;
  }
  return rows.length;
}

// Candidats ayant matché avec au moins une offre de ce recruteur.
async function matchedCandidateIds(client, recruteurId, candidateIds) {
  if (!recruteurId || !candidateIds.length) return new Set();
  const { data: offres, error } = await client.from('offres').select('id').eq('recruteur_id', recruteurId);
  if (error) throw error;
  const offreIds = (offres || []).map((o) => o.id);
  if (!offreIds.length) return new Set();
  const { data: matchs, error: matchError } = await client.from('matchs').select('candidat_id')
    .in('offre_id', offreIds).in('candidat_id', candidateIds);
  if (matchError) throw matchError;
  return new Set((matchs || []).map((m) => String(m.candidat_id)));
}

// État de la vidéo vue par un recruteur :
// available (lien signé) | after_match (« disponible après le match ») | null (aucune vidéo visible).
async function videoStatesForRecruiter(client, recruteurId, candidateIds) {
  const ids = [...new Set(candidateIds.filter(Boolean).map(String))];
  const states = new Map();
  if (!ids.length) return states;
  const { data, error } = await client.from('candidate_videos')
    .select('id,candidate_id,storage_path,thumbnail_path,duration_s,visibility,status')
    .in('candidate_id', ids).eq('status', 'active');
  if (error) throw error;
  const rows = data || [];
  const needsMatch = rows.filter((row) => row.visibility === 'after_match').map((row) => String(row.candidate_id));
  const matched = await matchedCandidateIds(client, recruteurId, needsMatch);
  await Promise.all(rows.map(async (row) => {
    const key = String(row.candidate_id);
    if (row.visibility === 'after_match' && !matched.has(key)) {
      states.set(key, { state: 'after_match' });
      return;
    }
    const [url, thumbnailUrl] = await Promise.all([signedUrl(client, row.storage_path), signedUrl(client, row.thumbnail_path)]);
    states.set(key, url
      ? { state: 'available', id: row.id, url, thumbnail_url: thumbnailUrl, duration_s: Number(row.duration_s) }
      : { state: 'after_match' });
  }));
  return states;
}

module.exports = {
  VIDEO_BUCKET,
  MAX_VIDEO_UPLOAD_BYTES,
  MAX_THUMBNAIL_BYTES,
  MIN_DURATION_S,
  MAX_DURATION_S,
  VISIBILITIES,
  DURATION_MESSAGE,
  videoError,
  readBody,
  parseMultipart,
  videoExtension,
  checkDuration,
  hasFfmpeg,
  processVideo,
  newStoragePaths,
  signedUrl,
  removeFiles,
  deleteCandidateVideos,
  matchedCandidateIds,
  videoStatesForRecruiter,
};
