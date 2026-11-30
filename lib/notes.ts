// « Mes notes » : notes personnelles, façon Google Keep, imbriquées.
// Rangées dans la table AI Timesheet (lignes de type « Note », repérées par
// l'ID de table et les ID de champs de config.ts). Chaque note appartient à
// un compte (champ Email) : personne d'autre ne la lit ni ne la modifie.
//  · note racine d'affaire : rattachée à une affaire (ID Airtable), titre = code ;
//  · sous-note : rattachée à une note parente (ID de l'enregistrement) ;
//  · état : Active, Archivée ou Corbeille (supprimée 30 jours après).
import { VALIDATION, NOMS } from './config';
import { lister, creer, modifier, supprimer, texte, chaine } from './airtable';
import { ErreurHttp } from './erreurs';

export type EtatNote = 'Active' | 'Archivée' | 'Corbeille';
export interface Note {
  id: string;
  titre: string;
  contenu: string;
  affaireId: string | null;
  parentId: string | null;
  etat: EtatNote;
  couleur: string;
  epinglee: boolean;
  corbeilleLe: string | null;
  modifieeLe: string | null;
}

const ETATS: EtatNote[] = ['Active', 'Archivée', 'Corbeille'];
const COULEURS = ['', 'rouge', 'orange', 'jaune', 'vert', 'sarcelle', 'bleu', 'violet', 'rose', 'gris'];
const REC = /^rec[A-Za-z0-9]{14}$/;
const TRENTE_JOURS = 30 * 24 * 3600 * 1000;
const f = VALIDATION.f;
const CHAMPS = [f.noteTitre, f.noteContenu, f.noteAffaire, f.noteParente, f.noteEtat, f.noteCouleur, f.noteEpinglee, f.noteCorbeilleLe, f.noteModifieeLe, f.email];

function versNote(r: { id: string; fields: Record<string, unknown>; createdTime?: string }): Note {
  const etat = texte(r.fields[f.noteEtat]) as EtatNote;
  return {
    id: r.id,
    titre: texte(r.fields[f.noteTitre]),
    contenu: texte(r.fields[f.noteContenu]),
    affaireId: texte(r.fields[f.noteAffaire]) || null,
    parentId: texte(r.fields[f.noteParente]) || null,
    etat: ETATS.includes(etat) ? etat : 'Active',
    couleur: texte(r.fields[f.noteCouleur]),
    epinglee: !!r.fields[f.noteEpinglee],
    corbeilleLe: texte(r.fields[f.noteCorbeilleLe]) || null,
    modifieeLe: texte(r.fields[f.noteModifieeLe]) || r.createdTime || null,
  };
}

// Toutes les notes du compte. Au passage, celles en corbeille depuis plus de
// 30 jours (et leurs sous-notes) sont supprimées définitivement.
export async function notesDe(email: string): Promise<Note[]> {
  const recs = await lister(VALIDATION.table, {
    fields: CHAMPS,
    // Repérées par la clé « NOTE|email|… » (indépendante des options du champ Type).
    filterByFormula: `AND(LEFT({${NOMS.validationCle}}, 5)='NOTE|', LOWER({${NOMS.validationEmail}})=${chaine(email.toLowerCase())})`,
  });
  const notes = recs.map(versNote);
  const perimees = notes.filter(n => n.etat === 'Corbeille' && n.corbeilleLe && Date.now() - Date.parse(n.corbeilleLe) > TRENTE_JOURS);
  if (!perimees.length) return notes;
  const ids = new Set(perimees.flatMap(n => [n.id, ...descendants(notes, n.id)]));
  await supprimer(VALIDATION.table, [...ids]);
  return notes.filter(n => !ids.has(n.id));
}

// Toutes les sous-notes (à toutes les profondeurs) d'une note.
export function descendants(notes: Note[], id: string): string[] {
  const out: string[] = [];
  const pile = [id];
  while (pile.length) {
    const p = pile.pop()!;
    for (const n of notes) if (n.parentId === p && !out.includes(n.id)) { out.push(n.id); pile.push(n.id); }
  }
  return out;
}

