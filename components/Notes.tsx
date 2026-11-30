'use client';
// « Mes notes » : notes personnelles façon Google Keep, imbriquées.
//  · une note par affaire en cours (code affaire), créée à la première écriture ;
//  · dans chaque note, des sous-notes par sujet, elles-mêmes imbriquables ;
//  · cartes en mosaïque, couleurs, épingle, cases à cocher (« [ ] » / « [x] ») ;
//  · Archives et Corbeille (suppression définitive 30 jours après) ;
//  · enregistrement automatique pendant la frappe.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

type EtatNote = 'Active' | 'Archivée' | 'Corbeille';
interface Note {
  id: string; titre: string; contenu: string; affaireId: string | null; parentId: string | null;
  etat: EtatNote; couleur: string; epinglee: boolean; corbeilleLe: string | null; modifieeLe: string | null;
  virtuelle?: boolean; // note d'affaire pas encore créée dans Airtable
}
interface Aff { id: string; code: string; nom: string; pole: string; etat: string; mienne: boolean }
type Vue = 'notes' | 'archives' | 'corbeille';

const COULEURS: { nom: string; fond: string; libelle: string }[] = [
  { nom: '', fond: '#FFFFFF', libelle: 'Par défaut' },
  { nom: 'rouge', fond: '#FDE2E1', libelle: 'Rouge' },
  { nom: 'orange', fond: '#FEEBD7', libelle: 'Orange' },
  { nom: 'jaune', fond: '#FEF7C3', libelle: 'Jaune' },
  { nom: 'vert', fond: '#E3F5DA', libelle: 'Vert' },
  { nom: 'sarcelle', fond: '#D5F0EB', libelle: 'Sarcelle' },
  { nom: 'bleu', fond: '#DCEBFA', libelle: 'Bleu' },
  { nom: 'violet', fond: '#EDE4F8', libelle: 'Violet' },
  { nom: 'rose', fond: '#FCE7F3', libelle: 'Rose' },
  { nom: 'gris', fond: '#EEF0F3', libelle: 'Gris' },
];
const fondDe = (c: string) => COULEURS.find(x => x.nom === c)?.fond || '#FFFFFF';
const VIRT = 'aff:';

async function appel<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.erreur || `Erreur ${r.status}`);
  return d as T;
}
const sansAccent = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const quand = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '');

// ── Icônes au trait ──
const P = {
  epingle: 'M12 17v5M9 10.76V6h6v4.76a2 2 0 0 0 .89 1.66L18 14v2H6v-2l2.11-1.58A2 2 0 0 0 9 10.76zM8 6h8M10 2h4',
  palette: 'M12 22a10 10 0 1 1 10-10c0 2.76-2.24 4-5 4h-1.5a1.5 1.5 0 0 0-1 2.6 1.5 1.5 0 0 1-1 2.4H12zM7.5 10.5h.01M10.5 7h.01M15 7.5h.01M17 11h.01',
  archive: 'M3 4h18v4H3zM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4',
  desarchive: 'M3 4h18v4H3zM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M12 18v-6M9 15l3-3 3 3',
  corbeille: 'M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6',
  restaurer: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
  liste: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  plus: 'M12 5v14M5 12h14',
  sousnotes: 'M4 4h10v6H4zM10 14h10v6H10zM7 10v7h3',
  retour: 'M15 18l-6-6 6-6',
};
function Ic({ d, taille = 18 }: { d: string; taille?: number }) {
  return <svg viewBox="0 0 24 24" width={taille} height={taille} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}

// Aperçu du contenu : lignes « [ ] » / « [x] » en cases à cocher cliquables.
function Apercu({ contenu, onCocher, max = 10 }: { contenu: string; onCocher?: (i: number) => void; max?: number }) {
  const lignes = contenu.split('\n');
  const vues = lignes.slice(0, max);
  return (
    <div className="nt-apercu">
      {vues.map((l, i) => {
        const m = l.match(/^\s*\[( |x|X)\]\s?(.*)$/);
        if (m) {
          const coche = m[1].toLowerCase() === 'x';
          return (
            <label key={i} className={`nt-case ${coche ? 'cochee' : ''}`} onClick={e => e.stopPropagation()}>
              <input type="checkbox" checked={coche} disabled={!onCocher} onChange={() => onCocher?.(i)} /> <span>{m[2]}</span>
            </label>
          );
        }
        return <div key={i} className="nt-ligne">{l || ' '}</div>;
      })}
      {lignes.length > max && <div className="nt-suite">…</div>}
    </div>
  );
}

