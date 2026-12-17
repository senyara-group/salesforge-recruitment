// Pitch vidéo candidat : envoi, visibilité, suppression, lecture par le recruteur, signalement.
const express = require('express');
const authMiddleware = require('../middleware/auth');
const requireRecruiterPlan = require('../middleware/requireRecruiterPlan');
const supabase = require('../supabase');
const { ensureCandidateProfile, ensureRecruiterProfile } = require('../utils/profiles');
const video = require('../utils/pitchVideo');
const { isAnonymousCandidate } = require('../utils/candidateDeckQuery');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIDEO_SELECT = 'id,candidate_id,storage_path,thumbnail_path,duration_s,visibility,consent_at,status,created_at';

function routeError(res, error) {
  const status = error.status && error.status < 500 ? error.status : 500;
  if (status === 500) console.error('[pitch-video] erreur', String(error?.message || error).slice(0, 300));
  res.status(status).json({
    error: status === 500 ? 'VIDEO_ERROR' : (error.code || 'VIDEO_INVALID'),
    message: status === 500 ? 'Le pitch vidéo est momentanément indisponible.' : error.message,
  });
}

async function currentVideo(client, candidateId) {
  const { data, error } = await client.from('candidate_videos').select(VIDEO_SELECT)
    .eq('candidate_id', candidateId).neq('status', 'removed')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data || null;
}

// Vidéo vue par son propre auteur (lien signé même en attente de vérification).
async function ownerView(client, row) {
  if (!row) return null;
  const [url, thumbnailUrl] = await Promise.all([
    video.signedUrl(client, row.storage_path),
    video.signedUrl(client, row.thumbnail_path),
  ]);
  return {
    id: row.id,
    duration_s: Number(row.duration_s),
    visibility: row.visibility,
    status: row.status,
    created_at: row.created_at,
    url,
    thumbnail_url: thumbnailUrl,
  };
}

