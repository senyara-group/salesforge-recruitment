// Lecture des résultats DISC en base (le dernier résultat est celui affiché).
const { presentResult } = require('./discQuestionnaire');

const DISC_SELECT = 'id,candidate_id,version,raw_r,raw_j,raw_v,raw_b,pct_r,pct_j,pct_v,pct_b,dominant,secondary,created_at';

async function latestDiscRow(client, candidateId) {
  const { data, error } = await client.from('disc_results').select(DISC_SELECT)
    .eq('candidate_id', candidateId).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data || null;
}

// Résumé présentable du dernier résultat de chaque candidat demandé.
async function latestDiscByCandidate(client, candidateIds) {
  const ids = [...new Set(candidateIds.filter(Boolean).map(String))];
  const results = new Map();
  if (!ids.length) return results;
  const { data, error } = await client.from('disc_results').select(DISC_SELECT)
    .in('candidate_id', ids).order('created_at', { ascending: false });
  if (error) throw error;
  for (const row of data || []) {
    const key = String(row.candidate_id);
    if (!results.has(key)) results.set(key, presentResult(row));
  }
  return results;
}

module.exports = { DISC_SELECT, latestDiscRow, latestDiscByCandidate };
