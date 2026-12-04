// Vue Admin du mois d'un collaborateur : même écran que le User, en mode
// relecture / correction / validation, avec passage au collaborateur suivant
// (filtres de la Validation mensuelle conservés).
import { Suspense } from 'react';
import Saisie from '@/components/Saisie';
import CollabSuivant, { RetourValidation } from '@/components/CollabSuivant';

export default async function PageCollaborateur({ searchParams }: { searchParams: Promise<{ prenom?: string }> }) {
  const { prenom } = await searchParams;
  if (!prenom) return <p>Collaborateur non précisé.</p>;
  return (
    <Suspense fallback={<div className="chargement">Chargement…</div>}>
      <p className="retour"><RetourValidation /></p>
      <Saisie key={prenom} prenom={prenom} suivant={<CollabSuivant prenom={prenom} />} />
    </Suspense>
  );
}
