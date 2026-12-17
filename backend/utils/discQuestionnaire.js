// Questionnaire DISC en couleurs SwipSales (spécification du 14/12/2026).
// Questions écrites pour SwipSales : aucun questionnaire ni nom de marque existant.
// Identifiants des propositions : Q1A (Rouge), Q1B (Jaune), Q1C (Vert), Q1D (Bleu).
// La couleur d'une proposition ne quitte jamais le serveur pendant le test.

const DISC_VERSION = 'disc-swipsales-v1';
const COLOR_ORDER = ['R', 'J', 'V', 'B'];
const OPTION_LETTERS = { R: 'A', J: 'B', V: 'C', B: 'D' };

const COLORS = {
  R: { code: 'R', color: 'Rouge', dimension: 'Dominance', name: 'Le Chasseur', hex: '#E5322D' },
  J: { code: 'J', color: 'Jaune', dimension: 'Influence', name: 'Le Connecteur', hex: '#F2B84B' },
  V: { code: 'V', color: 'Vert', dimension: 'Stabilité', name: 'Le Fidélisateur', hex: '#2BD46A' },
  B: { code: 'B', color: 'Bleu', dimension: 'Conformité', name: 'L’Expert', hex: '#3B6BFF' },
};

const PROFILES = {
  R: {
    summary: 'Direct, orienté résultats, à l’aise avec le challenge.',
    strengths: 'Closing, ouverture de nouveaux comptes, négociation ferme, rapidité de décision',
    watchouts: 'Peut aller trop vite sur la découverte ; patience parfois limitée avec les cycles longs',
    environment: 'Objectifs ambitieux, autonomie, variable motivante',
    roles: 'Closer, Business Developer, chasseur grands comptes',
  },
  J: {
    summary: 'Relationnel, enthousiaste, crée du lien facilement.',
    strengths: 'Prospection, réseau et recommandation, présentation et démonstration, événementiel',
    watchouts: 'Suivi administratif et CRM ; peut se disperser',
    environment: 'Contact humain, reconnaissance, variété',
    roles: 'SDR, BDR, Account Executive, partenariats',
  },
  V: {
    summary: 'Fiable, à l’écoute, construit la confiance dans la durée.',
    strengths: 'Gestion de portefeuille, fidélisation et montée en gamme, écoute et découverte, relation long terme',
    watchouts: 'Prospection agressive moins naturelle ; peut éviter les négociations tendues',
    environment: 'Équipe soudée, stabilité, accompagnement',
    roles: 'Account Manager, Customer Success, commercial sédentaire',
  },
  B: {
    summary: 'Rigoureux, analytique, convainc par les faits.',
    strengths: 'Ventes complexes et techniques, argumentation chiffrée, appels d’offres, grands comptes',
    watchouts: 'Peut sur-préparer et tarder à relancer ; moins à l’aise dans l’improvisation',
    environment: 'Process clairs, informations précises, temps de préparation',
    roles: 'Ingénieur d’affaires, avant-vente, Key Account Manager',
  },
};

