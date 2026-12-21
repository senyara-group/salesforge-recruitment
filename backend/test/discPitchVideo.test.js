// Questionnaire DISC en couleurs et pitch vidéo (spécification du 14/12/2026) : recette automatisée.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

process.env.SUPABASE_URL ||= 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_KEY ||= 'test-service-key';

const disc = require('../utils/discQuestionnaire');
const pitch = require('../utils/pitchVideo');
const discRouter = require('../routes/disc');
const videoRouter = require('../routes/pitchVideo');

const root = path.join(__dirname, '..', '..');
const candidateHtml = fs.readFileSync(path.join(root, 'frontend', '_spaces', 'candidat.html'), 'utf8');
const recruiterHtml = fs.readFileSync(path.join(root, 'frontend', '_spaces', 'recruteur.html'), 'utf8');
const migrationSql = fs.readFileSync(path.join(__dirname, '..', 'disc_pitch_video_migration.sql'), 'utf8');
const CANDIDATE_ID = '11111111-1111-4111-8111-111111111111';
const RECRUITER_ID = '22222222-2222-4222-8222-222222222222';

// ---------- Fausse base (même forme que les autres tests de routes) ----------
class Query {
  constructor(fake, table) { this.fake = fake; this.table = table; this.filters = []; this.operation = 'select'; this.payload = null; }
  select() { return this; }
  insert(payload) { this.operation = 'insert'; this.payload = payload; return this; }
  update(payload) { this.operation = 'update'; this.payload = payload; return this; }
  upsert(payload) { this.operation = 'upsert'; this.payload = payload; return this; }
  delete() { this.operation = 'delete'; return this; }
  eq(key, value) { this.filters.push(['eq', key, value]); return this; }
  neq(key, value) { this.filters.push(['neq', key, value]); return this; }
  in(key, value) { this.filters.push(['in', key, value]); return this; }
  order() { return this; }
  limit() { return this; }
  single() { return this.run(true); }
  maybeSingle() { return this.run(true); }
  then(resolve, reject) { return Promise.resolve(this.run(false)).then(resolve, reject); }
  run(single) {
    const operation = { table: this.table, operation: this.operation, payload: this.payload, filters: [...this.filters], single };
    this.fake.operations.push(operation);
    return this.fake.resolve(operation);
  }
}
function fakeClient(resolve) {
  const client = {
    operations: [],
    storageOps: [],
    resolve,
    from(table) { return new Query(this, table); },
    storage: {
      from: (bucket) => ({
        upload: async (p) => { client.storageOps.push(['upload', bucket, p]); return { error: null }; },
        remove: async (paths) => { client.storageOps.push(['remove', bucket, paths]); return { error: null }; },
        createSignedUrl: async (p) => ({ data: { signedUrl: `https://cdn.example.test/${p}?token=x` }, error: null }),
      }),
    },
  };
  return client;
}
function handler(router, method, routePath) {
  const layer = router.stack.find((item) => item.route?.path === routePath && item.route.methods[method]);
  assert.ok(layer, `${method} ${routePath} absente`);
  return layer.route.stack.at(-1).handle;
}
async function invoke(router, method, routePath, req = {}) {
  const response = { statusCode: 200, payload: undefined };
  const res = { status(code) { response.statusCode = code; return this; }, json(payload) { response.payload = payload; return this; } };
  await handler(router, method, routePath)({ user: { id: 'user-a' }, params: {}, body: {}, headers: {}, ...req }, res);
  return response;
}
const candidateProfile = async () => ({ id: CANDIDATE_ID, user_id: 'user-a' });
const recruiterProfile = async () => ({ id: RECRUITER_ID, user_id: 'user-r' });
const noPlan = (req, res, next) => next();