function createRouter({
  client = supabase,
  candidateProfile = ensureCandidateProfile,
  recruiterProfile = ensureRecruiterProfile,
  requirePlan = requireRecruiterPlan,
  processVideo = video.processVideo,
} = {}) {
  const router = express.Router();

  router.get('/me', authMiddleware, async (req, res) => {
    try {
      const candidat = await candidateProfile(req.user.id);
      res.json({ video: await ownerView(client, await currentVideo(client, candidat.id)) });
    } catch (error) { routeError(res, error); }
  });

  // multipart/form-data : video (fichier), thumbnail (jpeg facultatif), duration, visibility, consent.
  router.post('/', authMiddleware, async (req, res) => {
    try {
      const candidat = await candidateProfile(req.user.id);
      const body = await video.readBody(req, video.MAX_VIDEO_UPLOAD_BYTES + video.MAX_THUMBNAIL_BYTES + 64 * 1024);
      const { fields, files } = video.parseMultipart(body, req.headers['content-type']);
      if (fields.consent !== 'true') {
        throw video.videoError('VIDEO_CONSENT', 'Coche la case de consentement pour envoyer ta vidéo.');
      }
      const visibility = video.VISIBILITIES.has(fields.visibility) ? fields.visibility : 'after_match';
      const file = files.video;
      if (!file?.buffer?.length) throw video.videoError('VIDEO_MISSING', 'Aucune vidéo reçue.');
      if (file.buffer.length > video.MAX_VIDEO_UPLOAD_BYTES) throw video.videoError('VIDEO_TOO_LARGE', 'Vidéo trop lourde (100 Mo maximum).', 413);
      const ext = video.videoExtension(file);
      if (!ext) throw video.videoError('VIDEO_FORMAT', 'Format non pris en charge. Utilise une vidéo MP4 ou MOV.');

      const processed = await processVideo(file.buffer, ext, fields.duration);
      let thumbnail = processed.thumbnail;
      const clientThumb = files.thumbnail;
      if (!thumbnail && clientThumb?.buffer?.length && clientThumb.buffer.length <= video.MAX_THUMBNAIL_BYTES
        && clientThumb.contentType === 'image/jpeg' && clientThumb.buffer[0] === 0xff && clientThumb.buffer[1] === 0xd8) {
        thumbnail = clientThumb.buffer;
      }

      const paths = video.newStoragePaths(candidat.id, processed.videoExt);
      const bucket = client.storage.from(video.VIDEO_BUCKET);
      const { error: uploadError } = await bucket.upload(paths.video, processed.video, { contentType: paths.contentType, upsert: false });
      if (uploadError) {
        if (/size|large|exceed/i.test(uploadError.message || '')) throw video.videoError('VIDEO_TOO_LARGE', 'Vidéo trop lourde après compression. Essaie une vidéo plus courte.', 413);
        throw uploadError;
      }
      let thumbnailPath = null;
      if (thumbnail) {
        const { error: thumbError } = await bucket.upload(paths.thumbnail, thumbnail, { contentType: 'image/jpeg', upsert: false });
        if (!thumbError) thumbnailPath = paths.thumbnail;
      }

      // Une seule vidéo par candidat : l'ancienne est supprimée (fichiers compris).
      try {
        await video.deleteCandidateVideos(client, candidat.id);
      } catch (error) {
        await video.removeFiles(client, [paths.video, thumbnailPath]).catch(() => {});
        throw error;
      }
      const { data, error } = await client.from('candidate_videos').insert({
        candidate_id: candidat.id,
        storage_path: paths.video,
        thumbnail_path: thumbnailPath,
        duration_s: processed.duration,
        visibility,
        consent_at: new Date().toISOString(),
        status: 'active',
      }).select(VIDEO_SELECT).single();
      if (error) {
        await video.removeFiles(client, [paths.video, thumbnailPath]).catch(() => {});
        throw error;
      }
      res.status(201).json({ video: await ownerView(client, data), message: 'Ton pitch est en ligne. Tu peux le modifier ou le supprimer depuis ton profil.' });
    } catch (error) { routeError(res, error); }
  });

  router.patch('/me', authMiddleware, async (req, res) => {
    try {
      const candidat = await candidateProfile(req.user.id);
      const visibility = req.body?.visibility;
      if (!video.VISIBILITIES.has(visibility)) throw video.videoError('VIDEO_VISIBILITY', 'Choix de visibilité invalide.');
      const row = await currentVideo(client, candidat.id);
      if (!row) return res.status(404).json({ error: 'VIDEO_NOT_FOUND', message: 'Aucun pitch vidéo.' });
      const { data, error } = await client.from('candidate_videos').update({ visibility })
        .eq('id', row.id).eq('candidate_id', candidat.id).select(VIDEO_SELECT).single();
      if (error) throw error;
      res.json({ video: await ownerView(client, data) });
    } catch (error) { routeError(res, error); }
  });

  // Suppression en un clic, effective immédiatement (fichier compris).
  router.delete('/me', authMiddleware, async (req, res) => {
    try {
      const candidat = await candidateProfile(req.user.id);
      await video.deleteCandidateVideos(client, candidat.id);
      res.json({ video: null });
    } catch (error) { routeError(res, error); }
  });

  // Côté recruteur : vidéo d'un candidat selon la visibilité choisie.
  router.get('/candidat/:candidatId', authMiddleware, requirePlan, async (req, res) => {
    try {
      const recruteur = await recruiterProfile(req.user.id);
      const candidatId = String(req.params.candidatId);
      if (!UUID.test(candidatId)) throw video.videoError('VIDEO_INVALID', 'Candidat invalide.');
      const states = await video.videoStatesForRecruiter(client, recruteur.id, [candidatId]);
      let state = states.get(candidatId) || null;
      // Profil anonyme : jamais de visage avant un match (voir ANONYMITY.md).
      if (state?.state === 'available') {
        const { data: candidat, error } = await client.from('candidats').select('id,axes').eq('id', candidatId).maybeSingle();
        if (error) throw error;
        if (isAnonymousCandidate(candidat || {})) {
          const matched = await video.matchedCandidateIds(client, recruteur.id, [candidatId]);
          if (!matched.has(candidatId)) state = { state: 'after_match' };
        }
      }
      res.json({ video: state });
    } catch (error) { routeError(res, error); }
  });

  // Signalement : la vidéo est masquée jusqu'à la vérification par un administrateur.
  router.post('/:videoId/signaler', authMiddleware, requirePlan, async (req, res) => {
    try {
      const recruteur = await recruiterProfile(req.user.id);
      const videoId = String(req.params.videoId);
      if (!UUID.test(videoId)) throw video.videoError('VIDEO_INVALID', 'Vidéo invalide.');
      const reason = String(req.body?.reason || '').trim().slice(0, 500);
      const { data: row, error } = await client.from('candidate_videos').select('id,candidate_id,status,visibility')
        .eq('id', videoId).maybeSingle();
      if (error) throw error;
      if (!row || row.status === 'removed') return res.status(404).json({ error: 'VIDEO_NOT_FOUND', message: 'Vidéo introuvable.' });
      // Le recruteur doit pouvoir voir la vidéo pour la signaler.
      if (row.status === 'active') {
        const states = await video.videoStatesForRecruiter(client, recruteur.id, [row.candidate_id]);
        if (states.get(String(row.candidate_id))?.state !== 'available') {
          return res.status(404).json({ error: 'VIDEO_NOT_FOUND', message: 'Vidéo introuvable.' });
        }
      }
      const { error: reportError } = await client.from('video_reports')
        .upsert({ video_id: row.id, recruiter_id: recruteur.id, reason }, { onConflict: 'video_id,recruiter_id', ignoreDuplicates: true });
      if (reportError) throw reportError;
      const { error: updateError } = await client.from('candidate_videos').update({ status: 'reported' })
        .eq('id', row.id).eq('status', 'active');
      if (updateError) throw updateError;
      res.json({ reported: true, message: 'Merci. La vidéo est masquée en attendant sa vérification.' });
    } catch (error) { routeError(res, error); }
  });

  return router;
}

const router = createRouter();
router._test = { createRouter, ownerView };
module.exports = router;