export default function Notes() {
  const router = useRouter();
  const params = useSearchParams();
  const vue: Vue = params.get('vue') === 'archives' ? 'archives' : params.get('vue') === 'corbeille' ? 'corbeille' : 'notes';
  const ouverte = params.get('note');
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [affaires, setAffaires] = useState<Aff[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [toast, setToast] = useState<{ texte: string; annuler?: () => void } | null>(null);
  const [palette, setPalette] = useState<string | null>(null);
  const creations = useRef(new Map<string, Promise<string>>());

  const aller = useCallback((o: { vue?: Vue; note?: string | null }) => {
    const p = new URLSearchParams(params.toString());
    if (o.vue !== undefined) { if (o.vue === 'notes') p.delete('vue'); else p.set('vue', o.vue); p.delete('note'); }
    if (o.note !== undefined) { if (o.note) p.set('note', o.note); else p.delete('note'); }
    router.push(`/notes${p.toString() ? `?${p}` : ''}`, { scroll: false });
  }, [params, router]);

  const charger = useCallback(() => {
    appel<{ notes: Note[]; affaires: Aff[] }>('/api/notes')
      .then(d => { setNotes(d.notes); setAffaires(d.affaires); setErr(null); })
      .catch(e => setErr((e as Error).message));
  }, []);
  useEffect(() => { charger(); }, [charger]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t); }, [toast]);

  const affParId = useMemo(() => new Map(affaires.map(a => [a.id, a])), [affaires]);
  const parId = useMemo(() => new Map((notes || []).map(n => [n.id, n])), [notes]);

  // Notes racines d'affaire pas encore créées : une carte « virtuelle » par affaire en cours.
  const virtuelles: Note[] = useMemo(() => {
    if (!notes) return [];
    const avecRacine = new Set(notes.filter(n => !n.parentId && n.affaireId).map(n => n.affaireId));
    return affaires.filter(a => a.mienne && !avecRacine.has(a.id)).map(a => ({
      id: VIRT + a.id, titre: a.code, contenu: '', affaireId: a.id, parentId: null, etat: 'Active' as EtatNote,
      couleur: '', epinglee: false, corbeilleLe: null, modifieeLe: null, virtuelle: true,
    }));
  }, [notes, affaires]);
  const toutes = useMemo(() => [...(notes || []), ...virtuelles], [notes, virtuelles]);
  const noteDe = (id: string | null) => (id ? (parId.get(id) || virtuelles.find(v => v.id === id) || null) : null);

  const ancetres = (n: Note): Note[] => {
    const out: Note[] = [];
    let p = n.parentId ? parId.get(n.parentId) : undefined;
    while (p && !out.includes(p)) { out.unshift(p); p = p.parentId ? parId.get(p.parentId) : undefined; }
    return out;
  };
  const enfants = (id: string) => (notes || []).filter(n => n.parentId === id);
  const toutActif = (n: Note) => n.etat === 'Active' && ancetres(n).every(a => a.etat === 'Active');
  const titreDe = (n: Note) => {
    if (!n.parentId && n.affaireId) { const a = affParId.get(n.affaireId); return a ? a.code : n.titre || 'Affaire'; }
    return n.titre;
  };
  const sousTitreDe = (n: Note) => (!n.parentId && n.affaireId ? affParId.get(n.affaireId)?.nom || '' : '');
  const cheminTexte = (n: Note) => ancetres(n).map(titreDe).join(' › ');

  // ── Écritures (optimistes) ──
  async function assurer(id: string): Promise<string> {
    if (!id.startsWith(VIRT)) return id;
    const affaireId = id.slice(VIRT.length);
    if (!creations.current.has(id)) {
      creations.current.set(id, appel<Note>('/api/notes', { method: 'POST', body: JSON.stringify({ affaireId, titre: affParId.get(affaireId)?.code || '' }) })
        .then(n => { setNotes(l => (l ? [...l.filter(x => x.id !== n.id), n] : [n])); if (ouverte === id) aller({ note: n.id }); return n.id; }));
    }
    return creations.current.get(id)!;
  }
  async function patcher(id: string, maj: Partial<Note>) {
    try {
      const vrai = await assurer(id);
      setNotes(l => l && l.map(n => (n.id === vrai ? { ...n, ...maj, modifieeLe: new Date().toISOString() } : n)));
      const n = await appel<Note>('/api/notes', { method: 'PATCH', body: JSON.stringify({ id: vrai, ...maj }) });
      setNotes(l => l && l.map(x => (x.id === n.id ? { ...x, etat: n.etat, corbeilleLe: n.corbeilleLe } : x)));
      return vrai;
    } catch (e) { setErr(`Non enregistré : ${(e as Error).message}`); charger(); return null; }
  }
  async function creer(parentId: string | null, champs: Partial<Note>): Promise<string | null> {
    try {
      const parent = parentId ? await assurer(parentId) : null;
      const n = await appel<Note>('/api/notes', { method: 'POST', body: JSON.stringify({ parentId: parent, ...champs }) });
      setNotes(l => (l ? [...l, n] : [n]));
      return n.id;
    } catch (e) { setErr(`Non créée : ${(e as Error).message}`); return null; }
  }
  function changerEtat(n: Note, etat: EtatNote) {
    const avant = n.etat;
    const nb = enfants(n.id).length ? descendantsDe(n.id).length : 0;
    patcher(n.id, { etat });
    const qui = `« ${titreDe(n) || 'Sans titre'} »${nb ? ` et ${nb} sous-note${nb > 1 ? 's' : ''}` : ''}`;
    setToast({
      texte: etat === 'Corbeille' ? `${qui} dans la corbeille.` : etat === 'Archivée' ? `${qui} archivée${nb ? 's' : ''}.` : `${qui} restaurée${nb ? 's' : ''}.`,
      annuler: () => patcher(n.id, { etat: avant }),
    });
    if (ouverte === n.id && etat !== 'Active') aller({ note: n.parentId });
  }
  function descendantsDe(id: string): string[] {
    const out: string[] = []; const pile = [id];
    while (pile.length) { const p = pile.pop()!; for (const n of notes || []) if (n.parentId === p) { out.push(n.id); pile.push(n.id); } }
    return out;
  }
  async function supprimerDef(id: string | null) {
    const n = id ? parId.get(id) : null;
    const quoi = n ? `« ${titreDe(n) || 'Sans titre'} »${descendantsDe(n.id).length ? ` et ses ${descendantsDe(n.id).length} sous-notes` : ''}` : 'toutes les notes de la corbeille';
    if (!confirm(`Supprimer définitivement ${quoi} ? Cette action est irréversible.`)) return;
    try {
      const r = await appel<{ supprimees: string[] }>(`/api/notes?${id ? `id=${id}` : 'vider=1'}`, { method: 'DELETE' });
      const s = new Set(r.supprimees);
      setNotes(l => l && l.filter(x => !s.has(x.id)));
    } catch (e) { setErr((e as Error).message); }
  }
  function cocher(n: Note, i: number) {
    const lignes = n.contenu.split('\n');
    lignes[i] = lignes[i].replace(/^(\s*)\[( |x|X)\]/, (_m, esp: string, c: string) => `${esp}[${c.trim() ? ' ' : 'x'}]`);
    patcher(n.id, { contenu: lignes.join('\n') });
  }

  // ── Listes affichées ──
  const tri = (a: Note, b: Note) => Number(b.epinglee) - Number(a.epinglee)
    || Number(!!a.virtuelle) - Number(!!b.virtuelle)
    || (b.modifieeLe || '').localeCompare(a.modifieeLe || '')
    || titreDe(a).localeCompare(titreDe(b), 'fr');
  const n0 = sansAccent(q.trim());
  const correspond = (n: Note) => !n0 || sansAccent(`${titreDe(n)} ${sousTitreDe(n)} ${n.contenu}`).includes(n0);
  const courante = vue === 'notes' ? noteDe(ouverte) : null;

  let cartes: Note[] = [];
  if (vue === 'corbeille') cartes = (notes || []).filter(n => n.etat === 'Corbeille' && !ancetres(n).some(a => a.etat === 'Corbeille'));
  else if (vue === 'archives') cartes = (notes || []).filter(n => n.etat === 'Archivée' && ancetres(n).every(a => a.etat === 'Active'));
  else if (n0) cartes = toutes.filter(n => (n.virtuelle || toutActif(n)) && n.id !== courante?.id);
  else if (courante) cartes = enfants(courante.id).filter(n => n.etat === 'Active');
  else cartes = toutes.filter(n => !n.parentId && (n.virtuelle || n.etat === 'Active'));
  // Dans une note ouverte, les sous-notes s'affichent en arborescence dans la bulle (plus de mosaïque).
  const enArbo = vue === 'notes' && !!courante && !n0;
  const descendantsActifs = (id: string): number => enfants(id).filter(x => x.etat === 'Active').reduce((s, x) => s + 1 + descendantsActifs(x.id), 0);

  cartes = enArbo ? [] : cartes.filter(correspond).sort(tri);
  const epinglees = vue === 'notes' && !n0 ? cartes.filter(n => n.epinglee) : [];
  const autres = vue === 'notes' && !n0 ? cartes.filter(n => !n.epinglee) : cartes;
  const nbArchives = (notes || []).filter(n => n.etat === 'Archivée').length;
  const nbCorbeille = (notes || []).filter(n => n.etat === 'Corbeille').length;

  const carte = (n: Note) => {
    const nbEnfants = n.virtuelle ? 0 : enfants(n.id).filter(x => x.etat === 'Active').length;
    const chemin = (vue !== 'notes' || n0) ? cheminTexte(n) : '';
    return (
      <article key={n.id} className={`nt-carte ${n.virtuelle ? 'virtuelle' : ''}`} style={{ background: fondDe(n.couleur) }}
        onClick={() => vue !== 'corbeille' && aller({ note: n.id })} tabIndex={0}
        onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget && vue !== 'corbeille') aller({ note: n.id }); }}>
        {chemin && <div className="nt-chemin">{chemin}</div>}
        <div className="nt-titre">
          {!n.parentId && n.affaireId && <span className="nt-code">{titreDe(n)}</span>}
          {(n.parentId || !n.affaireId) && (titreDe(n) || <span className="nt-sans">Sans titre</span>)}
          {n.epinglee && vue === 'notes' && <span className="nt-epingle-ic" title="Épinglée"><Ic d={P.epingle} taille={14} /></span>}
        </div>
        {sousTitreDe(n) && <div className="nt-soustitre">{sousTitreDe(n)}</div>}
        {n.contenu ? <Apercu contenu={n.contenu} onCocher={vue === 'notes' ? i => cocher(n, i) : undefined} />
          : n.virtuelle ? <div className="nt-vide">Note de l&apos;affaire, vide pour l&apos;instant</div> : null}
        <div className="nt-pied">
          {nbEnfants > 0 && <span className="nt-badge"><Ic d={P.sousnotes} taille={13} /> {nbEnfants} sous-note{nbEnfants > 1 ? 's' : ''}</span>}
          {vue === 'corbeille' && n.corbeilleLe && <span className="nt-date">Supprimée le {quand(n.corbeilleLe)}</span>}
          {vue !== 'corbeille' && n.modifieeLe && <span className="nt-date">{quand(n.modifieeLe)}</span>}
        </div>
        <div className="nt-actions" onClick={e => e.stopPropagation()}>
          {vue === 'notes' && <>
            <button title={n.epinglee ? 'Désépingler' : 'Épingler'} aria-label={n.epinglee ? 'Désépingler' : 'Épingler'} className={n.epinglee ? 'on' : ''} onClick={() => patcher(n.id, { epinglee: !n.epinglee })}><Ic d={P.epingle} /></button>
            <div className="nt-pal-zone">
              <button title="Couleur" aria-label="Couleur" onClick={() => setPalette(p => (p === n.id ? null : n.id))}><Ic d={P.palette} /></button>
              {palette === n.id && <Palette actuelle={n.couleur} onChoisir={c => { setPalette(null); patcher(n.id, { couleur: c }); }} />}
            </div>
            {!n.virtuelle && <button title="Archiver" aria-label="Archiver" onClick={() => changerEtat(n, 'Archivée')}><Ic d={P.archive} /></button>}
            {!n.virtuelle && <button title="Mettre à la corbeille" aria-label="Mettre à la corbeille" onClick={() => changerEtat(n, 'Corbeille')}><Ic d={P.corbeille} /></button>}
          </>}
          {vue === 'archives' && <>
            <button title="Désarchiver" aria-label="Désarchiver" onClick={() => changerEtat(n, 'Active')}><Ic d={P.desarchive} /></button>
            <button title="Mettre à la corbeille" aria-label="Mettre à la corbeille" onClick={() => changerEtat(n, 'Corbeille')}><Ic d={P.corbeille} /></button>
          </>}
          {vue === 'corbeille' && <>
            <button title="Restaurer" aria-label="Restaurer" onClick={() => changerEtat(n, 'Active')}><Ic d={P.restaurer} /></button>
            <button title="Supprimer définitivement" aria-label="Supprimer définitivement" className="danger" onClick={() => supprimerDef(n.id)}><Ic d={P.corbeille} /></button>
          </>}
        </div>
      </article>
    );
  };

  return (
    <div className="mes-notes">
      <div className="nt-tete">
        <h1>Mes notes</h1>
        <input className="recherche nt-recherche" value={q} onChange={e => setQ(e.target.value)} placeholder="Rechercher dans mes notes…" />
      </div>
      <div className="onglets nt-onglets">
        <button className={vue === 'notes' ? 'actif' : ''} onClick={() => aller({ vue: 'notes' })}>Notes</button>
        <button className={vue === 'archives' ? 'actif' : ''} onClick={() => aller({ vue: 'archives' })}><Ic d={P.archive} taille={15} /> Archives {nbArchives > 0 && <span className="ma-compte">{nbArchives}</span>}</button>
        <button className={vue === 'corbeille' ? 'actif' : ''} onClick={() => aller({ vue: 'corbeille' })}><Ic d={P.corbeille} taille={15} /> Corbeille {nbCorbeille > 0 && <span className="ma-compte">{nbCorbeille}</span>}</button>
      </div>
      {err && <div className="bandeau err">{err} <button className="lien" onClick={() => setErr(null)}>fermer</button></div>}
      {!notes && !err && <div className="chargement">Chargement…</div>}

      {notes && vue === 'notes' && courante && !n0 && (
        <>
          <nav className="nt-fil" aria-label="Fil d'Ariane">
            <button className="lien" onClick={() => aller({ note: null })}>Mes notes</button>
            {ancetres(courante).map(a => <span key={a.id}> › <button className="lien" onClick={() => aller({ note: a.id })}>{titreDe(a) || 'Sans titre'}</button></span>)}
            <span> › <strong>{titreDe(courante) || 'Sans titre'}</strong></span>
          </nav>
          <Editeur key={courante.id} note={courante} titreFixe={!courante.parentId && !!courante.affaireId} sousTitre={sousTitreDe(courante)}
            onChanger={maj => patcher(courante.id, maj)}
            onRetour={() => aller({ note: courante.parentId })}
            arbo={
              <div className="nt-arbo">
                <div className="nt-arbo-titre">Sous-notes {descendantsActifs(courante.id) > 0 && <span className="ma-compte">{descendantsActifs(courante.id)}</span>}</div>
                {courante.virtuelle || !enfants(courante.id).some(x => x.etat === 'Active')
                  ? <div className="nt-arbo-vide">Pas encore de sous-note : ajoute un sujet ci-dessous.</div>
                  : <Arbo tous={notes || []} parentId={courante.id} profondeur={0} onOuvrir={id => aller({ note: id })} onCreer={(p, titre) => creer(p, { titre })} />}
                <AjoutLigne libelle="Ajouter une sous-note…" onAjouter={t => creer(courante.id, { titre: t })} />
              </div>
            }
            actions={!courante.virtuelle ? <>
              <button title={courante.epinglee ? 'Désépingler' : 'Épingler'} aria-label={courante.epinglee ? 'Désépingler' : 'Épingler'} className={courante.epinglee ? 'on' : ''} onClick={() => patcher(courante.id, { epinglee: !courante.epinglee })}><Ic d={P.epingle} /></button>
              <div className="nt-pal-zone">
                <button title="Couleur" aria-label="Couleur" onClick={() => setPalette(p => (p === 'editeur' ? null : 'editeur'))}><Ic d={P.palette} /></button>
                {palette === 'editeur' && <Palette actuelle={courante.couleur} onChoisir={c => { setPalette(null); patcher(courante.id, { couleur: c }); }} />}
              </div>
              <button title="Archiver" aria-label="Archiver" onClick={() => changerEtat(courante, 'Archivée')}><Ic d={P.archive} /></button>
              <button title="Mettre à la corbeille" aria-label="Mettre à la corbeille" onClick={() => changerEtat(courante, 'Corbeille')}><Ic d={P.corbeille} /></button>
            </> : null} />
        </>
      )}

      {notes && vue === 'notes' && !courante && !n0 && (
        <NouvelleNote libelle="Créer une note libre…" onCreer={c => creer(null, c)} />
      )}

      {notes && vue === 'corbeille' && (
        <div className="nt-info">Les notes de la corbeille sont supprimées définitivement au bout de 30 jours.
          {nbCorbeille > 0 && <button className="lien danger" onClick={() => supprimerDef(null)}>Vider la corbeille</button>}</div>
      )}

      {notes && epinglees.length > 0 && <><h3 className="nt-groupe">Épinglées</h3><div className="nt-mosaique">{epinglees.map(carte)}</div></>}
      {notes && epinglees.length > 0 && autres.length > 0 && <h3 className="nt-groupe">Autres</h3>}
      {notes && autres.length > 0 && <div className="nt-mosaique">{autres.map(carte)}</div>}
      {notes && !cartes.length && !enArbo && (
        <div className="nt-rien">
          {n0 ? 'Aucune note ne correspond.' : vue === 'archives' ? 'Aucune note archivée.' : vue === 'corbeille' ? 'La corbeille est vide.' : courante ? 'Pas encore de sous-note : ajoute un sujet ci-dessus.' : 'Aucune note.'}
        </div>
      )}

      {toast && (
        <div className="nt-toast" role="status">
          <span>{toast.texte}</span>
          {toast.annuler && <button className="lien" onClick={() => { toast.annuler?.(); setToast(null); }}>Annuler</button>}
        </div>
      )}
    </div>
  );
}

