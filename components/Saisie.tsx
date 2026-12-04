'use client';
// « Mon suivi de temps de travail » — vues Liste et Calendrier, sélection
// multiple, copie de semaine, confirmations, soumission du mois, commentaires.
// Utilisé aussi par l'Admin pour relire, corriger et valider le mois d'un
// collaborateur (prop `prenom`).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { AffaireLite, Changement, Creneau, DonneesMois, Jour, Commentaire } from '@/lib/types';
import {
  aujourdhuiParis, moisDecale, frMois, frDateLong, semaineIso, lundiDe, addDays, estOuvre, dow, exerciceDe, MOIS_LONG,
} from '@/lib/dates';
import SelecteurAffaire from './SelecteurAffaire';
import { couleurAffaire, couleursDuMois } from './couleurs';
import MonMois from './MonMois';
import Wrapped, { type Carte } from './Wrapped';
import { lancerConfettis } from './Confettis';

const CRENEAUX: Creneau[] = ['AM', 'PM'];
const LIB: Record<Creneau, string> = { AM: 'Matinée', PM: 'Après-midi' };
const k = (d: string, c: Creneau) => `${d}|${c}`;
const nb = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',');

type Vue = 'liste' | 'calendrier';
interface Confirmation { horsPole: AffaireLite[]; clos: AffaireLite[]; nonOuvres: string[]; absences: string[]; changements: Changement[]; suite?: () => void; depuisPanneau?: boolean }

async function appel<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.erreur || `Erreur ${r.status}`), { data: d, status: r.status });
  return d as T;
}

// Cache local des mois déjà ouverts : affichage immédiat à l'ouverture, puis
// mise à jour dès que le serveur répond. Vidé à la déconnexion.
const CACHE = 'carnet_cache_v1|';
const SEPT_JOURS = 7 * 24 * 3600 * 1000;
function lireCache<T>(cle: string): T | null {
  try { const x = JSON.parse(localStorage.getItem(CACHE + cle) || 'null'); return x && Date.now() - x.t < SEPT_JOURS ? (x.d as T) : null; } catch { return null; }
}
function ecrireCache(cle: string, d: unknown) {
  try { localStorage.setItem(CACHE + cle, JSON.stringify({ t: Date.now(), d })); } catch { /* stockage plein ou indisponible */ }
}

// Applique des changements au mois affiché, sans attendre le serveur (même
// calcul que le serveur pour les créneaux manquants et les conflits).
function appliquerLocal(d: DonneesMois, chs: Changement[], affaires: Map<string, AffaireLite>): DonneesMois {
  const cr = new Map(d.creneaux.map(c => [k(c.date, c.creneau), c]));
  const off = new Set(d.nonTravailles);
  const refs = { ...d.affaires };
  const jours = new Map(d.jours.map(j => [j.date, j]));
  for (const ch of chs) {
    const cle = k(ch.date, ch.creneau);
    if (ch.nonTravaille === true) off.add(cle);
    if (ch.nonTravaille === false || ch.affaireId) off.delete(cle);
    if (ch.affaireId === undefined) continue;
    if (!ch.affaireId) { cr.delete(cle); continue; }
    const a = affaires.get(ch.affaireId);
    if (a) refs[a.id] = a;
    cr.set(cle, {
      date: ch.date, creneau: ch.creneau, affaireId: ch.affaireId,
      confirmClot: !!(a?.clos && ch.confirmClot),
      confirmNonOuvre: !!(!estOuvre(ch.date) && ch.confirmNonOuvre),
      confirmAbsence: !!(jours.get(ch.date)?.absence[ch.creneau] && ch.confirmAbsence),
    });
  }
  const manquants: DonneesMois['completude']['manquants'] = [];
  const conflits: DonneesMois['conflits'] = [];
  let attendus = 0, couverts = 0;
  for (const j of d.jours) {
    for (const c of CRENEAUX) {
      const s = cr.get(k(j.date, c));
      const abs = j.absence[c];
      if (abs && s?.affaireId && !s.confirmAbsence) conflits.push({ date: j.date, creneau: c, affaireId: s.affaireId });
      if (!estOuvre(j.date)) continue;
      if (off.has(k(j.date, c)) && !s?.affaireId) continue;
      attendus++;
      if (abs || s?.affaireId) couverts++; else manquants.push({ date: j.date, creneau: c });
    }
  }
  const repasse = !d.vueAdmin && d.statut === 'En attente de validation';
  return {
    ...d, creneaux: [...cr.values()], affaires: refs, conflits,
    nonTravailles: [...off].filter(x => x.slice(0, 7) === d.ym).sort(),
    completude: { attendus, couverts, manquants },
    statut: repasse ? 'A compléter' : d.statut,
    modifieApresEnvoi: repasse ? !!d.soumisLe : d.modifieApresEnvoi,
  };
}

function lireRecentes(): string[] {
  try { return JSON.parse(localStorage.getItem('tpsw_recentes') || '[]'); } catch { return []; }
}
function noterRecente(id: string) {
  try { localStorage.setItem('tpsw_recentes', JSON.stringify([id, ...lireRecentes().filter(x => x !== id)].slice(0, 6))); } catch { /* stockage indisponible */ }
}