async function noteDe(email: string, id: string): Promise<Note> {
  if (!REC.test(id)) throw new ErreurHttp(400, 'Note invalide');
  const r = (await lister(VALIDATION.table, { fields: CHAMPS, filterByFormula: `RECORD_ID()=${chaine(id)}`, max: 1 }))[0];
  if (!r || texte(r.fields[f.email]).toLowerCase() !== email.toLowerCase()) throw new ErreurHttp(404, 'Note introuvable');
  return versNote(r);
}

const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);

export async function creerNote(email: string, b: Record<string, unknown>): Promise<Note> {
  const parentId = typeof b.parentId === 'string' && b.parentId ? b.parentId : null;
  let affaireId = typeof b.affaireId === 'string' && b.affaireId ? b.affaireId : null;
  if (affaireId && !REC.test(affaireId)) throw new ErreurHttp(400, 'Affaire invalide');
  if (parentId) {
    const parent = await noteDe(email, parentId); // vérifie aussi que la note parente est à moi
    affaireId = parent.affaireId;                  // une sous-note suit l'affaire de sa parente
  } else if (affaireId) {
    // Une seule note racine par affaire : un double clic ne crée pas de doublon.
    const deja = (await notesDe(email)).find(n => !n.parentId && n.affaireId === affaireId);
    if (deja) return deja;
  }
  const couleur = txt(b.couleur, 20) || '';
  const champs: Record<string, unknown> = {
    [f.cle]: `NOTE|${email.toLowerCase()}|${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    [f.type]: 'Note',
    [f.email]: email.toLowerCase(),
    [f.noteTitre]: txt(b.titre, 300) || '',
    [f.noteContenu]: txt(b.contenu, 50000) || '',
    [f.noteAffaire]: affaireId || '',
    [f.noteParente]: parentId || '',
    [f.noteEtat]: 'Active',
    [f.noteCouleur]: COULEURS.includes(couleur) ? couleur : '',
  };
  // « Type = Note » si Airtable accepte l'option ; sinon la note est créée sans (la clé suffit).
  const r = await creer(VALIDATION.table, [champs]).then(x => x[0]).catch(() => {
    const { [f.type]: _type, ...sansType } = champs; void _type;
    return creer(VALIDATION.table, [sansType]).then(x => x[0]);
  });
  return versNote(r);
}

export async function modifierNote(email: string, id: string, b: Record<string, unknown>): Promise<Note> {
  const n = await noteDe(email, id);
  const maj: Record<string, unknown> = {};
  const titre = txt(b.titre, 300); if (titre !== undefined) maj[f.noteTitre] = titre;
  const contenu = txt(b.contenu, 50000); if (contenu !== undefined) maj[f.noteContenu] = contenu;
  if (typeof b.couleur === 'string' && COULEURS.includes(b.couleur)) maj[f.noteCouleur] = b.couleur;
  if (typeof b.epinglee === 'boolean') maj[f.noteEpinglee] = b.epinglee;
  if (typeof b.etat === 'string' && ETATS.includes(b.etat as EtatNote) && b.etat !== n.etat) {
    maj[f.noteEtat] = b.etat;
    maj[f.noteCorbeilleLe] = b.etat === 'Corbeille' ? new Date().toISOString() : null;
  }
  if (!Object.keys(maj).length) return n;
  const [r] = await modifier(VALIDATION.table, [{ id, fields: maj }]);
  return versNote(r);
}

// Suppression définitive d'une note de la corbeille (avec ses sous-notes),
// ou de toute la corbeille.
export async function supprimerNotes(email: string, id: string | null): Promise<string[]> {
  const notes = await notesDe(email);
  const cibles = id ? notes.filter(n => n.id === id) : notes.filter(n => n.etat === 'Corbeille');
  if (id && !cibles.length) throw new ErreurHttp(404, 'Note introuvable');
  if (cibles.some(n => n.etat !== 'Corbeille')) throw new ErreurHttp(409, 'Seule une note de la corbeille peut être supprimée définitivement.');
  const ids = [...new Set(cibles.flatMap(n => [n.id, ...descendants(notes, n.id)]))];
  if (ids.length) await supprimer(VALIDATION.table, ids);
  return ids;
}