function Palette({ actuelle, onChoisir }: { actuelle: string; onChoisir: (c: string) => void }) {
  return (
    <div className="nt-palette" role="listbox" aria-label="Couleur de la note">
      {COULEURS.map(c => (
        <button key={c.nom || 'defaut'} title={c.libelle} aria-label={c.libelle} aria-selected={actuelle === c.nom} className={actuelle === c.nom ? 'choisie' : ''}
          style={{ background: c.fond }} onClick={() => onChoisir(c.nom)} />
      ))}
    </div>
  );
}

// Éditeur de la note ouverte : enregistrement automatique 0,7 s après la frappe.
function Editeur({ note, titreFixe, sousTitre, onChanger, onRetour, actions, arbo }: {
  note: Note; titreFixe: boolean; sousTitre: string;
  onChanger: (maj: Partial<Note>) => void; onRetour: () => void; actions: React.ReactNode; arbo?: React.ReactNode;
}) {
  const [titre, setTitre] = useState(note.titre);
  const [contenu, setContenu] = useState(note.contenu);
  const [etat, setEtat] = useState<'ok' | 'attente'>('ok');
  const minuterie = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zone = useRef<HTMLTextAreaElement>(null);
  const maj = useRef<Partial<Note>>({});

  const planifier = (champs: Partial<Note>) => {
    maj.current = { ...maj.current, ...champs };
    setEtat('attente');
    if (minuterie.current) clearTimeout(minuterie.current);
    minuterie.current = setTimeout(() => { onChanger(maj.current); maj.current = {}; setEtat('ok'); }, 700);
  };
  // Enregistre ce qui reste en attente quand on quitte la note.
  useEffect(() => () => { if (minuterie.current) { clearTimeout(minuterie.current); if (Object.keys(maj.current).length) onChanger(maj.current); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const z = zone.current; if (z) { z.style.height = 'auto'; z.style.height = `${Math.max(160, z.scrollHeight)}px`; } }, [contenu]);

  function caseACocher() {
    const z = zone.current; if (!z) return;
    const debut = z.value.lastIndexOf('\n', z.selectionStart - 1) + 1;
    const ligne = z.value.slice(debut).split('\n')[0];
    const nouveau = /^\s*\[( |x|X)\]\s?/.test(ligne)
      ? z.value.slice(0, debut) + ligne.replace(/^\s*\[( |x|X)\]\s?/, '') + z.value.slice(debut + ligne.length)
      : z.value.slice(0, debut) + '[ ] ' + z.value.slice(debut);
    setContenu(nouveau); planifier({ contenu: nouveau });
    requestAnimationFrame(() => z.focus());
  }
  // Entrée sur une ligne de case à cocher : la ligne suivante en est une aussi.
  function clavier(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter' || e.shiftKey) return;
    const z = e.currentTarget;
    const debut = z.value.lastIndexOf('\n', z.selectionStart - 1) + 1;
    const ligne = z.value.slice(debut, z.selectionStart);
    const m = ligne.match(/^(\s*)\[( |x|X)\]\s?(.*)$/);
    if (!m) return;
    e.preventDefault();
    const nouveau = m[3] === ''
      ? z.value.slice(0, debut) + z.value.slice(z.selectionStart) // case vide : on sort de la liste
      : z.value.slice(0, z.selectionStart) + `\n${m[1]}[ ] ` + z.value.slice(z.selectionEnd);
    const curseur = m[3] === '' ? debut : z.selectionStart + m[1].length + 5;
    setContenu(nouveau); planifier({ contenu: nouveau });
    requestAnimationFrame(() => { z.selectionStart = z.selectionEnd = curseur; });
  }

  return (
    <section className="nt-editeur" style={{ background: fondDe(note.couleur) }}>
      <div className="nt-ed-tete">
        <button className="nt-retour" title="Retour" aria-label="Retour" onClick={onRetour}><Ic d={P.retour} /></button>
        {titreFixe
          ? <div className="nt-ed-titre fixe"><span className="nt-code">{note.titre}</span>{sousTitre && <small>{sousTitre}</small>}</div>
          : <input className="nt-ed-titre" value={titre} placeholder="Titre" onChange={e => { setTitre(e.target.value); planifier({ titre: e.target.value }); }} />}
        <span className={`nt-sauve ${etat}`}>{etat === 'attente' ? 'Enregistrement…' : 'Enregistré'}</span>
      </div>
      <textarea ref={zone} className="nt-ed-contenu" value={contenu} placeholder="Prendre une note… (« [ ] » pour une case à cocher)"
        onChange={e => { setContenu(e.target.value); planifier({ contenu: e.target.value }); }} onKeyDown={clavier} autoFocus={!titreFixe && !note.titre} />
      {arbo}
      <div className="nt-ed-pied">
        <button title="Case à cocher" aria-label="Case à cocher" onClick={caseACocher}><Ic d={P.liste} /></button>
        {actions}
      </div>
    </section>
  );
}

// Zone « Prendre une note… » façon Keep : se déplie au clic, crée à la fermeture.
function NouvelleNote({ libelle, onCreer }: { libelle: string; onCreer: (c: Partial<Note>) => Promise<string | null> }) {
  const [ouvert, setOuvert] = useState(false);
  const [titre, setTitre] = useState('');
  const [contenu, setContenu] = useState('');
  const [couleur, setCouleur] = useState('');
  const [pal, setPal] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const fermer = useCallback(async () => {
    if (titre.trim() || contenu.trim()) await onCreer({ titre: titre.trim(), contenu, couleur });
    setTitre(''); setContenu(''); setCouleur(''); setOuvert(false); setPal(false);
  }, [titre, contenu, couleur, onCreer]);
  useEffect(() => {
    if (!ouvert) return;
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) fermer(); };
    document.addEventListener('mousedown', f);
    return () => document.removeEventListener('mousedown', f);
  }, [ouvert, fermer]);
  if (!ouvert) return <button className="nt-nouvelle ferme" onClick={() => setOuvert(true)}><Ic d={P.plus} /> {libelle}</button>;
  return (
    <div className="nt-nouvelle" ref={ref} style={{ background: fondDe(couleur) }}>
      <input autoFocus className="nt-ed-titre" value={titre} placeholder="Titre" onChange={e => setTitre(e.target.value)} />
      <textarea className="nt-ed-contenu court" value={contenu} placeholder="Prendre une note…" onChange={e => setContenu(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') fermer(); }} />
      <div className="nt-ed-pied">
        <button title="Case à cocher" aria-label="Case à cocher" onClick={() => setContenu(c => (c && !c.endsWith('\n') ? `${c}\n[ ] ` : `${c}[ ] `))}><Ic d={P.liste} /></button>
        <div className="nt-pal-zone">
          <button title="Couleur" aria-label="Couleur" onClick={() => setPal(p => !p)}><Ic d={P.palette} /></button>
          {pal && <Palette actuelle={couleur} onChoisir={c => { setCouleur(c); setPal(false); }} />}
        </div>
        <button className="btn btn-sec btn-sm nt-fermer" onClick={fermer}>Fermer</button>
      </div>
    </div>
  );
}

// ── Arborescence des sous-notes, dans la bulle de la note ouverte ──
// Chevron pour déplier, clic pour ouvrir, « + » au survol pour ajouter une
// sous-note à cet endroit. Composants au niveau du module : l'état déplié
// est conservé pendant la frappe et les enregistrements.
type PropsArbo = { tous: Note[]; parentId: string; profondeur: number; onOuvrir: (id: string) => void; onCreer: (parentId: string, titre: string) => Promise<string | null> };
const triArbo = (a: Note, b: Note) => Number(b.epinglee) - Number(a.epinglee) || (b.modifieeLe || '').localeCompare(a.modifieeLe || '');
const actives = (tous: Note[], id: string) => tous.filter(n => n.parentId === id && n.etat === 'Active');

function Arbo(p: PropsArbo) {
  const liste = actives(p.tous, p.parentId).sort(triArbo);
  if (!liste.length) return null;
  return <ul className="nt-arbre" role={p.profondeur ? 'group' : 'tree'}>{liste.map(n => <Branche key={n.id} {...p} n={n} />)}</ul>;
}

function Branche({ n, ...p }: PropsArbo & { n: Note }) {
  const nb = actives(p.tous, n.id).length;
  const [ouvert, setOuvert] = useState(p.profondeur < 1);
  const [ajout, setAjout] = useState(false);
  const apercu = n.contenu.split('\n').find(l => l.trim())?.replace(/^\s*\[( |x|X)\]\s?/, '') || '';
  return (
    <li role="treeitem" aria-expanded={nb ? ouvert : undefined}>
      <div className="nt-noeud" style={{ paddingLeft: p.profondeur * 20 }}>
        <button className={`nt-chevron ${nb ? '' : 'vide'} ${ouvert ? 'ouvert' : ''}`} aria-label={ouvert ? 'Replier' : 'Déplier'} disabled={!nb} onClick={() => setOuvert(o => !o)}>›</button>
        <span className="nt-pastille" style={{ background: n.couleur ? fondDe(n.couleur) : '#E5E7EB' }} />
        <button className="nt-noeud-lien" onClick={() => p.onOuvrir(n.id)}>
          <span className="nt-noeud-titre">{n.titre || <em>Sans titre</em>}</span>
          {apercu && <span className="nt-noeud-apercu">{apercu}</span>}
        </button>
        {n.epinglee && <span className="nt-epingle-ic"><Ic d={P.epingle} taille={13} /></span>}
        {nb > 0 && <span className="nt-noeud-nb">{nb}</span>}
        <button className="nt-noeud-plus" title="Ajouter une sous-note ici" aria-label="Ajouter une sous-note ici" onClick={() => { setAjout(true); setOuvert(true); }}><Ic d={P.plus} taille={15} /></button>
      </div>
      {ajout && (
        <div style={{ paddingLeft: (p.profondeur + 1) * 20 + 26 }}>
          <AjoutLigne libelle="Titre de la sous-note…" auto onAjouter={t => p.onCreer(n.id, t)} onFermer={() => setAjout(false)} />
        </div>
      )}
      {ouvert && <Arbo {...p} parentId={n.id} profondeur={p.profondeur + 1} />}
    </li>
  );
}

// Ligne « + Ajouter une sous-note… » : Entrée crée (la ligne reste ouverte
// pour enchaîner), Échap ou clic ailleurs sur une ligne vide ferme.
function AjoutLigne({ libelle, onAjouter, onFermer, auto }: { libelle: string; onAjouter: (titre: string) => Promise<string | null>; onFermer?: () => void; auto?: boolean }) {
  const [actif, setActif] = useState(!!auto);
  const [titre, setTitre] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const fermer = () => { setTitre(''); setActif(false); onFermer?.(); };
  if (!actif) return <button className="nt-ajout-ligne" onClick={() => setActif(true)}><Ic d={P.plus} taille={15} /> {libelle}</button>;
  return (
    <div className="nt-ajout-ligne actif">
      <Ic d={P.plus} taille={15} />
      <input autoFocus value={titre} placeholder={libelle} disabled={envoi}
        onChange={e => setTitre(e.target.value)}
        onBlur={() => { if (!titre.trim() && !envoi) fermer(); }}
        onKeyDown={async e => {
          if (e.key === 'Escape') fermer();
          if (e.key === 'Enter' && titre.trim()) { setEnvoi(true); await onAjouter(titre.trim()); setEnvoi(false); setTitre(''); }
        }} />
      <span className="nt-ajout-aide">Entrée pour ajouter</span>
    </div>
  );
}