export default function Saisie({ prenom, suivant }: { prenom?: string; suivant?: React.ReactNode }) {
  const router = useRouter();
  const params = useSearchParams();
  const ym = params.get('ym') && /^\d{4}-\d{2}$/.test(params.get('ym')!) ? params.get('ym')! : aujourdhuiParis().slice(0, 7);
  const vue: Vue = params.get('vue') === 'calendrier' ? 'calendrier' : 'liste';

  const [data, setData] = useState<DonneesMois | null>(null);
  const [affaires, setAffaires] = useState<AffaireLite[]>([]);
  const [mesIds, setMesIds] = useState<Set<string>>(new Set());
  const [joursMes, setJoursMes] = useState<Map<string, number>>(new Map());
  const [chargement, setChargement] = useState(true);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [selecteur, setSelecteur] = useState<string[] | null>(null);
  const [selecteurPanneau, setSelecteurPanneau] = useState(false);
  // Brouillon du panneau « Créneaux à compléter » : créneau → affaire, enregistré d'un bloc.
  const [brouillon, setBrouillon] = useState<Map<string, string>>(new Map());
  const [selPanneau, setSelPanneau] = useState<Set<string>>(new Set());
  const ancrePanneau = useRef<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [masquerWeekends, setMasquerWeekends] = useState(false);
  useEffect(() => { try { setMasquerWeekends(localStorage.getItem('tpsw_masquer_weekends') === '1'); } catch { /* stockage indisponible */ } }, []);
  const basculerWeekends = (v: boolean) => {
    setMasquerWeekends(v);
    try { localStorage.setItem('tpsw_masquer_weekends', v ? '1' : '0'); } catch { /* stockage indisponible */ }
  };
  // Glisser-déposer d'un créneau rempli vers des créneaux vides.
  const [glisse, setGlisse] = useState<{ affaireId: string; x: number; y: number; cibles: Set<string>; tactile?: boolean } | null>(null);
  // Demi-journées non travaillées par défaut (férié, week-end, absence) que l'utilisateur vient d'activer.
  const [activees, setActivees] = useState<Set<string>>(new Set());
  const ignorerClicJusqua = useRef(0);
  // Maj + clic : dernier créneau coché, origine de la plage.
  const ancre = useRef<string | null>(null);
  const [panneau, setPanneau] = useState<'commentaires' | 'manquants' | 'refus' | null>(null);
  const [recentes, setRecentes] = useState<string[]>([]);
  const [wrapped, setWrapped] = useState<Carte[] | null>(null);

  const qPrenom = prenom ? `&prenom=${encodeURIComponent(prenom)}` : '';
  const cleCache = `mois|${prenom || ''}|${ym}`;
  // Enregistrements en arrière-plan : file d'envois (dans l'ordre) et nombre en attente.
  const file = useRef<Promise<unknown>>(Promise.resolve());
  const enAttente = useRef(0);
  const [enregistrement, setEnregistrement] = useState(false);
  // Dernier état connu du serveur : on y revient si un envoi échoue.
  const serveur = useRef<DonneesMois | null>(null);
  const ymCourant = useRef(ym);
  ymCourant.current = ym;
  const aller = (o: { ym?: string; vue?: Vue }) => {
    const p = new URLSearchParams(params.toString());
    if (o.ym) p.set('ym', o.ym);
    if (o.vue) p.set('vue', o.vue);
    router.replace(`?${p.toString()}`, { scroll: false });
  };

  const charger = useCallback(async () => {
    setErreur(null); setSelection(new Set()); setActivees(new Set());
    // Affichage immédiat du mois tel qu'il était à la dernière ouverture.
    const cache = lireCache<DonneesMois>(cleCache);
    if (cache) { serveur.current = cache; setData(cache); setChargement(false); } else setChargement(true);
    try {
      const d = await appel<DonneesMois>(`/api/mois?ym=${ym}${qPrenom}`);
      ecrireCache(cleCache, d);
      // Pas d'écrasement si une saisie est en cours d'envoi ou si le mois a changé.
      if (!enAttente.current && ymCourant.current === ym) { serveur.current = d; setData(d); }
      // Mois précédent préparé en arrière-plan (navigation instantanée).
      const prec = moisDecale(ym, -1);
      if (!lireCache(`mois|${prenom || ''}|${prec}`)) appel<DonneesMois>(`/api/mois?ym=${prec}${qPrenom}`).then(x => ecrireCache(`mois|${prenom || ''}|${prec}`, x)).catch(() => undefined);
    }
    catch (e) { if (!cache) { setErreur((e as Error).message); setData(null); } }
    finally { setChargement(false); }
  }, [ym, qPrenom, cleCache, prenom]);

  useEffect(() => { charger(); }, [charger]);
  useEffect(() => { if (params.get('commentaires') === '1') setPanneau('commentaires'); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Nombre de commentaires du mois (cloche) : rechargé au changement de mois
  // et à la fermeture du panneau des commentaires.
  const [nbComm, setNbComm] = useState(0);
  useEffect(() => {
    if (panneau === 'commentaires') return;
    let vivant = true;
    appel<Commentaire[]>(`/api/commentaires?ym=${ym}${prenom ? `&prenom=${encodeURIComponent(prenom)}` : ''}`)
      .then(l => { if (vivant) setNbComm(l.length); }).catch(() => {});
    return () => { vivant = false; };
  }, [ym, prenom, panneau]);
  useEffect(() => {
    setRecentes(lireRecentes());
    type ReponseAffaires = { affaires: AffaireLite[]; mes: (AffaireLite & { joursExercice: number })[] };
    const cleAff = `affaires|${prenom || ''}`;
    const enCache = lireCache<ReponseAffaires>(cleAff);
    if (enCache) { setAffaires(enCache.affaires); setMesIds(new Set(enCache.mes.map(a => a.id))); setJoursMes(new Map(enCache.mes.map(a => [a.id, a.joursExercice]))); }
    appel<ReponseAffaires>(`/api/affaires?mes=1${qPrenom}`)
      .then(d => { ecrireCache(cleAff, d); setAffaires(d.affaires); setMesIds(new Set(d.mes.map(a => a.id))); setJoursMes(new Map(d.mes.map(a => [a.id, a.joursExercice]))); })
      .catch(() => appel<{ affaires: AffaireLite[] }>('/api/affaires').then(d => setAffaires(d.affaires)).catch(() => undefined));
  }, [qPrenom]);

  const affParId = useMemo(() => {
    const m = new Map<string, AffaireLite>(affaires.map(a => [a.id, a]));
    if (data) for (const a of Object.values(data.affaires)) if (!m.has(a.id)) m.set(a.id, a);
    return m;
  }, [affaires, data]);

  // Une couleur distincte par affaire du mois, partagée par la liste, le calendrier et « Mon mois ».
  const couleursMois = useMemo(() => {
    const jours = new Map<string, number>();
    for (const c of data?.creneaux || []) if (c.affaireId) jours.set(c.affaireId, (jours.get(c.affaireId) || 0) + 0.5);
    return couleursDuMois(jours, affParId);
  }, [data, affParId]);
  const couleur = (a: AffaireLite) => couleursMois.get(a.id) ?? couleurAffaire(a);

  const creneaux = useMemo(() => new Map((data?.creneaux || []).map(c => [k(c.date, c.creneau), c])), [data]);
  const jourParDate = useMemo(() => new Map((data?.jours || []).map(j => [j.date, j])), [data]);
  const conflits = useMemo(() => new Set((data?.conflits || []).map(c => k(c.date, c.creneau))), [data]);
  const manquants = useMemo(() => new Set((data?.completude.manquants || []).map(m => k(m.date, m.creneau))), [data]);

  const absCle = (cle: string) => { const [d, c] = cle.split('|') as [string, Creneau]; return !!jourParDate.get(d)?.absence[c]; };
  // Demi-journée travaillée ? Oui si du temps y est saisi ; sinon selon le choix
  // enregistré (désactivée) ou fait à l'instant (activée), et par défaut :
  // jour ouvré sans absence Payfit.
  const offServeur = useMemo(() => new Set(data?.nonTravailles || []), [data]);
  const estActif = (d: string, c: Creneau) => {
    const cle = k(d, c);
    if (creneaux.get(cle)?.affaireId) return true;
    if (offServeur.has(cle)) return false;
    if (activees.has(cle)) return true;
    return estOuvre(d) && !jourParDate.get(d)?.absence[c];
  };
  const motifInactif = (j: Jour, c: Creneau) =>
    j.absence[c] ? 'Absence (Payfit)' : j.ferie ? `Férié — ${j.ferie}` : j.weekend ? 'Week-end' : 'Non travaillé';
  async function basculerActif(j: Jour, c: Creneau) {
    const cle = k(j.date, c);
    const s = creneaux.get(cle);
    const parDefaut = estOuvre(j.date) && !j.absence[c];
    if (estActif(j.date, c)) {
      if (s?.affaireId) {
        const a = affParId.get(s.affaireId);
        if (!confirm(`Retirer le temps saisi sur ce créneau (${a?.code || 'affaire'}) ?`)) return;
        await envoyer([{ date: j.date, creneau: c, affaireId: null, ...(parDefaut ? { nonTravaille: true } : {}) }]);
      } else if (parDefaut) {
        await envoyer([{ date: j.date, creneau: c, nonTravaille: true }]);
      }
      setActivees(x => { const n = new Set(x); n.delete(cle); return n; });
    } else if (offServeur.has(cle)) {
      await envoyer([{ date: j.date, creneau: c, nonTravaille: false }]);
    } else {
      setActivees(x => new Set(x).add(cle));
    }
  }
  const verrouille = (d: string, c: Creneau) => {
    if (!data?.editable) return true;
    void d; void c;
    return false;
  };

  // ── Enregistrement avec confirmations ──────────────────────────────────
  // Enregistrement « optimiste » : l'écran est mis à jour tout de suite, l'envoi
  // part en arrière-plan (les envois se suivent dans l'ordre). La réponse du
  // serveur fait foi une fois tous les envois terminés ; en cas d'erreur, le
  // mois est rechargé depuis le serveur et l'erreur affichée.
  function envoyer(changements: Changement[]): Promise<boolean> {
    if (!changements.length) return Promise.resolve(false);
    setErreur(null);
    setData(d => (d ? appliquerLocal(d, changements, affParId) : d));
    setSelection(new Set());
    const moisEnvoi = ym;
    enAttente.current++; setEnregistrement(true);
    const p = file.current.then(async () => {
      try {
        const d = await appel<DonneesMois>('/api/mois', { method: 'PUT', body: JSON.stringify({ ym: moisEnvoi, prenom, changements }) });
        enAttente.current--;
        ecrireCache(`mois|${prenom || ''}|${moisEnvoi}`, d);
        if (!enAttente.current && ymCourant.current === moisEnvoi) { serveur.current = d; setData(d); }
        return true;
      } catch (e) {
        enAttente.current--;
        setErreur(`Non enregistré : ${(e as Error).message}`);
        // L'écran ne doit jamais montrer comme saisi un temps non enregistré :
        // retour immédiat au dernier état connu du serveur, puis relecture.
        if (ymCourant.current === moisEnvoi && serveur.current?.ym === moisEnvoi) setData(serveur.current);
        if (!enAttente.current && ymCourant.current === moisEnvoi) {
          appel<DonneesMois>(`/api/mois?ym=${moisEnvoi}${qPrenom}`).then(d => { ecrireCache(`mois|${prenom || ''}|${moisEnvoi}`, d); serveur.current = d; setData(d); }).catch(() => undefined);
        }
        return false;
      } finally {
        if (!enAttente.current) setEnregistrement(false);
      }
    });
    file.current = p;
    return p;
  }

  // Avant de quitter la page avec des envois en cours : avertissement du navigateur.
  useEffect(() => {
    const avant = (e: BeforeUnloadEvent) => { if (enAttente.current) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', avant);
    return () => window.removeEventListener('beforeunload', avant);
  }, []);

  function preparer(cles: string[], a: AffaireLite | null) {
    const changements: Changement[] = cles.map(x => {
      const [date, c] = x.split('|') as [string, Creneau];
      return { date, creneau: c, affaireId: a?.id ?? null };
    });
    proposer(changements);
  }

  function proposer(changements: Changement[], suite?: () => void, depuisPanneau = false) {
    const clos = new Map<string, AffaireLite>();
    const horsPole = new Map<string, AffaireLite>();
    const monPole = data?.collab.pole || '';
    const nonOuvres = new Set<string>();
    const absences = new Set<string>();
    for (const ch of changements) {
      if (!ch.affaireId) continue;
      const a = affParId.get(ch.affaireId);
      const deja = creneaux.get(k(ch.date, ch.creneau));
      if (a?.clos && !(deja?.affaireId === a.id && deja.confirmClot)) clos.set(a.id, a);
      if (a && ['STR', 'ENV', 'DEV'].includes(monPole) && ['STR', 'ENV', 'DEV'].includes(a.pole) && a.pole !== monPole && deja?.affaireId !== a.id) horsPole.set(a.id, a);
      if (!estOuvre(ch.date) && !(deja?.affaireId && deja.confirmNonOuvre)) nonOuvres.add(ch.date);
      if (jourParDate.get(ch.date)?.absence[ch.creneau] && !(deja?.affaireId && deja.confirmAbsence)) absences.add(k(ch.date, ch.creneau));
    }
    if (horsPole.size || clos.size || nonOuvres.size || absences.size) setConfirmation({ horsPole: [...horsPole.values()], clos: [...clos.values()], nonOuvres: [...nonOuvres].sort(), absences: [...absences].sort(), changements, suite, depuisPanneau });
    else envoyer(changements.map(ch => ({ ...ch, confirmClot: true, confirmNonOuvre: true, confirmAbsence: true, confirmPole: true }))).then(ok => { if (ok) suite?.(); });
  }

  // Panneau des créneaux manquants : enregistre le brouillon, puis soumet le mois si demandé.
  function validerBrouillon(soumettre: boolean) {
    const changements: Changement[] = [...brouillon].map(([cle, affaireId]) => {
      const [date, c] = cle.split('|') as [string, Creneau];
      return { date, creneau: c, affaireId };
    });
    if (!changements.length) { if (soumettre) workflow('soumettre'); return; }
    proposer(changements, () => {
      setBrouillon(new Map());
      if (soumettre) workflow('soumettre');
      else setInfo(`${changements.length} créneau${changements.length > 1 ? 'x' : ''} enregistré${changements.length > 1 ? 's' : ''}.`);
    }, true);
  }

  function choisir(a: AffaireLite | null) {
    const cles = selecteur || [];
    setSelecteur(null);
    if (a) { noterRecente(a.id); setRecentes(lireRecentes()); }
    if (selecteurPanneau) {
      setSelecteurPanneau(false);
      setBrouillon(b => { const n = new Map(b); cles.forEach(c => { if (a) n.set(c, a.id); else n.delete(c); }); return n; });
      setSelPanneau(new Set());
      return;
    }
    preparer(cles, a);
  }
  const ouvrirSelecteurPanneau = (cles: string[]) => { setSelecteurPanneau(true); setSelecteur(cles); };
  function cocherPanneau(cle: string, plage: boolean) {
    const ordre = (data?.completude.manquants || []).map(m => k(m.date, m.creneau));
    const depuis = ancrePanneau.current;
    if (plage && depuis && depuis !== cle) {
      const a = ordre.indexOf(depuis), b = ordre.indexOf(cle);
      if (a >= 0 && b >= 0) {
        const morceau = ordre.slice(Math.min(a, b), Math.max(a, b) + 1);
        setSelPanneau(s => { const n = new Set(s); morceau.forEach(x => n.add(x)); return n; });
        ancrePanneau.current = cle;
        return;
      }
    }
    setSelPanneau(s => { const n = new Set(s); if (n.has(cle)) n.delete(cle); else n.add(cle); return n; });
    ancrePanneau.current = cle;
  }

  // Copie de la semaine précédente (jours ouvrés, sans toucher aux créneaux verrouillés).
  async function copierSemainePrecedente(lundi: string) {
    if (!data) return;
    const precedent = addDays(lundi, -7);
    let source = creneaux;
    if (precedent.slice(0, 7) !== ym || addDays(precedent, 4).slice(0, 7) !== ym) {
      try {
        const autre = await appel<DonneesMois>(`/api/mois?ym=${precedent.slice(0, 7)}${qPrenom}`);
        source = new Map([...creneaux, ...autre.creneaux.map(c => [k(c.date, c.creneau), c] as const)]);
      } catch (e) { setErreur((e as Error).message); return; }
    }
    const changements: Changement[] = [];
    for (let i = 0; i < 5; i++) {
      const d = addDays(lundi, i);
      if (d.slice(0, 7) !== ym || !estOuvre(d)) continue;
      for (const c of CRENEAUX) {
        if (verrouille(d, c) || !estActif(d, c)) continue;
        const src = source.get(k(addDays(precedent, i), c));
        if (!src?.affaireId) continue;
        if (creneaux.get(k(d, c))?.affaireId === src.affaireId) continue;
        changements.push({ date: d, creneau: c, affaireId: src.affaireId });
      }
    }
    if (!changements.length) { setInfo('Rien à copier : la semaine précédente est vide ou identique.'); return; }
    proposer(changements);
  }

  function remplirSemaine(lundi: string) {
    const cles: string[] = [];
    for (let i = 0; i < 5; i++) {
      const d = addDays(lundi, i);
      if (d.slice(0, 7) !== ym || !estOuvre(d)) continue;
      for (const c of CRENEAUX) if (!verrouille(d, c) && estActif(d, c) && !creneaux.get(k(d, c))?.affaireId) cles.push(k(d, c));
    }
    if (!cles.length) { setInfo('Tous les créneaux ouvrés de cette semaine sont déjà remplis.'); return; }
    setSelecteur(cles);
  }

  function basculer(cle: string) {
    setSelection(s => { const n = new Set(s); if (n.has(cle)) n.delete(cle); else n.add(cle); return n; });
  }

  // Créneaux sélectionnables, dans l'ordre d'affichage (jour, matin puis après-midi).
  function ordreSelectionnable(): string[] {
    const out: string[] = [];
    for (const j of data?.jours || []) {
      const rempli = CRENEAUX.some(c => creneaux.get(k(j.date, c))?.affaireId);
      if (vue === 'liste' && masquerWeekends && j.weekend && !rempli) continue;
      for (const c of CRENEAUX) {
        if (verrouille(j.date, c) || (j.absence[c] && !creneaux.get(k(j.date, c))?.affaireId)) continue;
        out.push(k(j.date, c));
      }
    }
    return out;
  }

  // Clic sur une case : bascule ; avec Maj, sélectionne toute la plage depuis le dernier créneau coché.
  function cocher(cle: string, plage: boolean) {
    const depuis = ancre.current;
    if (plage && depuis && depuis !== cle) {
      const ordre = ordreSelectionnable();
      const a = ordre.indexOf(depuis), b = ordre.indexOf(cle);
      if (a >= 0 && b >= 0) {
        const morceau = ordre.slice(Math.min(a, b), Math.max(a, b) + 1);
        setSelection(s => { const n = new Set(s); morceau.forEach(x => n.add(x)); return n; });
        ancre.current = cle;
        return;
      }
    }
    basculer(cle);
    ancre.current = cle;
  }

  // Glisser un créneau rempli : chaque créneau vide survolé est retenu, et
  // l'affaire y est appliquée au relâchement (avec les confirmations
  // habituelles). Souris : sous 6 px de déplacement, c'est un simple clic.
  // Téléphone : appui long (0,4 s) sur le créneau, puis glisser le doigt ;
  // un glissement avant la fin de l'appui fait défiler la page normalement.
  function debutGlisse(e: React.PointerEvent, source: string, affaireId: string, vers: 'saisie' | 'brouillon' = 'saisie') {
    const tactile = e.pointerType === 'touch' || e.pointerType === 'pen';
    if ((!tactile && e.button !== 0) || !data?.editable || enCours) return;
    const x0 = e.clientX, y0 = e.clientY;
    let actif = false;
    const cibles = new Set<string>();
    const activer = (x: number, y: number) => {
      actif = true;
      document.body.classList.add('glisse-en-cours');
      if (tactile) navigator.vibrate?.(15);
      setGlisse({ affaireId, x, y, cibles: new Set(cibles), tactile });
    };
    const attente = tactile ? window.setTimeout(() => activer(x0, y0), 400) : undefined;
    // Une fois l'appui long reconnu, le doigt ne fait plus défiler la page.
    const bloquerDefilement = (ev: TouchEvent) => { if (actif) ev.preventDefault(); };
    const bloquerMenu = (ev: Event) => { if (tactile) ev.preventDefault(); };
    const nettoyer = () => {
      window.clearTimeout(attente);
      window.removeEventListener('pointermove', bouge);
      window.removeEventListener('pointerup', fin);
      window.removeEventListener('pointercancel', fin);
      window.removeEventListener('touchmove', bloquerDefilement);
      window.removeEventListener('contextmenu', bloquerMenu);
      document.body.classList.remove('glisse-en-cours');
    };
    const bouge = (ev: PointerEvent) => {
      if (!actif) {
        const d = Math.hypot(ev.clientX - x0, ev.clientY - y0);
        if (tactile) { if (d > 10) nettoyer(); return; } // défilement : on laisse faire
        if (d < 6) return;
        activer(ev.clientX, ev.clientY);
      }
      ev.preventDefault();
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(vers === 'brouillon' ? '[data-cle-brouillon]' : '[data-cle]') as HTMLElement | null;
      const c = vers === 'brouillon' ? el?.dataset.cleBrouillon : el?.dataset.cle;
      const vide = vers === 'brouillon' ? !brouillon.has(c || '') : !creneaux.get(c || '')?.affaireId;
      if (c && c !== source && vide) cibles.add(c);
      setGlisse({ affaireId, x: ev.clientX, y: ev.clientY, cibles: new Set(cibles), tactile });
    };
    const fin = () => {
      nettoyer();
      if (!actif) return;
      ignorerClicJusqua.current = Date.now() + 400;
      setGlisse(null);
      const a = affParId.get(affaireId);
      if (!a || !cibles.size) return;
      if (vers === 'brouillon') setBrouillon(b => { const n = new Map(b); cibles.forEach(c => n.set(c, a.id)); return n; });
      else preparer([...cibles], a);
    };
    window.addEventListener('pointermove', bouge);
    window.addEventListener('pointerup', fin);
    window.addEventListener('pointercancel', fin);
    window.addEventListener('touchmove', bloquerDefilement, { passive: false });
    window.addEventListener('contextmenu', bloquerMenu);
  }
  const clicIgnore = () => Date.now() < ignorerClicJusqua.current;

  async function workflow(action: 'soumettre' | 'valider' | 'refuser' | 'rouvrir', motif?: string) {
    setEnCours(true); setErreur(null);
    try {
      await file.current; // les saisies en cours d'envoi partent d'abord
      const d = await appel<DonneesMois>('/api/mois', { method: 'POST', body: JSON.stringify({ ym, prenom, action, motif }) });
      serveur.current = d; setData(d); ecrireCache(cleCache, d); setPanneau(null);
      if (action === 'soumettre') lancerConfettis();
      setInfo(action === 'soumettre' ? `${frMois(ym).replace(/^./, x => x.toUpperCase())} bouclé le ${new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} 🎉 Merci${d.collab.prenom ? ' ' + d.collab.prenom : ''}, ton mois est parti en validation.` : action === 'valider' ? 'Mois validé.' : action === 'refuser' ? 'Mois refusé : le collaborateur peut corriger et soumettre de nouveau.' : 'Mois rouvert.');
    } catch (e) {
      const err = e as Error & { data?: { manquants?: unknown[]; conflits?: { date: string; creneau: Creneau; affaireId: string }[] } };
      if (err.data?.manquants) setPanneau('manquants');
      if (action === 'soumettre' && err.data?.conflits?.length) {
        const cs = err.data.conflits;
        setConfirmation({ horsPole: [], clos: [], nonOuvres: [], absences: cs.map(c => k(c.date, c.creneau)), changements: cs.map(c => ({ date: c.date, creneau: c.creneau, affaireId: c.affaireId })), suite: () => workflow('soumettre') });
        return;
      }
      setErreur(err.message);
    } finally { setEnCours(false); }
  }

  // Raccourcis clavier : ←/→ change de mois (hors champ de saisie et hors fenêtre).
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (selecteur || confirmation || panneau || wrapped) return;
      const t = e.target as HTMLElement;
      if (t && ['INPUT', 'TEXTAREA'].includes(t.tagName)) return;
      if (e.key === 'ArrowLeft') aller({ ym: moisDecale(ym, -1) });
      if (e.key === 'ArrowRight') aller({ ym: moisDecale(ym, 1) });
      if (e.key === 'Enter' && selection.size) setSelecteur([...selection]);
      if (e.key === 'Escape') setSelection(new Set());
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  });

  // ── Rendu ──────────────────────────────────────────────────────────────
  const total = data ? data.creneaux.filter(c => c.affaireId).length / 2 : 0;
  const semaines = useMemo(() => {
    if (!data) return [] as { lundi: string; jours: Jour[] }[];
    const m = new Map<string, Jour[]>();
    for (const j of data.jours) { const l = lundiDe(j.date); m.set(l, [...(m.get(l) || []), j]); }
    return [...m.entries()].map(([lundi, jours]) => ({ lundi, jours }));
  }, [data]);

  const pilule = (id: string | null, cle: string) => {
    const a = id ? affParId.get(id) : null;
    return a
      ? <span className="pilule" title={`${a.code} — ${a.nom}`}><span className="pastille" style={{ background: couleur(a) }} />{a.code} <span className="pilule-nom">({a.nom})</span></span>
      : <span className={`pilule vide ${absCle(cle) ? 'pilule-absence' : ''}`}>{absCle(cle) ? 'Absence (Payfit)' : manquants.has(cle) ? 'À compléter' : 'Projet'}</span>;
  };

  const mentions = (d: string, c: Creneau) => {
    const s = creneaux.get(k(d, c));
    const a = s?.affaireId ? affParId.get(s.affaireId) : null;
    const out: React.ReactNode[] = [];
    if (conflits.has(k(d, c))) out.push(<div key="abs" className="mention err">Temps saisi pendant une absence Payfit — à corriger</div>);
    if (a?.clos) out.push(<div key="clos" className="mention warn">{s?.confirmClot ? 'Affaire clôturée mais saisie maintenue par le collaborateur' : `Affaire clôturée (${a.etat})`}</div>);
    if (s?.affaireId && s.confirmAbsence && jourParDate.get(d)?.absence[c]) out.push(<div key="abs-ok" className="mention info">Saisie sur une absence Payfit, confirmée par le collaborateur</div>);
    if (s?.affaireId && s.confirmNonOuvre && !estOuvre(d)) out.push(<div key="no" className="mention info">Saisie un jour non ouvré, confirmée par le collaborateur</div>);
    return out;
  };

  const creneauListe = (j: Jour, c: Creneau) => {
    const cle = k(j.date, c);
    const s = creneaux.get(cle);
    const abs = j.absence[c];
    const lock = verrouille(j.date, c);
    const actif = estActif(j.date, c);
    void abs;
    return (
      <div className={`creneau ${actif ? '' : 'inactif'} ${manquants.has(cle) ? 'manquant' : ''} ${glisse?.cibles.has(cle) ? 'cible-drop' : ''}`} key={c} id={`c-${j.date}-${c}`} data-cle={lock || !actif ? undefined : cle}>
        <button type="button" role="switch" aria-checked={actif} className={`interrupteur-dj ${actif ? 'on' : ''}`} disabled={lock || enCours}
          aria-label={`${LIB[c]} du ${frDateLong(j.date)} : ${actif ? 'travaillée' : 'non travaillée'}`}
          title={actif ? 'Demi-journée travaillée — cliquer pour la désactiver' : 'Demi-journée non travaillée — cliquer pour l’activer'}
          onClick={() => basculerActif(j, c)}><span /></button>
        <span className="lib">{LIB[c]}</span>
        {!actif ? <span className="motif-inactif">{motifInactif(j, c)}</span> : <button className={`choix ${s?.affaireId ? 'rempli' : ''} ${s?.affaireId && !lock ? 'glissable' : ''}`} disabled={lock || enCours}
          title={s?.affaireId && !lock ? 'Cliquer pour changer · glisser vers des créneaux vides pour recopier (téléphone : appui long puis glisser)' : undefined}
          onPointerDown={s?.affaireId && !lock ? e => debutGlisse(e, cle, s.affaireId!) : undefined}
          onClick={() => { if (!clicIgnore()) setSelecteur(selection.has(cle) && selection.size > 1 ? [...selection] : [cle]); }}>
          {pilule(s?.affaireId || null, cle)}<span className="chevron">▾</span>
        </button>}
        {!lock && actif && s?.affaireId && <button className="vider" title="Vider le créneau" disabled={enCours} onClick={() => preparer([cle], null)}>×</button>}
        <div className="mentions">{mentions(j.date, c)}</div>
      </div>
    );
  };

  const vueListe = () => semaines.map(({ lundi, jours }) => {
    const totalSem = jours.reduce((t, j) => t + CRENEAUX.filter(c => { const s = creneaux.get(k(j.date, c)); return !!s?.affaireId; }).length * 0.5, 0);
    return (
      <section className="semaine" key={lundi}>
        <div className="semaine-tete">
          <span className="sem">S{semaineIso(lundi)}</span><span className="sem-total">{nb(totalSem)} j</span>
          <span className="espace" />
          {data?.editable && <>
            <button className="lien" onClick={() => copierSemainePrecedente(lundi)} disabled={enCours}>Copier la semaine précédente</button>
            <button className="lien" onClick={() => remplirSemaine(lundi)} disabled={enCours}>Remplir les créneaux vides…</button>
          </>}
        </div>
        {jours.map(j => {
          const nonOuvre = !estOuvre(j.date);
          const aDesSaisies = CRENEAUX.some(c => creneaux.get(k(j.date, c))?.affaireId);
          if (j.weekend && masquerWeekends && !aDesSaisies) return null;
          const totalJ = CRENEAUX.filter(c => { const s = creneaux.get(k(j.date, c)); return !!s?.affaireId; }).length * 0.5;
          return (
            <div className={`jour ${nonOuvre ? 'non-ouvre' : ''} ${j.date === aujourdhuiParis() ? 'auj' : ''}`} key={j.date} id={`j-${j.date}`}>
              <div className="jour-date">
                <span className="jour-nom">{frDateLong(j.date).split(' ')[0]}</span>
                <span className="jour-num">{frDateLong(j.date).split(' ').slice(1, 3).join(' ')}</span>
                {j.ferie && <span className="tag ferie">{j.ferie}</span>}
              </div>
              <div className="jour-creneaux">{CRENEAUX.map(c => creneauListe(j, c))}</div>
              <div className="jour-total"><small>Total</small>{nb(totalJ)} j</div>
            </div>
          );
        })}
      </section>
    );
  });

  const vueCalendrier = () => {
    if (!data) return null;
    const premier = data.jours[0].date;
    const vides = (dow(premier) + 6) % 7;
    return (
      <div className="calendrier">
        {['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map(x => <div key={x} className="cal-entete">{x}</div>)}
        {Array.from({ length: vides }, (_, i) => <div key={`v${i}`} className="cal-case vide" />)}
        {data.jours.map(j => (
          <div key={j.date} className={`cal-case ${!estOuvre(j.date) ? 'non-ouvre' : ''} ${j.date === aujourdhuiParis() ? 'auj' : ''}`}>
            <div className="cal-num">{Number(j.date.slice(8))}{j.ferie && <span className="tag ferie" title={j.ferie}>Férié</span>}</div>
            {CRENEAUX.map(c => {
              const cle = k(j.date, c);
              const s = creneaux.get(cle);
              const a = s?.affaireId ? affParId.get(s.affaireId) : null;
              const abs = j.absence[c] && !s?.affaireId;
              const lock = verrouille(j.date, c);
              return (
                <button key={c} disabled={lock || enCours} data-cle={lock ? undefined : cle}
                  onPointerDown={a && !lock ? e => debutGlisse(e, cle, a.id) : undefined}
                  className={`cal-demi ${abs ? 'absence' : ''} ${selection.has(cle) ? 'sel' : ''} ${manquants.has(cle) ? 'manquant' : ''} ${conflits.has(cle) ? 'conflit' : ''} ${glisse?.cibles.has(cle) ? 'cible-drop' : ''} ${a && !lock ? 'glissable' : ''}`}
                  style={a && !abs ? { background: couleur(a), color: '#fff' } : undefined}
                  title={`${LIB[c]} — ${abs ? 'Absence (Payfit)' : a ? `${a.code} ${a.nom}` : 'vide'}${s?.confirmClot ? ' — affaire clôturée, saisie maintenue' : ''}`}
                  onClick={e => {
                    if (clicIgnore()) return;
                    if (e.shiftKey) cocher(cle, true);
                    else if (e.ctrlKey || e.metaKey || selection.size) cocher(cle, false);
                    else setSelecteur([cle]);
                  }}>
                  {abs ? 'Absence' : a ? a.code : c === 'AM' ? 'matin' : 'après-midi'}{s?.confirmClot && ' ⚠'}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    );
  };

  // ── Récaps façon « Wrapped » ──
  const FONDS = [
    'linear-gradient(150deg, #4F46E5, #7C3AED)', 'linear-gradient(150deg, #0D9488, #065F46)',
    'linear-gradient(150deg, #DB2777, #7E22CE)', 'linear-gradient(150deg, #D97706, #B91C1C)',
    'linear-gradient(150deg, #0284C7, #1E3A8A)', 'linear-gradient(150deg, #1F2430, #4F46E5)',
  ];
  const jr = (v: number) => `${nb(v)} jour${v > 1 ? 's' : ''}`;
  const pc = (v: number, t: number) => `${t ? Math.round((100 * v) / t) : 0} %`;
  const qui = data?.collab.prenom || '';

  function cartesMois(): Carte[] {
    if (!data) return [];
    const nomMois = frMois(ym).split(' ')[0];
    const par = new Map<string, number>();
    for (const c of data.creneaux) if (c.affaireId) par.set(c.affaireId, (par.get(c.affaireId) || 0) + 0.5);
    const total = [...par.values()].reduce((s, v) => s + v, 0);
    const hors = [...par].filter(([id]) => affParId.get(id)?.horsAffaire).reduce((s, [, v]) => s + v, 0);
    const affs = [...par].filter(([id]) => !affParId.get(id)?.horsAffaire).sort((a, b) => b[1] - a[1]);
    const absences = data.jours.filter(j => estOuvre(j.date)).reduce((s, j) => s + (j.absence.AM ? 0.5 : 0) + (j.absence.PM ? 0.5 : 0), 0);
    const cartes: Carte[] = [{ fond: FONDS[0], sur: `${qui ? qui + ', voici ton' : 'Ton'} mois de ${nomMois}`, grand: jr(total), texte: total ? 'de travail saisis dans Carnet.' : 'Rien de saisi pour l’instant… le mois commence à peine ?' }];
    if (affs.length) {
      const [id, j] = affs[0];
      const a = affParId.get(id);
      cartes.push({ fond: FONDS[1], sur: 'Ton affaire du mois', grand: a?.code || '?', texte: `${a?.nom || ''} · ${jr(j)}, soit ${pc(j, total)} de ton temps.` });
    }
    if (affs.length > 1) cartes.push({ fond: FONDS[2], sur: `Tu as jonglé entre ${affs.length} affaires`, grand: `${affs.length} affaires`, liste: affs.slice(0, 5).map(([id, j]) => ({ libelle: affParId.get(id)?.code || '?', valeur: jr(j), part: j / affs[0][1] })) });
    cartes.push({ fond: FONDS[3], sur: 'Hors affaire (gestion, formation, prospection…)', grand: pc(hors, total), texte: hors ? `${jr(hors)} pour faire tourner la maison.` : '100 % de ton temps sur les affaires !' });
    if (absences) cartes.push({ fond: FONDS[4], sur: 'Et pour souffler', grand: jr(absences), texte: 'd’absence ce mois-ci. Bien mérité 🌴' });
    const boucle = data.statut === 'En attente de validation' || data.statut === 'Validée';
    cartes.push({ fond: FONDS[5], sur: boucle ? 'Mois bouclé ✅' : 'Presque fini…', grand: boucle ? 'Merci !' : `${data.completude.manquants.length} créneau${data.completude.manquants.length > 1 ? 'x' : ''}`, texte: boucle ? `${nomMois[0].toUpperCase() + nomMois.slice(1)} est ${data.statut === 'Validée' ? 'validé' : 'parti en validation'}.` : 'à compléter avant de soumettre ton mois.' });
    return cartes;
  }

  async function ouvrirAnnee() {
    try {
      const b = await appel<{ exercice: string; total: number; horsAffaire: number; nbAffaires: number; nbJours: number; top: { code: string; nom: string; jours: number }[]; parMois: Record<string, number>; parPole: Record<string, number> }>(`/api/bilan${prenom ? `?prenom=${encodeURIComponent(prenom)}` : ''}`);
      const cartes: Carte[] = [{ fond: FONDS[5], sur: `${qui ? qui + ', voici ton' : 'Ton'} année ${b.exercice}`, grand: jr(b.total), texte: `saisis depuis le 1er juillet, sur ${b.nbJours} jours travaillés.` }];
      if (b.top[0]) cartes.push({ fond: FONDS[0], sur: 'Ton affaire de l’année', grand: b.top[0].code, texte: `${b.top[0].nom} · ${jr(b.top[0].jours)}, soit ${pc(b.top[0].jours, b.total)} de ton temps.` });
      if (b.top.length > 1) cartes.push({ fond: FONDS[2], sur: 'Ton top 5', grand: `${b.nbAffaires} affaires`, texte: 'au compteur cette année.', liste: b.top.map(t => ({ libelle: t.code, valeur: jr(t.jours), part: t.jours / b.top[0].jours })) });
      const mois = Object.entries(b.parMois).sort((x, y) => y[1] - x[1])[0];
      if (mois) cartes.push({ fond: FONDS[3], sur: 'Ton mois le plus chargé', grand: MOIS_LONG[Number(mois[0].slice(5, 7)) - 1], texte: `${jr(mois[1])} saisis. Respect 💪` });
      const poles = Object.entries(b.parPole);
      if (poles.length) { const tot = poles.reduce((s, [, v]) => s + v, 0); cartes.push({ fond: FONDS[1], sur: 'Ton pôle de cœur', grand: `${pc(poles[0][1], tot)} ${poles[0][0]}`, liste: poles.slice(0, 4).map(([p, v]) => ({ libelle: p, valeur: pc(v, tot), part: v / poles[0][1] })) }); }
      cartes.push({ fond: FONDS[4], sur: 'Hors affaire', grand: pc(b.horsAffaire, b.total), texte: b.horsAffaire ? `${jr(b.horsAffaire)} de gestion, formation, prospection…` : '100 % sur les affaires !' });
      cartes.push({ fond: FONDS[5], sur: 'Merci pour cette année', grand: '🙌', texte: `Rendez-vous en juillet pour le bilan complet de l’exercice ${b.exercice}.` });
      setWrapped(cartes);
    } catch (e) { setErreur((e as Error).message); }
  }

  // ── Message de fin de semaine (vendredi → dimanche, mois en cours, sa propre saisie) ──
  const finDeSemaine = (() => {
    const auj = aujourdhuiParis();
    if (!data || prenom || data.vueAdmin || auj.slice(0, 7) !== ym || ![5, 6, 0].includes(dow(auj))) return null;
    const lundi = lundiDe(auj);
    let reste = 0;
    for (let n = 0; n < 5; n++) {
      const d = addDays(lundi, n);
      if (d.slice(0, 7) !== ym) continue;
      for (const c of CRENEAUX) if (estActif(d, c) && !creneaux.get(k(d, c))?.affaireId) reste++;
    }
    return { reste };
  })();

  const statutClasse = data ? { 'A compléter': 'brouillon', 'En attente de validation': 'attente', 'Validée': 'valide', 'Refusée': 'refuse' }[data.statut] : '';

  return (
    <div className="saisie">
      <div className="saisie-tete">
        <div>
          <h1>{prenom ? `Temps de travail — ${data ? `${data.collab.prenom} ${data.collab.nom}` : prenom}` : 'Mon temps de travail'}</h1>
          {suivant && <div className="collab-suivant-ligne">{data?.collab.pole && <span className="ma-etiquette">{data.collab.pole}</span>}{suivant}</div>}
        </div>
        <div className="total-mois">
          <small>Total</small>
          <div className="total-ligne">
            <strong>{nb(total)} j</strong>
            <button className={`cloche ${nbComm ? 'active' : ''}`} onClick={() => setPanneau('commentaires')}
              title={nbComm ? `${nbComm} commentaire${nbComm > 1 ? 's' : ''} sur ce mois` : 'Aucun commentaire sur ce mois'}
              aria-label={nbComm ? `${nbComm} commentaire${nbComm > 1 ? 's' : ''} sur ce mois` : 'Commentaires du mois'}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
              {nbComm > 0 && <span className="cloche-nb">{nbComm > 99 ? '99+' : nbComm}</span>}
            </button>
          </div>
          {data && <span className={`statut ${statutClasse} ${data.modifieApresEnvoi ? 'a-resoumettre' : ''}`}>{data.modifieApresEnvoi ? 'À soumettre à nouveau' : data.statut === 'A compléter' ? 'Brouillon' : data.statut}</span>}
        </div>
      </div>

      <div className="onglets">
        <button className={vue === 'liste' ? 'actif' : ''} onClick={() => aller({ vue: 'liste' })}>Liste</button>
        <button className={vue === 'calendrier' ? 'actif' : ''} onClick={() => aller({ vue: 'calendrier' })}>Calendrier</button>
      </div>

      <div className="barre-mois">
        <button className="btn btn-sec btn-sm" onClick={() => aller({ ym: aujourdhuiParis().slice(0, 7) })}>Aujourd&apos;hui</button>
        <button className="fleche" aria-label="Mois précédent" onClick={() => aller({ ym: moisDecale(ym, -1) })}>‹</button>
        <button className="fleche" aria-label="Mois suivant" onClick={() => aller({ ym: moisDecale(ym, 1) })}>›</button>
        <h2>{frMois(ym).replace(/^./, x => x.toUpperCase())}</h2>
        <span className="espace" />
        {vue === 'liste' && <label className="case"><input type="checkbox" checked={masquerWeekends} onChange={e => basculerWeekends(e.target.checked)} /> Désactiver les week-ends</label>}
        <button className="lien" onClick={() => setPanneau('commentaires')}>{data?.vueAdmin ? 'Voir les commentaires' : 'Ajouter un commentaire sur son mois'}</button>
        {data && !data.vueAdmin && (data.statut === 'A compléter' || data.statut === 'Refusée') && (
          <button className="btn btn-pri" disabled={enCours || !data.editable || ym > aujourdhuiParis().slice(0, 7)} title={ym > aujourdhuiParis().slice(0, 7) ? 'Un mois futur ne peut être soumis qu\x27une fois commencé' : undefined} onClick={() => workflow('soumettre')}>{data.modifieApresEnvoi || data.statut === 'Refusée' ? 'Soumettre à nouveau' : 'Soumettre le mois'}</button>
        )}
        {data?.vueAdmin && <>
          {data.statut !== 'Validée' && <button className="btn btn-pri" disabled={enCours} onClick={() => workflow('valider')}>Valider le mois</button>}
          {data.statut !== 'Refusée' && <button className="btn btn-sec" disabled={enCours} onClick={() => setPanneau('refus')}>Refuser…</button>}
          {data.statut !== 'A compléter' && <button className="btn btn-sec" disabled={enCours} onClick={() => workflow('rouvrir')}>Rouvrir</button>}
        </>}
      </div>

      {data && !chargement && (
        <MonMois data={data} affParId={affParId} couleur={couleur}
          actions={<>
            <button className="wr-bouton" onClick={() => setWrapped(cartesMois())}>▶ {prenom ? 'Son' : 'Mon'} mois en bref</button>
            <button className="wr-bouton" onClick={ouvrirAnnee}>▶ {prenom ? 'Son' : 'Mon'} année {exerciceDe(aujourdhuiParis())}</button>
          </>}
          titre={prenom ? `Le mois ${/^[aeiouyhàâéèêëîïôöûü]/i.test(data.collab.prenom) ? 'd’' : 'de '}${data.collab.prenom}` : 'Mon mois'}
          onAller={(date, c) => {
          aller({ vue: 'liste' });
          setTimeout(() => document.getElementById(`c-${date}-${c}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
        }} />
      )}

      {data && (
        <div className="bandeaux">
          {finDeSemaine && <div className={`bandeau ${finDeSemaine.reste ? 'info' : 'ok'}`}>{finDeSemaine.reste ? <>Bientôt le week-end : encore <strong>{finDeSemaine.reste} créneau{finDeSemaine.reste > 1 ? 'x' : ''}</strong> à remplir cette semaine.</> : <>Semaine complète, bon week-end{data.collab.prenom ? ` ${data.collab.prenom}` : ''} ! 🌴</>}</div>}
          {!data.vueAdmin && data.modifieApresEnvoi && <div className="bandeau warn"><strong>Temps modifié après l&apos;envoi pour validation.</strong> N&apos;oublie pas de soumettre à nouveau ton temps de travail.</div>}
          {!data.vueAdmin && data.statut === 'En attente de validation' && <div className="bandeau info">Mois envoyé pour validation. Tu peux encore le modifier tant qu&apos;il n&apos;est pas validé : il faudra alors le soumettre à nouveau.</div>}
          {data.statut === 'Refusée' && data.motifRefus && <div className="bandeau err"><strong>Mois refusé.</strong> {data.motifRefus} — corrige ta saisie puis soumets de nouveau.</div>}
          {data.raisonVerrou && <div className="bandeau info">🔒 {data.raisonVerrou}</div>}
          {!data.absencesDisponibles && <div className="bandeau warn">Calendrier d&apos;absences Payfit indisponible : les absences ne sont pas pré-remplies.</div>}
          {data.conflits.length > 0 && <div className="bandeau err">{data.conflits.length} créneau(x) saisi(s) sur une absence enregistrée dans Payfit : confirme-les ou corrige-les avant de soumettre ton mois.</div>}
          <div className="completude">
            <div className="barre"><div style={{ width: `${data.completude.attendus ? (100 * data.completude.couverts) / data.completude.attendus : 0}%` }} /></div>
            <span>{nb(data.completude.couverts / 2)} / {nb(data.completude.attendus / 2)} j ouvrés couverts
              {data.completude.manquants.length > 0 && <> — <button className="lien" onClick={() => setPanneau('manquants')}>{data.completude.manquants.length} créneau(x) à compléter</button></>}
            </span>
          </div>
        </div>
      )}

      {erreur && <div className="bandeau err" role="alert">{erreur} <button className="lien" onClick={() => setErreur(null)}>fermer</button></div>}
      {info && <div className="bandeau ok" role="status">{info} <button className="lien" onClick={() => setInfo(null)}>fermer</button></div>}

      {chargement ? <div className="chargement">Chargement du mois…</div> : data && (vue === 'liste' ? vueListe() : vueCalendrier())}

      {glisse && (
        <div className="badge-glisse" style={glisse.tactile ? { left: glisse.x - 40, top: glisse.y - 64 } : { left: glisse.x + 14, top: glisse.y + 14 }}>
          {affParId.get(glisse.affaireId)?.code} → {glisse.cibles.size} créneau{glisse.cibles.size > 1 ? 'x' : ''}
        </div>
      )}
      {selection.size > 0 && (
        <div className="barre-selection">
          <span>{selection.size} créneau{selection.size > 1 ? 'x' : ''} sélectionné{selection.size > 1 ? 's' : ''}</span>
          <button className="btn btn-pri btn-sm" onClick={() => setSelecteur([...selection])}>Choisir une affaire</button>
          <button className="btn btn-sec btn-sm" onClick={() => preparer([...selection], null)}>Vider</button>
          <button className="lien" onClick={() => setSelection(new Set())}>Annuler</button>
        </div>
      )}
      {(enCours || enregistrement) && <div className="sauvegarde">Enregistrement…</div>}

      {panneau === 'manquants' && data && (() => {
        const manq = data.completude.manquants;
        const parJour = new Map<string, Creneau[]>();
        for (const m of manq) parJour.set(m.date, [...(parJour.get(m.date) || []), m.creneau]);
        const restants = manq.filter(m => !brouillon.has(k(m.date, m.creneau))).map(m => k(m.date, m.creneau));
        const peutSoumettre = !data.vueAdmin && (data.statut === 'A compléter' || data.statut === 'Refusée') && ym <= aujourdhuiParis().slice(0, 7);
        return (
          <Panneau titre="Créneaux à compléter" onFermer={() => { setPanneau(null); setBrouillon(new Map()); setSelPanneau(new Set()); }}>
            {erreur && <div className="bandeau err">{erreur}</div>}
            {manq.length === 0 ? <p>Le mois est complet.</p> : <>
              <p className="discret">{manq.length} créneau{manq.length > 1 ? 'x' : ''} ouvré{manq.length > 1 ? 's' : ''} sans affaire. Choisis une affaire pour chacun, puis soumets le mois.</p>
              {data.editable && restants.length > 1 && (
                <button className="btn btn-sec btn-sm" disabled={enCours} onClick={() => ouvrirSelecteurPanneau(restants)}>Tout remplir avec… ({restants.length})</button>
              )}
              {selPanneau.size > 0 && (
                <div className="manquants-selection">
                  <span>{selPanneau.size} sélectionné{selPanneau.size > 1 ? 's' : ''}</span>
                  <button className="btn btn-pri btn-sm" disabled={enCours} onClick={() => ouvrirSelecteurPanneau([...selPanneau])}>Choisir une affaire</button>
                  <button className="lien" onClick={() => setSelPanneau(new Set())}>Annuler</button>
                </div>
              )}
              <p className="aide-manquants">Astuce : glisse un créneau rempli vers les créneaux vides (sur téléphone : appui long sur le créneau, puis glisse le doigt), ou coche avec Maj + clic pour sélectionner une plage.</p>
              <div className="manquants">
                {[...parJour].map(([date, cs]) => (
                  <div className="manquant-jour" key={date}>
                    <div className="manquant-date">{frDateLong(date)}</div>
                    {cs.map(c => {
                      const cle = k(date, c);
                      const choisi = brouillon.get(cle) || null;
                      return (
                        <div className={`creneau ${choisi ? '' : 'manquant'} ${selPanneau.has(cle) ? 'sel' : ''} ${glisse?.cibles.has(cle) ? 'cible-drop' : ''}`} key={cle} data-cle-brouillon={data.editable ? cle : undefined}>
                          {data.editable
                            ? <input type="checkbox" aria-label={`Sélectionner ${LIB[c]} du ${frDateLong(date)}`} checked={selPanneau.has(cle)} onChange={() => undefined} onClick={e => cocherPanneau(cle, e.shiftKey)} title="Maj + clic pour sélectionner une plage" />
                            : <span />}
                          <span className="lib">{LIB[c]}</span>
                          <button className={`choix ${choisi ? 'rempli' : ''} ${choisi && data.editable ? 'glissable' : ''}`} disabled={!data.editable || enCours}
                            title={choisi ? 'Cliquer pour changer · glisser vers des créneaux vides pour recopier' : undefined}
                            onPointerDown={choisi && data.editable ? e => debutGlisse(e, cle, choisi, 'brouillon') : undefined}
                            onClick={() => { if (!clicIgnore()) ouvrirSelecteurPanneau(selPanneau.has(cle) && selPanneau.size > 1 ? [...selPanneau] : [cle]); }}>
                            {pilule(choisi, cle)}<span className="chevron">▾</span>
                          </button>
                          {choisi && <button className="vider" title="Retirer" disabled={enCours} onClick={() => setBrouillon(b => { const n = new Map(b); n.delete(cle); return n; })}>×</button>}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </>}
            <div className="manquants-actions">
              {peutSoumettre && (
                <button className="btn btn-pri" disabled={enCours || !data.editable || restants.length > 0} onClick={() => validerBrouillon(true)}
                  title={restants.length ? `Encore ${restants.length} créneau(x) à remplir` : undefined}>
                  Soumettre à validation{restants.length > 0 ? ` (${restants.length} restant${restants.length > 1 ? 's' : ''})` : ''}
                </button>
              )}
              {brouillon.size > 0 && (
                <button className="btn btn-sec" disabled={enCours} onClick={() => validerBrouillon(false)}>
                  Enregistrer {peutSoumettre ? 'sans soumettre' : ''}
                </button>
              )}
            </div>
          </Panneau>
        );
      })()}
      {panneau === 'refus' && <Refus onFermer={() => setPanneau(null)} onValider={m => workflow('refuser', m)} />}
      {wrapped && <Wrapped cartes={wrapped} onFermer={() => setWrapped(null)} />}
      {panneau === 'commentaires' && <Commentaires ym={ym} prenom={prenom} onFermer={() => setPanneau(null)} onAller={m => { setPanneau(null); aller({ ym: m }); }} />}

      {selecteur && (
        <SelecteurAffaire affaires={affaires} mesIds={mesIds} recentes={recentes} nbCreneaux={selecteur.length}
          jours={joursMes} couleur={couleur}
          contexte={selecteur.length === 1 ? (() => { const [dt, c] = selecteur[0].split('|') as [string, Creneau]; return `${new Date(dt + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} · ${LIB[c].toLowerCase()}`; })() : `${selecteur.length} créneaux`}
          onChoisir={choisir} onFermer={() => { setSelecteur(null); setSelecteurPanneau(false); }} />
      )}

      {confirmation && (
        <div className="voile" onMouseDown={() => setConfirmation(null)}>
          <div className="dialogue" onMouseDown={e => e.stopPropagation()} role="alertdialog">
            {confirmation.horsPole.length > 0 && <>
              <h3>{confirmation.horsPole.length > 1 ? 'Ces affaires ne sont pas' : 'Cette affaire n’est pas'} de ton pôle ({data?.collab.pole}) : confirmes-tu la saisie ?</h3>
              <ul>{confirmation.horsPole.map(a => <li key={a.id}><strong>{a.code}</strong> — {a.nom} · pôle {a.pole}</li>)}</ul>
            </>}
            {confirmation.clos.length > 0 && <>
              <h3>{confirmation.horsPole.length ? 'Et cette' : 'Cette'} affaire est terminée, confirmes-tu la saisie de temps ?</h3>
              <ul>{confirmation.clos.map(a => <li key={a.id}><strong>{a.code}</strong> — {a.nom} · état « {a.etat} »</li>)}</ul>
            </>}
            {confirmation.nonOuvres.length > 0 && <>
              <h3>{confirmation.clos.length ? 'Et ' : ''}{confirmation.nonOuvres.length > 1 ? 'ces jours ne sont pas ouvrés' : 'ce jour n\'est pas ouvré'} : confirmes-tu ce temps ?</h3>
              <ul>{confirmation.nonOuvres.map(d => <li key={d}>{frDateLong(d)}{jourParDate.get(d)?.ferie ? ` — ${jourParDate.get(d)!.ferie}` : ''}</li>)}</ul>
            </>}
            {confirmation.absences.length > 0 && <>
              <h3>{confirmation.clos.length || confirmation.nonOuvres.length ? 'Et tu as' : 'Tu as'} une absence sur {confirmation.absences.length > 1 ? 'ces créneaux' : 'ce jour'}</h3>
              <ul>{confirmation.absences.map(x => { const [d, c] = x.split('|') as [string, Creneau]; return <li key={x}>{frDateLong(d)} — {LIB[c].toLowerCase()} : absence validée dans Payfit</li>; })}</ul>
            </>}
            <div className="dialogue-actions">
              <button className="btn btn-sec" onClick={() => { const cles = confirmation.changements.map(c => k(c.date, c.creneau)); const p = confirmation.depuisPanneau; setConfirmation(null); if (!p) setSelecteur(cles); }}>
                {confirmation.absences.length && !confirmation.clos.length ? 'Modifier ma saisie' : 'Modifier la saisie'}
              </button>
              {confirmation.clos.length > 0 && confirmation.clos.every(a => affParId.get(a.id)?.gerable) && (
                <button className="btn btn-sec" onClick={async () => {
                  const conf = confirmation;
                  setConfirmation(null); setEnCours(true); setErreur(null);
                  try {
                    for (const a of conf.clos) {
                      const r = await fetch('/api/affaires', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'etat', affaireId: a.id, etat: 'En Cours' }) });
                      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erreur || `Erreur ${r.status}`);
                    }
                    const rouvertes = new Set(conf.clos.map(a => a.id));
                    setAffaires(l => l.map(a => (rouvertes.has(a.id) ? { ...a, clos: false, etat: 'En Cours' } : a)));
                  } catch (e) { setErreur((e as Error).message); setEnCours(false); return; }
                  setEnCours(false);
                  const ch = conf.changements.map(c => ({ ...c, confirmClot: true, confirmNonOuvre: true, confirmAbsence: true, confirmPole: true }));
                  envoyer(ch).then(ok => { if (ok) { setInfo(`Affaire rouverte (En Cours) : ${conf.clos.map(a => a.code).join(', ')}.`); conf.suite?.(); } });
                }}>
                  Rouvrir l&apos;affaire et saisir
                </button>
              )}
              <button className="btn btn-pri" onClick={() => {
                const ch = confirmation.changements.map(c => ({ ...c, confirmClot: true, confirmNonOuvre: true, confirmAbsence: true, confirmPole: true }));
                const suite = confirmation.suite;
                setConfirmation(null); envoyer(ch).then(ok => { if (ok) suite?.(); });
              }}>
                {confirmation.clos.length ? 'Je sais que cette affaire est terminée, je conserve tout de même ma saisie' : confirmation.horsPole.length ? 'Je maintiens ma saisie sur cette affaire' : confirmation.absences.length ? 'Confirmer tout de même ma saisie' : 'Je confirme ce temps'}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

function Panneau({ titre, onFermer, children }: { titre: string; onFermer: () => void; children: React.ReactNode }) {
  return (
    <div className="voile" onMouseDown={onFermer}>
      <aside className="panneau" onMouseDown={e => e.stopPropagation()}>
        <div className="panneau-tete"><h3>{titre}</h3><button className="vider" onClick={onFermer} aria-label="Fermer">×</button></div>
        <div className="panneau-corps">{children}</div>
      </aside>
    </div>
  );
}

function Refus({ onFermer, onValider }: { onFermer: () => void; onValider: (motif: string) => void }) {
  const [m, setM] = useState('');
  return (
    <Panneau titre="Refuser le mois" onFermer={onFermer}>
      <p>Le motif est visible du collaborateur et ajouté aux commentaires du mois.</p>
      <textarea value={m} onChange={e => setM(e.target.value)} rows={5} placeholder="Motif du refus…" autoFocus />
      <button className="btn btn-pri" disabled={!m.trim()} onClick={() => onValider(m)}>Refuser le mois</button>
    </Panneau>
  );
}

function Commentaires({ ym, prenom, onFermer, onAller }: { ym: string; prenom?: string; onFermer: () => void; onAller: (ym: string) => void }) {
  const [vue, setVue] = useState<'mois' | 'tous'>('mois');
  const [liste, setListe] = useState<Commentaire[] | null>(null);
  const [texte, setTexte] = useState('');
  const [edition, setEdition] = useState<{ id: string; texte: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const q = prenom ? `&prenom=${encodeURIComponent(prenom)}` : '';
  const url = vue === 'tous' ? `/api/commentaires?tous=1${q}` : `/api/commentaires?ym=${ym}${q}`;
  const recharger = useCallback(() => {
    setListe(null);
    appel<Commentaire[]>(url).then(setListe).catch(e => setErr(e.message));
  }, [url]);
  useEffect(() => { recharger(); }, [recharger]);

  async function envoyer() {
    setErr(null);
    try { await appel('/api/commentaires', { method: 'POST', body: JSON.stringify({ ym, prenom, texte }) }); setTexte(''); recharger(); }
    catch (e) { setErr((e as Error).message); }
  }
  async function enregistrerEdition() {
    if (!edition) return;
    setErr(null);
    try { await appel('/api/commentaires', { method: 'PATCH', body: JSON.stringify(edition) }); setEdition(null); recharger(); }
    catch (e) { setErr((e as Error).message); }
  }
  async function supprimerC(id: string) {
    if (!confirm('Supprimer ce commentaire ?')) return;
    setErr(null);
    try { await appel(`/api/commentaires?id=${id}`, { method: 'DELETE' }); recharger(); }
    catch (e) { setErr((e as Error).message); }
  }
  const date = (s: string) => (s ? new Date(s).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '');

  return (
    <Panneau titre="Commentaires" onFermer={onFermer}>
      <div className="onglets comm-onglets">
        <button className={vue === 'mois' ? 'actif' : ''} onClick={() => setVue('mois')}>{frMois(ym).replace(/^./, x => x.toUpperCase())}</button>
        <button className={vue === 'tous' ? 'actif' : ''} onClick={() => setVue('tous')}>Historique</button>
      </div>
      {err && <div className="bandeau err">{err}</div>}
      {!liste ? <p>Chargement…</p> : liste.length === 0
        ? <p className="discret">{vue === 'tous' ? 'Aucun commentaire pour l’instant.' : 'Aucun commentaire sur ce mois.'}</p>
        : (
          <ul className="fil">{liste.map(c => (
            <li key={c.id}>
              <div className="fil-auteur">
                {c.auteurNom} <span>{date(c.creeLe)}</span>
                {vue === 'tous' && c.mois && <button className="lien fil-mois" onClick={() => onAller(c.mois)}>{frMois(c.mois)}</button>}
              </div>
              {edition?.id === c.id ? (
                <>
                  <textarea value={edition.texte} onChange={e => setEdition({ id: c.id, texte: e.target.value })} rows={3} autoFocus />
                  <div className="fil-actions">
                    <button className="btn btn-pri btn-sm" disabled={!edition.texte.trim()} onClick={enregistrerEdition}>Enregistrer</button>
                    <button className="btn btn-sec btn-sm" onClick={() => setEdition(null)}>Annuler</button>
                  </div>
                </>
              ) : (
                <>
                  <div>{c.texte}</div>
                  {c.modifiable && (
                    <div className="fil-actions">
                      <button className="lien" onClick={() => setEdition({ id: c.id, texte: c.texte })}>Modifier</button>
                      <button className="lien" onClick={() => supprimerC(c.id)}>Supprimer</button>
                    </div>
                  )}
                </>
              )}
            </li>
          ))}</ul>
        )}
      {vue === 'mois' && <>
        <textarea value={texte} onChange={e => setTexte(e.target.value)} rows={3} placeholder="Ajouter un commentaire…" />
        <button className="btn btn-pri btn-sm" disabled={!texte.trim()} onClick={envoyer}>Envoyer</button>
      </>}
    </Panneau>
  );
}