// Réponses construites pour obtenir des compteurs PLUS / MOINS donnés.
function answersFor(plusColors, moinsColors) {
  return disc.QUESTIONS.map((q, i) => ({
    question_id: q.id,
    plus_option_id: q.options.find((o) => o.color === plusColors[i]).id,
    moins_option_id: q.options.find((o) => o.color === moinsColors[i]).id,
  }));
}
// Exemple de la spécification : MOINS = R 2, J 3, V 11, B 8, jamais la couleur choisie en PLUS.
const EXAMPLE_MOINS = [...Array(10).fill('V'), ...Array(7).fill('B'), 'B', 'R', 'R', 'V', 'J', 'J', 'J'];
function spread(counts) { return Object.entries(counts).flatMap(([color, n]) => Array(n).fill(color)); }

// ---------- DISC : calcul ----------
test('DISC : exemple de la spécification → Rouge 33, Jaune 29, Bleu 21, Vert 17, « Rouge / Jaune »', () => {
  const scored = disc.scoreCounts({ R: 10, J: 7, V: 3, B: 4 }, { R: 2, J: 3, V: 11, B: 8 });
  assert.deepEqual(scored.raw, { R: 8, J: 4, V: -8, B: -4 });
  assert.deepEqual(scored.pct, { R: 33, J: 29, V: 17, B: 21 });
  assert.equal(scored.dominant, 'R');
  assert.equal(scored.secondary, 'J');
  const shown = disc.presentResult({ id: 'x', ...disc.resultRow(CANDIDATE_ID, { answers: [], ...scored }) });
  assert.equal(shown.profile_label, 'Rouge / Jaune');
  assert.equal(shown.badge, 'Rouge · Le Chasseur');
  assert.deepEqual(shown.colors.map((c) => `${c.color} ${c.pct}`), ['Rouge 33', 'Jaune 29', 'Bleu 21', 'Vert 17']);
});

test('DISC : le même exemple passé par les 24 réponses donne le même résultat', () => {
  // Les couleurs PLUS et MOINS ne coïncident jamais à une même question.
  const plus = spread({ R: 10, J: 7, V: 3, B: 4 });
  const moins = EXAMPLE_MOINS;
  plus.forEach((p, i) => assert.notEqual(p, moins[i]));
  const scored = disc.scoreAnswers(answersFor(plus, moins));
  assert.deepEqual(scored.pct, { R: 33, J: 29, V: 17, B: 21 });
  assert.equal(scored.answers.length, 24);
});

test('DISC : les pourcentages font toujours 100', () => {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const colors = disc.COLOR_ORDER;
  for (let run = 0; run < 300; run += 1) {
    const plus = []; const moins = [];
    for (let i = 0; i < 24; i += 1) {
      const p = colors[Math.floor(random() * 4)];
      let m = colors[Math.floor(random() * 4)];
      if (m === p) m = colors[(colors.indexOf(p) + 1) % 4];
      plus.push(p); moins.push(m);
    }
    const { pct } = disc.scoreAnswers(answersFor(plus, moins));
    assert.equal(Object.values(pct).reduce((a, b) => a + b, 0), 100);
  }
});

test('DISC : égalité de brut départagée par les PLUS, égalité persistante affichée « Rouge-Jaune »', () => {
  const byPlus = disc.scoreCounts({ R: 8, J: 6, V: 5, B: 5 }, { R: 4, J: 2, V: 9, B: 9 });
  assert.equal(byPlus.dominant, 'R');
  const tied = disc.scoreCounts({ R: 8, J: 8, V: 4, B: 4 }, { R: 2, J: 2, V: 10, B: 10 });
  assert.equal(tied.dominant, 'R-J');
  assert.equal(tied.secondary, 'V');
  const shown = disc.presentResult({ id: 'x', ...disc.resultRow(CANDIDATE_ID, { answers: [], ...tied }) });
  assert.equal(shown.dominant_label, 'Rouge-Jaune');
  assert.equal(shown.profile_label, 'Rouge-Jaune / Vert');
});

