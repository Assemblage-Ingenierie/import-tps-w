'use client';
// Validation mensuelle (Admin) : collaborateurs × statut du mois.
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { LigneValidation, Statut } from '@/lib/types';
import { aujourdhuiParis, moisDecale, frMois } from '@/lib/dates';
import { filtrerLignes, qFiltres } from '@/components/CollabSuivant';
import FiltreBulles from '@/components/FiltreBulles';
import { teinte } from '@/lib/options-affaire';

const nb = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',');
const CLASSE: Record<Statut, string> = { 'A compléter': 'brouillon', 'En attente de validation': 'attente', 'Validée': 'valide', 'Refusée': 'refuse' };

function Validation() {
  const router = useRouter();
  const params = useSearchParams();
  const ym = params.get('ym') || moisDecale(aujourdhuiParis().slice(0, 7), 0);
  const [lignes, setLignes] = useState<LigneValidation[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Filtres dans l'URL : conservés à l'ouverture d'un collaborateur, pour le
  // bouton « Suivant » et le retour.
  const filtre = (params.get('statut') || '') as Statut | '';
  const pole = params.get('pole') || '';
  const q = qFiltres(pole, filtre);
  const changer = (cle: 'statut' | 'pole', v: string) => {
    const n = new URLSearchParams(params.toString());
    if (v) n.set(cle, v); else n.delete(cle);
    router.replace(`?${n.toString()}`);
  };
  const [enCours, setEnCours] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());

  async function charger() {
    setLignes(null); setErr(null); setSel(new Set());
    try {
      const r = await fetch(`/api/admin/validation?ym=${ym}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.erreur);
      setLignes(d.lignes);
    } catch (e) { setErr((e as Error).message); }
  }
  useEffect(() => { charger(); }, [ym]); // eslint-disable-line react-hooks/exhaustive-deps

  async function validerSelection() {
    setEnCours(true); setErr(null);
    const r = await fetch('/api/admin/validation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ym, prenoms: [...sel].filter(p => visibles.some(l => l.prenom === p)) }) });
    if (!r.ok) { const d = await r.json().catch(() => ({})); setErr(d.erreur || `Erreur ${r.status}`); }
    setEnCours(false); charger();
  }

  const visibles = filtrerLignes(lignes || [], pole, filtre);
  const poles = [...new Set((lignes || []).map(l => l.pole).filter(Boolean))].sort();
  return (
    <div>
      <h1>Validation mensuelle</h1>
      <div className="barre-mois">
        <button className="fleche" aria-label="Mois précédent" onClick={() => router.replace(`?ym=${moisDecale(ym, -1)}${q}`)}>‹</button>
        <button className="fleche" aria-label="Mois suivant" onClick={() => router.replace(`?ym=${moisDecale(ym, 1)}${q}`)}>›</button>
        <h2>{frMois(ym).replace(/^./, x => x.toUpperCase())}</h2>
        <span className="espace" />
        <FiltreBulles libelle="Filtrer par pôle" tous="Tous les pôles" valeur={pole} onChange={v => changer('pole', v)}
          options={[...poles.map(p => ({ valeur: p, libelle: p, style: teinte('POLES', p) })), ...((lignes || []).some(l => !l.pole) ? [{ valeur: '-', libelle: 'Sans pôle' }] : [])]} />
        <FiltreBulles libelle="Filtrer par statut" tous="Tous les statuts" valeur={filtre} onChange={v => changer('statut', v)}
          options={(Object.keys(CLASSE) as Statut[]).map(s => ({ valeur: s, libelle: s, classe: `statut ${CLASSE[s]}` }))} />
        <button className="btn btn-pri" disabled={!sel.size || enCours} onClick={validerSelection}>Valider la sélection ({sel.size})</button>
      </div>
      {err && <div className="bandeau err">{err}</div>}
      {!lignes && !err && <div className="chargement">Chargement…</div>}
      {lignes && (
        <div className="tableau-wrap">
          <table className="tableau">
            <thead><tr>
              <th></th><th>Collaborateur</th><th>Statut</th><th className="num">Complétude</th>
              <th className="num" title="Créneaux où du temps a été saisi sur une absence Payfit (confirmés par le collaborateur)">Saisie sur absence</th>
              <th className="num" title="Saisies sur une affaire clôturée">Affaires clôturées</th>
              <th className="num" title="Saisies un jour non ouvré confirmées">Jours non ouvrés</th><th>Commentaires</th>
            </tr></thead>
            <tbody>
              {visibles.map(l => (
                <tr key={l.cle}>
                  <td>{l.statut === 'En attente de validation' && (
                    <input type="checkbox" checked={sel.has(l.prenom)} onChange={() => setSel(s => { const n = new Set(s); if (n.has(l.prenom)) n.delete(l.prenom); else n.add(l.prenom); return n; })} />
                  )}</td>
                  <td className="nom"><Link className="nom-lien" href={`/admin/collaborateur?prenom=${encodeURIComponent(l.prenom)}&ym=${ym}${q}`} title="Ouvrir le mois">{l.prenom} {l.nom}</Link>{!l.email && <span className="discret" title="Champ Email vide dans la fiche Collaborateur"> · email ?</span>}</td>
                  <td><span className={`statut ${CLASSE[l.statut]}`}>{l.statut}</span>{l.soumisLe && <small className="discret"> {l.statut === 'A compléter' ? 'modifié après envoi du ' : ''}{new Date(l.soumisLe).toLocaleDateString('fr-FR')}</small>}</td>
                  <td className={`num ${l.couverts < l.attendus ? 'alerte' : ''}`}>{nb(l.couverts / 2)} / {nb(l.attendus / 2)} j</td>
                  <td className={`num ${l.conflits ? 'alerte' : ''}`}>{l.conflits || '—'}</td>
                  <td className={`num ${l.clotureesMaintenues ? 'alerte' : ''}`}>{l.clotureesMaintenues || '—'}</td>
                  <td className="num">{l.nonOuvresConfirmes || '—'}</td>
                  <td className="comm-cell">{l.dernierCommentaire ? (
                    <Link href={`/admin/collaborateur?prenom=${encodeURIComponent(l.prenom)}&ym=${ym}${q}&commentaires=1`} title={`${l.dernierCommentaire.auteurNom} : ${l.dernierCommentaire.texte}`}>
                      <span className="comm-nb">💬 {l.commentaires}</span> <span className="comm-extrait">{l.dernierCommentaire.auteurNom.split(' ')[0]} : {l.dernierCommentaire.texte}</span>
                    </Link>
                  ) : <span className="discret">—</span>}</td>
                </tr>
              ))}
              {!visibles.length && <tr><td colSpan={8} className="discret">Aucun collaborateur.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function PageValidation() {
  return <Suspense fallback={<div className="chargement">Chargement…</div>}><Validation /></Suspense>;
}
