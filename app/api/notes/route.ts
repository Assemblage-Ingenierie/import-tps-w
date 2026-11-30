// « Mes notes » : notes personnelles du compte connecté.
//   GET                      → { notes, affaires } (affaires : mes affaires en cours + celles des notes)
//   POST   { parentId?, affaireId?, titre?, contenu?, couleur? } → note créée
//   PATCH  { id, titre?, contenu?, couleur?, epinglee?, etat? }  → note modifiée
//   DELETE ?id=rec…  (ou ?vider=1)  → suppression définitive depuis la corbeille
import { exigerUtilisateur, gerer, json, ErreurHttp } from '@/lib/auth';
import { notesDe, creerNote, modifierNote, supprimerNotes } from '@/lib/notes';
import { affaires } from '@/lib/referentiels';
import { personneCible } from '@/lib/cible';
import { normNom } from '@/lib/dates';

export async function GET() {
  return gerer(async () => {
    const u = await exigerUtilisateur();
    const [notes, toutes, p] = await Promise.all([notesDe(u.email), affaires(), personneCible(u, null)]);
    const n = normNom(p.prenom);
    const citees = new Set(notes.map(x => x.affaireId).filter(Boolean));
    const liste = toutes
      .filter(a => citees.has(a.id) || (!a.clos && !a.horsAffaire && (a.cdp.some(x => normNom(x) === n) || normNom(a.manager) === n)))
      .map(a => ({ id: a.id, code: a.code, nom: a.nom, pole: a.pole, etat: a.etat, mienne: !a.clos && !a.horsAffaire && (a.cdp.some(x => normNom(x) === n) || normNom(a.manager) === n) }));
    return json({ notes, affaires: liste });
  });
}

export async function POST(req: Request) {
  return gerer(async () => {
    const u = await exigerUtilisateur();
    const b = await req.json().catch(() => ({}));
    return json(await creerNote(u.email, b));
  });
}

export async function PATCH(req: Request) {
  return gerer(async () => {
    const u = await exigerUtilisateur();
    const b = await req.json().catch(() => ({}));
    if (typeof b.id !== 'string') throw new ErreurHttp(400, 'Note manquante');
    return json(await modifierNote(u.email, b.id, b));
  });
}

export async function DELETE(req: Request) {
  return gerer(async () => {
    const u = await exigerUtilisateur();
    const q = new URL(req.url).searchParams;
    const id = q.get('vider') === '1' ? null : q.get('id');
    if (!id && q.get('vider') !== '1') throw new ErreurHttp(400, 'Note manquante');
    return json({ supprimees: await supprimerNotes(u.email, id) });
  });
}