test('DISC : impossible de valider sans PLUS et MOINS, ni avec PLUS = MOINS, ni incomplet', () => {
  const full = answersFor(spread({ R: 6, J: 6, V: 6, B: 6 }), spread({ J: 6, V: 6, B: 6, R: 6 }));
  const same = full.map((a, i) => (i === 3 ? { ...a, moins_option_id: a.plus_option_id } : a));
  assert.throws(() => disc.scoreAnswers(same), { code: 'DISC_SAME_OPTION', message: 'Choisis deux propositions différentes.' });
  const missing = full.map((a, i) => (i === 5 ? { ...a, moins_option_id: '' } : a));
  assert.throws(() => disc.scoreAnswers(missing), { code: 'DISC_INCOMPLETE' });
  assert.throws(() => disc.scoreAnswers(full.slice(0, 23)), { code: 'DISC_INCOMPLETE' });
  const foreign = full.map((a, i) => (i === 0 ? { ...a, plus_option_id: 'Q2A' } : a));
  assert.throws(() => disc.scoreAnswers(foreign), { code: 'DISC_UNKNOWN_OPTION' });
});

test('DISC : questionnaire mélangé, sans couleur, 24 questions de 4 propositions', () => {
  const a = disc.publicQuestionnaire(() => 0.1);
  const b = disc.publicQuestionnaire(() => 0.9);
  assert.equal(a.questions.length, 24);
  assert.ok(a.questions.every((q) => q.options.length === 4));
  assert.doesNotMatch(JSON.stringify(a), /"color"|Rouge|#E5322D/);
  assert.notDeepEqual(a.questions[0].options.map((o) => o.id), b.questions[0].options.map((o) => o.id));
});

test('DISC : nouveau passage possible 3 mois après le dernier', () => {
  const next = disc.nextEligibleAt('2026-12-17T10:00:00.000Z');
  assert.equal(next.toISOString().slice(0, 10), '2027-03-17');
  const { retakeInfo } = discRouter._test;
  assert.equal(retakeInfo({ created_at: '2026-12-17T10:00:00.000Z' }, Date.parse('2027-01-10')).can_take, false);
  assert.equal(retakeInfo({ created_at: '2026-12-17T10:00:00.000Z' }, Date.parse('2027-03-18')).can_take, true);
  assert.equal(retakeInfo(null).can_take, true);
});

test('DISC route : un second passage avant 3 mois est refusé sans écriture', async () => {
  const client = fakeClient(() => ({ data: { id: 'r1', created_at: new Date().toISOString(), dominant: 'R', pct_r: 100, pct_j: 0, pct_v: 0, pct_b: 0 }, error: null }));
  const router = discRouter._test.createRouter({ client, candidateProfile });
  const response = await invoke(router, 'post', '/', { body: { answers: [] } });
  assert.equal(response.statusCode, 403);
  assert.equal(response.payload.error, 'DISC_RETAKE_TOO_SOON');
  assert.equal(client.operations.some((op) => op.operation === 'insert'), false);
});

test('DISC route : le résultat est calculé côté serveur et rattaché au profil connecté', async () => {
  const client = fakeClient((op) => (op.operation === 'insert'
    ? { data: { id: 'r2', created_at: new Date().toISOString(), ...op.payload }, error: null }
    : { data: null, error: null }));
  const router = discRouter._test.createRouter({ client, candidateProfile });
  const answers = answersFor(spread({ R: 10, J: 7, V: 3, B: 4 }), EXAMPLE_MOINS);
  const response = await invoke(router, 'post', '/', { body: { answers, candidate_id: 'autre', pct_r: 100 } });
  assert.equal(response.statusCode, 201);
  const write = client.operations.find((op) => op.operation === 'insert');
  assert.equal(write.payload.candidate_id, CANDIDATE_ID);
  assert.equal(write.payload.pct_r, 33);
  assert.equal(response.payload.result.profile_label, 'Rouge / Jaune');
});

test('DISC : aucun filtre ni tri recruteur sur la couleur', () => {
  const deckQuery = fs.readFileSync(path.join(__dirname, '..', 'utils', 'candidateDeckQuery.js'), 'utf8');
  assert.doesNotMatch(deckQuery, /disc/i);
  assert.doesNotMatch(recruiterHtml, /data-filter-group="disc|filt-disc|disc_color/i);
  const candidats = fs.readFileSync(path.join(__dirname, '..', 'routes', 'candidats.js'), 'utf8');
  assert.doesNotMatch(candidats, /order\(['"][^'"]*disc|pct_[rjvb]/);
});

test('DISC : textes de l’app repris mot pour mot', () => {
  for (const text of [
    'Ce questionnaire décrit ton style de communication et de vente selon le modèle DISC. Ton résultat (couleur dominante et répartition) sera visible sur ton profil par les recruteurs. Tu peux repasser le test tous les 3 mois.',
    '24 questions, environ 5 minutes. Pour chaque question, choisis la proposition qui te ressemble le PLUS et celle qui te ressemble le MOINS. Il n’y a pas de bonne ou de mauvaise réponse : réponds spontanément.',
    'Ta couleur décrit ton style de communication. Elle ne remplace pas ton score de vente.',
    'Choisis deux propositions différentes.',
    'Partager ma couleur',
  ]) assert.ok(candidateHtml.includes(text), text);
  assert.ok(recruiterHtml.includes('La couleur DISC indique un style de communication, pas une compétence. Elle ne doit pas servir de critère unique de sélection.'));
  assert.match(candidateHtml, /canvas\.width = 1080; canvas\.height = 1920;/);
});

// ---------- Pitch vidéo ----------
test('Vidéo : moins de 10 s ou plus de 60 s refusée avec un message clair', () => {
  assert.throws(() => pitch.checkDuration(9.4), { code: 'VIDEO_DURATION', message: 'Ta vidéo doit durer entre 10 et 60 secondes.' });
  assert.throws(() => pitch.checkDuration(75), { code: 'VIDEO_DURATION' });
  assert.throws(() => pitch.checkDuration('abc'), { code: 'VIDEO_DURATION' });
  assert.equal(pitch.checkDuration(10), 10);
  assert.equal(pitch.checkDuration(60.3), 60);
});

test('Vidéo : le formulaire multipart garde les octets binaires intacts', () => {
  const bytes = Buffer.from([0x00, 0xff, 0x0d, 0x0a, 0x2d, 0x2d, 0x80, 0x10]);
  const body = Buffer.concat([
    Buffer.from('--XyZ\r\nContent-Disposition: form-data; name="consent"\r\n\r\ntrue\r\n'),
    Buffer.from('--XyZ\r\nContent-Disposition: form-data; name="video"; filename="pitch.mp4"\r\nContent-Type: video/mp4\r\n\r\n'),
    bytes,
    Buffer.from('\r\n--XyZ--\r\n'),
  ]);
  const { fields, files } = pitch.parseMultipart(body, 'multipart/form-data; boundary=XyZ');
  assert.equal(fields.consent, 'true');
  assert.equal(files.video.filename, 'pitch.mp4');
  assert.deepEqual([...files.video.buffer], [...bytes]);
  assert.equal(pitch.videoExtension(files.video), '.mp4');
  assert.equal(pitch.videoExtension({ filename: 'a.avi', contentType: 'video/x-msvideo' }), null);
});

function multipartRequest(parts) {
  const chunks = [];
  for (const [name, value, filename, type] of parts) {
    chunks.push(Buffer.from(`--B\r\nContent-Disposition: form-data; name="${name}"${filename ? `; filename="${filename}"` : ''}\r\n${type ? `Content-Type: ${type}\r\n` : ''}\r\n`));
    chunks.push(Buffer.isBuffer(value) ? value : Buffer.from(value));
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from('--B--\r\n'));
  const body = Buffer.concat(chunks);
  const listeners = {};
  const req = {
    user: { id: 'user-a' },
    params: {},
    headers: { 'content-type': 'multipart/form-data; boundary=B' },
    on(event, fn) { listeners[event] = fn; if (event === 'end') setImmediate(() => { listeners.data?.(body); listeners.end(); }); return this; },
  };
  return req;
}
const fakeProcess = async (buffer, ext, duration) => ({ duration: pitch.checkDuration(duration), video: buffer, videoExt: ext, thumbnail: null });

test('Vidéo : la case de consentement est obligatoire', async () => {
  const client = fakeClient(() => ({ data: null, error: null }));
  const router = videoRouter._test.createRouter({ client, candidateProfile, processVideo: fakeProcess });
  const req = multipartRequest([['visibility', 'all'], ['duration', '30'], ['video', Buffer.from('mp4'), 'pitch.mp4', 'video/mp4']]);
  const response = await invoke(router, 'post', '/', req);
  assert.equal(response.statusCode, 400);
  assert.equal(response.payload.error, 'VIDEO_CONSENT');
  assert.equal(client.storageOps.length, 0);
});

test('Vidéo : durée hors limites refusée avant tout stockage', async () => {
  const client = fakeClient(() => ({ data: null, error: null }));
  const router = videoRouter._test.createRouter({ client, candidateProfile, processVideo: fakeProcess });
  const req = multipartRequest([['consent', 'true'], ['duration', '95'], ['video', Buffer.from('mp4'), 'pitch.mp4', 'video/mp4']]);
  const response = await invoke(router, 'post', '/', req);
  assert.equal(response.statusCode, 400);
  assert.equal(response.payload.message, 'Ta vidéo doit durer entre 10 et 60 secondes.');
  assert.equal(client.storageOps.length, 0);
});

test('Vidéo : envoi valide stocké en privé, ancienne vidéo supprimée, visibilité « après match » par défaut', async () => {
  const old = { id: 'v-old', storage_path: `${CANDIDATE_ID}/old.mp4`, thumbnail_path: `${CANDIDATE_ID}/old.jpg` };
  const client = fakeClient((op) => {
    if (op.table === 'candidate_videos' && op.operation === 'select') return { data: [old], error: null };
    if (op.operation === 'insert') return { data: { id: 'v-new', ...op.payload, created_at: 'now' }, error: null };
    return { data: null, error: null };
  });
  const router = videoRouter._test.createRouter({ client, candidateProfile, processVideo: fakeProcess });
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const req = multipartRequest([['consent', 'true'], ['duration', '42'], ['video', Buffer.from('mp4-bytes'), 'pitch.mp4', 'video/mp4'], ['thumbnail', jpeg, 'vignette.jpg', 'image/jpeg']]);
  const response = await invoke(router, 'post', '/', req);
  assert.equal(response.statusCode, 201, JSON.stringify(response.payload));
  const insert = client.operations.find((op) => op.operation === 'insert');
  assert.equal(insert.payload.candidate_id, CANDIDATE_ID);
  assert.equal(insert.payload.visibility, 'after_match');
  assert.equal(insert.payload.duration_s, 42);
  assert.ok(insert.payload.consent_at);
  assert.ok(client.storageOps.some(([op, , paths]) => op === 'remove' && paths.includes(old.storage_path) && paths.includes(old.thumbnail_path)));
  assert.equal(client.storageOps.filter(([op]) => op === 'upload').length, 2);
  assert.equal(response.payload.message, 'Ton pitch est en ligne. Tu peux le modifier ou le supprimer depuis ton profil.');
});

test('Vidéo : la suppression retire aussi le fichier du stockage', async () => {
  const row = { id: 'v1', storage_path: `${CANDIDATE_ID}/a.mp4`, thumbnail_path: `${CANDIDATE_ID}/a.jpg` };
  const client = fakeClient((op) => (op.operation === 'select' ? { data: [row], error: null } : { data: null, error: null }));
  const router = videoRouter._test.createRouter({ client, candidateProfile });
  const response = await invoke(router, 'delete', '/me');
  assert.equal(response.statusCode, 200);
  assert.deepEqual(client.storageOps[0], ['remove', pitch.VIDEO_BUCKET, [row.storage_path, row.thumbnail_path]]);
  assert.ok(client.operations.some((op) => op.table === 'candidate_videos' && op.operation === 'delete'));
});

function visibilityClient({ visibility, matched, status = 'active' }) {
  return fakeClient((op) => {
    if (op.table === 'candidate_videos') {
      const active = op.filters.some(([kind, key, value]) => kind === 'eq' && key === 'status' && value === 'active');
      return { data: status === 'active' || !active ? [{ id: 'v1', candidate_id: CANDIDATE_ID, storage_path: 'p.mp4', thumbnail_path: 'p.jpg', duration_s: 30, visibility, status }] : [], error: null };
    }
    if (op.table === 'offres') return { data: [{ id: 'o1' }], error: null };
    if (op.table === 'matchs') return { data: matched ? [{ candidat_id: CANDIDATE_ID }] : [], error: null };
    if (op.table === 'candidats') return { data: { id: CANDIDATE_ID, axes: {} }, error: null };
    return { data: null, error: null };
  });
}

test('Vidéo : « après match » invisible avant le match, visible après', async () => {
  const before = await pitch.videoStatesForRecruiter(visibilityClient({ visibility: 'after_match', matched: false }), RECRUITER_ID, [CANDIDATE_ID]);
  assert.deepEqual(before.get(CANDIDATE_ID), { state: 'after_match' });
  const after = await pitch.videoStatesForRecruiter(visibilityClient({ visibility: 'after_match', matched: true }), RECRUITER_ID, [CANDIDATE_ID]);
  assert.equal(after.get(CANDIDATE_ID).state, 'available');
  assert.match(after.get(CANDIDATE_ID).url, /^https:\/\/.*token=/);
  const open = await pitch.videoStatesForRecruiter(visibilityClient({ visibility: 'all', matched: false }), RECRUITER_ID, [CANDIDATE_ID]);
  assert.equal(open.get(CANDIDATE_ID).state, 'available');
});

test('Vidéo : une vidéo signalée est masquée jusqu’à la vérification', async () => {
  const states = await pitch.videoStatesForRecruiter(visibilityClient({ visibility: 'all', matched: true, status: 'reported' }), RECRUITER_ID, [CANDIDATE_ID]);
  assert.equal(states.has(CANDIDATE_ID), false);
  const client = visibilityClient({ visibility: 'all', matched: false });
  const router = videoRouter._test.createRouter({ client, recruiterProfile, requirePlan: noPlan });
  const response = await invoke(router, 'post', '/:videoId/signaler', { params: { videoId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }, body: { reason: 'Contenu inapproprié' } });
  assert.equal(response.statusCode, 200);
  assert.ok(client.operations.some((op) => op.table === 'video_reports' && op.operation === 'upsert' && op.payload.recruiter_id === RECRUITER_ID));
  assert.ok(client.operations.some((op) => op.table === 'candidate_videos' && op.operation === 'update' && op.payload.status === 'reported'));
});

test('Vidéo : profil anonyme jamais montré avant un match, même « visible par tous »', async () => {
  const client = fakeClient((op) => {
    if (op.table === 'candidate_videos') return { data: [{ id: 'v1', candidate_id: CANDIDATE_ID, storage_path: 'p.mp4', duration_s: 30, visibility: 'all', status: 'active' }], error: null };
    if (op.table === 'candidats') return { data: { id: CANDIDATE_ID, axes: { meta: { anonyme: true } } }, error: null };
    if (op.table === 'offres') return { data: [{ id: 'o1' }], error: null };
    if (op.table === 'matchs') return { data: [], error: null };
    return { data: null, error: null };
  });
  const router = videoRouter._test.createRouter({ client, recruiterProfile, requirePlan: noPlan });
  const response = await invoke(router, 'get', '/candidat/:candidatId', { params: { candidatId: CANDIDATE_ID } });
  assert.deepEqual(response.payload.video, { state: 'after_match' });
});

test('Vidéo : suppression automatique avec le compte, textes de l’app présents', () => {
  const candidats = fs.readFileSync(path.join(__dirname, '..', 'routes', 'candidats.js'), 'utf8');
  const deletion = candidats.slice(candidats.indexOf("router.delete('/compte'"));
  assert.match(deletion.slice(0, 2500), /deleteCandidateVideos\(supabase, candidat\.id\)/);
  assert.match(deletion.slice(0, 2500), /from\('disc_results'\)\.delete\(\)/);
  for (const text of [
    'Montre comment tu parles, pas seulement ce que tu as fait. 60 secondes pour te présenter.',
    'Qui peut voir ta vidéo ?',
    'Tous les recruteurs',
    'Seulement après un match',
    'J’accepte que ma vidéo soit visible par les recruteurs sur SwipSales, selon le réglage de visibilité que j’ai choisi. Je peux la supprimer à tout moment.',
    'Qui es-tu, en une phrase ?',
    'Ta plus belle vente : raconte-la en 20 secondes.',
    'Qu’est-ce que tu cherches maintenant ?',
    'Ajoute ton pitch vidéo',
  ]) assert.ok(candidateHtml.includes(text), text);
  assert.ok(recruiterHtml.includes('Pitch vidéo disponible après le match'));
  assert.ok(recruiterHtml.includes('Signaler'));
});

test('Vidéo : caméra autorisée uniquement pour le site lui-même', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /camera=\(self\), microphone=\(self\), geolocation=\(\)/);
  const shell = fs.readFileSync(path.join(root, 'frontend', 'swipsales_app.html'), 'utf8');
  assert.match(shell, /<iframe id="app-frame"[^>]*allow="camera; microphone"/);
});

// ---------- Migration ----------
test('Migration : rejouable, contraintes et suppressions en cascade', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    await db.exec(fs.readFileSync(path.join(__dirname, 'fixtures', 'supabase_schema_snapshot.sql'), 'utf8'));
    await db.exec(migrationSql);
    await db.exec(migrationSql);
    await db.query("insert into users(id,email,role) values ($1,'c@example.test','candidat')", [CANDIDATE_ID]);
    const candidate = (await db.query('insert into candidats(user_id) values ($1) returning id', [CANDIDATE_ID])).rows[0].id;
    const answers = JSON.stringify(Array.from({ length: 24 }, (_, i) => ({ question_id: `Q${i + 1}` })));
    await db.query(`insert into disc_results(candidate_id,answers,raw_r,raw_j,raw_v,raw_b,pct_r,pct_j,pct_v,pct_b,dominant,secondary)
      values ($1,$2,8,4,-8,-4,33,29,17,21,'R','J')`, [candidate, answers]);
    await assert.rejects(db.query(`insert into disc_results(candidate_id,answers,raw_r,raw_j,raw_v,raw_b,pct_r,pct_j,pct_v,pct_b,dominant)
      values ($1,$2,0,0,0,0,30,30,30,30,'R')`, [candidate, answers]));
    await db.query("insert into candidate_videos(candidate_id,storage_path,duration_s,consent_at) values ($1,'a.mp4',30,now())", [candidate]);
    await assert.rejects(db.query("insert into candidate_videos(candidate_id,storage_path,duration_s,consent_at) values ($1,'b.mp4',30,now())", [candidate]));
    await assert.rejects(db.query("insert into candidate_videos(candidate_id,storage_path,duration_s,consent_at,status) values ($1,'c.mp4',75,now(),'removed')", [candidate]));
    const video = (await db.query('select id, visibility from candidate_videos')).rows[0];
    assert.equal(video.visibility, 'after_match');
    await db.query("insert into video_reports(video_id,reason) values ($1,'x')", [video.id]);
    await db.query('delete from candidats where id=$1', [candidate]);
    for (const table of ['disc_results', 'candidate_videos', 'video_reports']) {
      assert.equal((await db.query(`select count(*)::int n from ${table}`)).rows[0].n, 0, table);
    }
  } finally {
    await db.close();
  }
  assert.match(migrationSql, /revoke all on public\.candidate_videos from anon, authenticated/);
});
