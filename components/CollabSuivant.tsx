'use client';
// Vue Admin du mois d'un collaborateur : lien de retour vers la validation
// (filtres conservés) et bouton « collaborateur suivant », qui suit l'ordre
// et les filtres (pôle, statut) de la Validation mensuelle.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { LigneValidation } from '@/lib/types';
import { aujourdhuiParis } from '@/lib/dates';

export function filtrerLignes(lignes: LigneValidation[], pole: string, statut: string): LigneValidation[] {
  return lignes.filter(l => (!statut || l.statut === statut) && (!pole || (pole === '-' ? !l.pole : l.pole === pole)));
}

// Paramètres de filtre à reporter dans les liens (pôle, statut).
export function qFiltres(pole: string, statut: string): string {
  return `${pole ? `&pole=${encodeURIComponent(pole)}` : ''}${statut ? `&statut=${encodeURIComponent(statut)}` : ''}`;
}

export function RetourValidation() {
  const p = useSearchParams();
  const ym = p.get('ym') || '';
  const q = `${ym ? `&ym=${ym}` : ''}${qFiltres(p.get('pole') || '', p.get('statut') || '')}`;
  return <Link href={`/admin/validation${q ? `?${q.slice(1)}` : ''}`}>← Validation mensuelle</Link>;
}

export default function CollabSuivant({ prenom }: { prenom: string }) {
  const p = useSearchParams();
  const ym = p.get('ym') && /^\d{4}-\d{2}$/.test(p.get('ym')!) ? p.get('ym')! : aujourdhuiParis().slice(0, 7);
  const pole = p.get('pole') || '';
  const statut = p.get('statut') || '';
  const [lignes, setLignes] = useState<LigneValidation[] | null>(null);

  useEffect(() => {
    let vivant = true;
    fetch(`/api/admin/validation?ym=${ym}`).then(r => r.ok ? r.json() : null).then(d => { if (vivant && d) setLignes(d.lignes); }).catch(() => {});
    return () => { vivant = false; };
  }, [ym]);

  if (!lignes) return null;
  const filtrees = filtrerLignes(lignes, pole, statut);
  // Suivant = premier collaborateur filtré placé après celui-ci dans la liste
  // complète (marche aussi si celui-ci ne correspond plus au filtre).
  const ici = lignes.findIndex(l => l.prenom === prenom);
  const suivant = filtrees.find(l => lignes.indexOf(l) > ici) || null;
  const rang = filtrees.findIndex(l => l.prenom === prenom);
  const filtre = [pole && (pole === '-' ? 'sans pôle' : pole), statut].filter(Boolean).join(' · ');
  if (!suivant) return <span className="collab-suivant fin" title={filtre ? `Filtre : ${filtre}` : undefined}>Dernier{filtre ? ` (${filtre})` : ''}</span>;
  return (
    <Link className="collab-suivant" href={`/admin/collaborateur?prenom=${encodeURIComponent(suivant.prenom)}&ym=${ym}${qFiltres(pole, statut)}`}
      title={`Collaborateur suivant${filtre ? ` (filtre : ${filtre})` : ''}`}>
      {rang >= 0 && <span className="collab-rang">{rang + 1}/{filtrees.length}</span>}
      Suivant : {suivant.prenom} ›
    </Link>
  );
}
