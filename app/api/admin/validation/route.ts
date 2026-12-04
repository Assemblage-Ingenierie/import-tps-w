// Tableau de validation mensuelle : un collaborateur par ligne (fiches de
// l'exercice du mois), statut, complétude, points d'attention.
import { exigerAdmin, gerer, json, ErreurHttp } from '@/lib/auth';
import { estMoisValide, exerciceDe, joursDuMois, estOuvre } from '@/lib/dates';
import { fiches, affairesParId, sortieDe } from '@/lib/referentiels';
import { saisiesDeTousLeMois, type Saisie } from '@/lib/temps';
import { MOIS_OUVERTURE } from '@/lib/config';
import { statutsDuMois, cleMois, validerEnLot, commentairesDuMois } from '@/lib/mois';
import { chargerAbsences, absencesDe } from '@/lib/payfit';
import type { LigneValidation, Creneau } from '@/lib/types';

const CRENEAUX: Creneau[] = ['AM', 'PM'];

export async function GET(req: Request) {
  return gerer(async () => {
    await exigerAdmin();
    const ym = new URL(req.url).searchParams.get('ym');
    if (!estMoisValide(ym)) throw new ErreurHttp(400, 'Mois invalide');
    const ex = exerciceDe(ym + '-01');
    const [toutes, saisies, statuts, index, affaires, comms] = await Promise.all([
      fiches(), saisiesDeTousLeMois(ym), statutsDuMois(ym), chargerAbsences().catch(() => null), affairesParId(), commentairesDuMois(ym),
    ]);
    const ouvres = joursDuMois(ym).filter(estOuvre);
    const lignes: LigneValidation[] = toutes.filter(f => f.exercice === ex && !(sortieDe(toutes, f.prenom) && sortieDe(toutes, f.prenom) < ym + '-01')).map(f => {
      const nom = toutes.find(x => x.prenom === f.prenom && x.nom)?.nom || f.nom;
      const email = toutes.find(x => x.prenom === f.prenom && x.email)?.email || null;
      const pole = f.pole || toutes.find(x => x.prenom === f.prenom && x.pole)?.pole || '';
      const siennes = saisies.filter(s => s.prenom === f.prenom);
      const occ = new Map<string, Saisie>();
      for (const s of siennes) for (const c of s.creneau ? [s.creneau] : CRENEAUX) if (!occ.has(`${s.date}|${c}`)) occ.set(`${s.date}|${c}`, s);
      const abs = index ? absencesDe(index, f.prenom, nom) : new Set<string>();
      const st = statuts.get(cleMois(f.prenom, ym));
      const off = new Set(st?.off || []);
      let attendus = 0, couverts = 0, conflits = 0;
      for (const d of ouvres) for (const c of CRENEAUX) {
        const s = occ.get(`${d}|${c}`);
        if (off.has(`${d}|${c}`) && !s?.affaireId) continue; // demi-journée désactivée
        attendus++;
        const a = abs.has(`${d}|${c}`);
        if (a || s?.affaireId) couverts++;
        if (a && s?.affaireId) conflits++;
      }
      const cs = comms.get(cleMois(f.prenom, ym)) || [];
      const dernier = cs[cs.length - 1];
      return {
        cle: f.cle, prenom: f.prenom, nom, ficheId: f.id, email, pole,
        statut: st?.statut || (ym < MOIS_OUVERTURE ? 'Validée' : 'A compléter'), soumisLe: st?.soumisLe || null,
        attendus, couverts, conflits,
        clotureesMaintenues: siennes.filter(s => s.confirmClot || (!!s.affaireId && !!affaires.get(s.affaireId)?.clos)).length,
        nonOuvresConfirmes: siennes.filter(s => s.confirmNonOuvre).length,
        commentaires: cs.length,
        dernierCommentaire: dernier ? { auteurNom: dernier.auteurNom, texte: dernier.texte, creeLe: dernier.creeLe } : null,
      };
    }).sort((a, b) => a.prenom.localeCompare(b.prenom, 'fr'));
    return json({ ym, lignes });
  });
}

// Validation en lot : { ym, prenoms: string[] }.
export async function POST(req: Request) {
  return gerer(async () => {
    const u = await exigerAdmin();
    const b = await req.json().catch(() => ({}));
    if (!estMoisValide(b.ym)) throw new ErreurHttp(400, 'Mois invalide');
    if (!Array.isArray(b.prenoms) || !b.prenoms.length || b.prenoms.length > 200 || !b.prenoms.every((x: unknown) => typeof x === 'string')) {
      throw new ErreurHttp(400, 'Liste de collaborateurs invalide');
    }
    return json(await validerEnLot(u, b.prenoms, b.ym));
  });
}
