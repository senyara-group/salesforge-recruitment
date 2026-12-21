// Questionnaire DISC en couleurs : passage par le candidat, lecture par le recruteur.
// Le résultat est visible des recruteurs mais ne sert jamais de filtre ni de tri.
const express = require('express');
const authMiddleware = require('../middleware/auth');
const requireRecruiterPlan = require('../middleware/requireRecruiterPlan');
const supabase = require('../supabase');
const { ensureCandidateProfile, ensureRecruiterProfile } = require('../utils/profiles');
const {
  publicQuestionnaire,
  scoreAnswers,
  presentResult,
  resultRow,
  nextEligibleAt,
} = require('../utils/discQuestionnaire');
const { DISC_SELECT, latestDiscRow, latestDiscByCandidate } = require('../utils/discStore');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function routeError(res, error) {
  const status = error.status && error.status < 500 ? error.status : 500;
  if (status === 500) console.error('[disc] erreur', String(error?.message || error).slice(0, 300));
  res.status(status).json({
    error: status === 500 ? 'DISC_ERROR' : (error.code || 'DISC_INVALID'),
    message: status === 500 ? 'Le questionnaire est momentanément indisponible.' : error.message,
  });
}

function retakeInfo(row, now = Date.now()) {
  const eligible = nextEligibleAt(row?.created_at);
  return {
    can_take: !eligible || eligible.getTime() <= now,
    next_eligible_at: eligible ? eligible.toISOString() : null,
  };
}

function createRouter({ client = supabase, candidateProfile = ensureCandidateProfile, recruiterProfile = ensureRecruiterProfile, requirePlan = requireRecruiterPlan, now = () => Date.now() } = {}) {
  const router = express.Router();

  router.get('/questionnaire', authMiddleware, async (req, res) => {
    try {
      await candidateProfile(req.user.id);
      res.json(publicQuestionnaire());
    } catch (error) { routeError(res, error); }
  });

  // Dernier résultat du candidat connecté + date du prochain passage possible.
  router.get('/me', authMiddleware, async (req, res) => {
    try {
      const candidat = await candidateProfile(req.user.id);
      const row = await latestDiscRow(client, candidat.id);
      res.json({ result: presentResult(row), ...retakeInfo(row, now()) });
    } catch (error) { routeError(res, error); }
  });

  router.post('/', authMiddleware, async (req, res) => {
    try {
      const candidat = await candidateProfile(req.user.id);
      const last = await latestDiscRow(client, candidat.id);
      const retake = retakeInfo(last, now());
      if (!retake.can_take) {
        const date = new Date(retake.next_eligible_at).toLocaleDateString('fr-FR');
        return res.status(403).json({ error: 'DISC_RETAKE_TOO_SOON', message: `Tu pourras repasser le test à partir du ${date}.`, next_eligible_at: retake.next_eligible_at });
      }
      const scored = scoreAnswers(req.body?.answers);
      const { data, error } = await client.from('disc_results').insert(resultRow(candidat.id, scored)).select(DISC_SELECT).single();
      if (error) throw error;
      res.status(201).json({ result: presentResult(data), ...retakeInfo(data, now()) });
    } catch (error) { routeError(res, error); }
  });

  // Côté recruteur : couleur d'un candidat (fiche candidat).
  router.get('/candidat/:candidatId', authMiddleware, requirePlan, async (req, res) => {
    try {
      await recruiterProfile(req.user.id);
      if (!UUID.test(String(req.params.candidatId))) return res.status(400).json({ error: 'DISC_INVALID', message: 'Candidat invalide.' });
      const results = await latestDiscByCandidate(client, [req.params.candidatId]);
      res.json({ result: results.get(String(req.params.candidatId)) || null });
    } catch (error) { routeError(res, error); }
  });

  return router;
}

const router = createRouter();
router._test = { createRouter, retakeInfo };
module.exports = router;