// [question, Rouge, Jaune, Vert, Bleu]
const RAW_QUESTIONS = [
  ['Face à un nouveau prospect, tu…', 'vas droit au but et proposes un rendez-vous', 'crées vite une complicité', 'prends le temps d’écouter ses besoins', 'as préparé ton appel avec des infos précises sur son entreprise'],
  ['Ce qui te motive le plus :', 'battre ton objectif', 'être reconnu(e) par ton équipe et tes clients', 'une équipe soudée et une ambiance sereine', 'un travail bien fait, sans erreur'],
  ['En réunion, tu es plutôt celui ou celle qui…', 'tranche et prend la décision', 'anime et met de l’énergie', 'écoute et met tout le monde d’accord', 'pose les questions de détail'],
  ['Un client te dit « c’est trop cher » :', 'tu reviens au résultat qu’il va obtenir', 'tu racontes l’histoire d’un client satisfait', 'tu cherches à comprendre ce qui le freine vraiment', 'tu détailles le calcul du retour sur investissement'],
  ['Ta façon de t’organiser :', 'tu priorises ce qui rapporte le plus, tout de suite', 'tu improvises selon les opportunités', 'tu suis une routine qui marche', 'tu planifies tout dans ton CRM'],
  ['Tes collègues disent de toi que tu es…', 'déterminé(e)', 'enthousiaste', 'fiable', 'rigoureux(se)'],
  ['Sous pression, tu as tendance à…', 'devenir impatient(e)', 'parler beaucoup', 'tout encaisser sans rien dire', 'te réfugier dans les détails'],
  ['Pour closer une vente, tu comptes surtout sur…', 'ton aplomb', 'ton charisme', 'la confiance que tu as construite', 'une proposition irréprochable'],
  ['Ce que tu supportes le moins :', 'perdre du temps', 'la routine', 'les conflits', 'l’approximation'],
  ['Un nouvel outil arrive dans l’équipe :', 'tu l’adoptes s’il te fait gagner du temps, sinon tu passes', 'tu es le premier ou la première à le tester et à en parler', 'tu attends que les autres l’aient adopté', 'tu lis la documentation avant de t’en servir'],
  ['Pendant un rendez-vous, tu parles plutôt…', 'résultats et délais', 'vision et enthousiasme', 'relation et accompagnement', 'chiffres et preuves'],
  ['Ton type de prospect préféré :', 'le décideur pressé qui tranche vite', 'celui qui aime discuter', 'le client fidèle que tu suis depuis longtemps', 'l’acheteur exigeant qui compare tout'],
  ['Quand tu rates un objectif :', 'tu repars à l’attaque dès le lendemain', 'tu restes positif(ve) et tu passes à autre chose', 'tu en parles avec ton manager pour comprendre', 'tu analyses tes chiffres pour trouver la cause'],
  ['Ton rythme de travail :', 'rapide et intense', 'variable, selon ton énergie', 'régulier et constant', 'méthodique, étape par étape'],
  ['Dans une équipe commerciale, tu es plutôt…', 'le leader', 'celui ou celle qui met l’ambiance', 'le pilier sur qui on compte', 'l’expert(e) qu’on vient consulter'],
  ['Tu préfères recevoir…', 'des objectifs ambitieux et de l’autonomie', 'de la reconnaissance et de la visibilité', 'de la stabilité et du soutien', 'des process clairs et des informations précises'],
  ['Un collègue n’est pas d’accord avec toi :', 'tu défends ta position', 'tu essaies de le convaincre avec humour', 'tu cherches un compromis', 'tu apportes des faits pour trancher'],
  ['Les mots qui te décrivent le mieux :', 'audacieux(se), compétitif(ve)', 'sociable, optimiste', 'patient(e), loyal(e)', 'précis(e), prudent(e)'],
  ['Quand tu dois prendre une décision :', 'tu décides vite, à l’instinct', 'tu décides au feeling, selon les personnes', 'tu consultes les autres avant', 'tu vérifies tout avant'],
  ['Pour relancer un prospect qui ne répond plus :', 'tu l’appelles directement', 'tu lui envoies un message original', 'tu prends de ses nouvelles sans parler de vente', 'tu lui envoies une information utile et chiffrée'],
  ['Ta plus grande force en vente :', 'le closing', 'la prospection et le réseau', 'la fidélisation', 'la préparation et l’analyse'],
  ['En fin de journée, tu es satisfait(e) si…', 'tu as signé', 'tu as rencontré du monde', 'tes clients sont contents', 'tout est à jour et bien fait'],
  ['Ton défaut, selon tes proches :', 'trop direct(e)', 'trop bavard(e)', 'trop gentil(le)', 'trop perfectionniste'],
  ['Ton manager idéal :', 'te laisse foncer', 'te motive et te met en avant', 'est disponible et bienveillant', 'est clair et structuré'],
];

const QUESTIONS = RAW_QUESTIONS.map(([text, ...options], index) => {
  const id = `Q${index + 1}`;
  return {
    id,
    text,
    options: COLOR_ORDER.map((color, i) => ({ id: `${id}${OPTION_LETTERS[color]}`, text: options[i], color })),
  };
});

const OPTION_COLOR = new Map(QUESTIONS.flatMap((q) => q.options.map((o) => [o.id, { color: o.color, questionId: q.id }])));

function shuffle(list, random = Math.random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Questionnaire envoyé au navigateur : propositions mélangées, sans couleur.
function publicQuestionnaire(random = Math.random) {
  return {
    version: DISC_VERSION,
    questions: QUESTIONS.map((q) => ({
      id: q.id,
      text: q.text,
      options: shuffle(q.options, random).map(({ id, text }) => ({ id, text })),
    })),
  };
}

function discError(code, message) {
  const error = new Error(message);
  error.code = code;
  error.status = 400;
  return error;
}

// Vérifie les 24 réponses et renvoie la liste normalisée, dans l'ordre des questions.
function validateAnswers(answers) {
  if (!Array.isArray(answers)) throw discError('DISC_INVALID', 'Réponses manquantes.');
  const byQuestion = new Map();
  for (const answer of answers) {
    const questionId = String(answer?.question_id || '');
    const plus = String(answer?.plus_option_id || '');
    const moins = String(answer?.moins_option_id || '');
    if (!QUESTIONS.some((q) => q.id === questionId)) throw discError('DISC_UNKNOWN_QUESTION', 'Question inconnue.');
    if (byQuestion.has(questionId)) throw discError('DISC_DUPLICATE_ANSWER', 'Une question a reçu deux réponses.');
    if (!plus || !moins) throw discError('DISC_INCOMPLETE', 'Choisis une proposition PLUS et une proposition MOINS à chaque question.');
    if (plus === moins) throw discError('DISC_SAME_OPTION', 'Choisis deux propositions différentes.');
    for (const optionId of [plus, moins]) {
      if (OPTION_COLOR.get(optionId)?.questionId !== questionId) throw discError('DISC_UNKNOWN_OPTION', 'Proposition inconnue.');
    }
    byQuestion.set(questionId, { question_id: questionId, plus_option_id: plus, moins_option_id: moins });
  }
  if (byQuestion.size !== QUESTIONS.length) {
    throw discError('DISC_INCOMPLETE', 'Réponds aux 24 questions pour obtenir ton résultat.');
  }
  return QUESTIONS.map((q) => byQuestion.get(q.id));
}

// Pourcentages entiers dont la somme fait 100 (méthode du plus grand reste).
function largestRemainder(values) {
  const total = values.reduce((sum, v) => sum + v, 0);
  if (!total) return values.map((_, i) => (i === 0 ? 100 : 0));
  const exact = values.map((v) => (v / total) * 100);
  const floors = exact.map(Math.floor);
  let missing = 100 - floors.reduce((sum, v) => sum + v, 0);
  const order = exact
    .map((v, i) => ({ i, remainder: v - Math.floor(v) }))
    .sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  for (const { i } of order) {
    if (missing <= 0) break;
    floors[i] += 1;
    missing -= 1;
  }
  return floors;
}

// Calcul à partir des compteurs PLUS / MOINS par couleur (partie 2 de la spécification).
function scoreCounts(plus, moins) {
  const raw = Object.fromEntries(COLOR_ORDER.map((c) => [c, (plus[c] || 0) - (moins[c] || 0)]));
  const adjusted = COLOR_ORDER.map((c) => raw[c] + 24);
  const pctList = largestRemainder(adjusted);
  const pct = Object.fromEntries(COLOR_ORDER.map((c, i) => [c, pctList[i]]));
  const ranked = [...COLOR_ORDER].sort((a, b) => raw[b] - raw[a]
    || (plus[b] || 0) - (plus[a] || 0)
    || COLOR_ORDER.indexOf(a) - COLOR_ORDER.indexOf(b));
  const [first, second] = ranked;
  const tied = raw[first] === raw[second] && (plus[first] || 0) === (plus[second] || 0);
  const dominantCodes = tied ? [first, second] : [first];
  const secondary = ranked.find((c) => !dominantCodes.includes(c)) || null;
  return { raw, pct, dominant: dominantCodes.join('-'), secondary };
}

function scoreAnswers(answers) {
  const normalized = validateAnswers(answers);
  const plus = { R: 0, J: 0, V: 0, B: 0 };
  const moins = { R: 0, J: 0, V: 0, B: 0 };
  for (const answer of normalized) {
    plus[OPTION_COLOR.get(answer.plus_option_id).color] += 1;
    moins[OPTION_COLOR.get(answer.moins_option_id).color] += 1;
  }
  return { answers: normalized, plus, moins, ...scoreCounts(plus, moins) };
}

function colorLabel(codes) {
  return String(codes || '').split('-').filter((c) => COLORS[c]).map((c) => COLORS[c].color).join('-');
}

// Résultat présentable (profil candidat, fiche recruteur, carte de swipe).
function presentResult(row) {
  if (!row) return null;
  const dominantCodes = String(row.dominant || '').split('-').filter((c) => COLORS[c]);
  if (!dominantCodes.length) return null;
  const main = dominantCodes[0];
  const dominantLabel = colorLabel(row.dominant);
  return {
    id: row.id,
    version: row.version,
    created_at: row.created_at,
    dominant: row.dominant,
    secondary: row.secondary || null,
    dominant_label: dominantLabel,
    // « Rouge · Le Chasseur » (ou « Rouge-Jaune · Le Chasseur / Le Connecteur » en cas d'égalité).
    badge: `${dominantLabel} · ${dominantCodes.map((c) => COLORS[c].name).join(' / ')}`,
    profile_label: row.secondary ? `${dominantLabel} / ${COLORS[row.secondary].color}` : dominantLabel,
    main_color: main,
    colors: COLOR_ORDER.map((c) => ({
      ...COLORS[c],
      pct: Number(row[`pct_${c.toLowerCase()}`]) || 0,
      raw: Number(row[`raw_${c.toLowerCase()}`]) || 0,
    })).sort((a, b) => b.pct - a.pct || COLOR_ORDER.indexOf(a.code) - COLOR_ORDER.indexOf(b.code)),
    profiles: dominantCodes.concat(row.secondary ? [row.secondary] : []).map((c) => ({ ...COLORS[c], ...PROFILES[c] })),
  };
}

function resultRow(candidateId, scored) {
  return {
    candidate_id: candidateId,
    version: DISC_VERSION,
    answers: scored.answers,
    raw_r: scored.raw.R, raw_j: scored.raw.J, raw_v: scored.raw.V, raw_b: scored.raw.B,
    pct_r: scored.pct.R, pct_j: scored.pct.J, pct_v: scored.pct.V, pct_b: scored.pct.B,
    dominant: scored.dominant,
    secondary: scored.secondary,
  };
}

// Nouveau passage possible 3 mois (calendaires) après le dernier.
function nextEligibleAt(lastCreatedAt) {
  if (!lastCreatedAt) return null;
  const date = new Date(lastCreatedAt);
  if (Number.isNaN(date.getTime())) return null;
  date.setMonth(date.getMonth() + 3);
  return date;
}

module.exports = {
  DISC_VERSION,
  COLOR_ORDER,
  COLORS,
  PROFILES,
  QUESTIONS,
  publicQuestionnaire,
  validateAnswers,
  largestRemainder,
  scoreCounts,
  scoreAnswers,
  presentResult,
  resultRow,
  nextEligibleAt,
};
