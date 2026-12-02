import { redirect } from 'next/navigation';
import { utilisateurCourant } from '@/lib/auth';
import { aUneFiche } from '@/lib/referentiels';

// Accueil : la saisie ; un compte Admin sans fiche Collaborateur (compte de
// gestion) arrive directement sur la validation mensuelle.
export default async function Accueil() {
  const u = await utilisateurCourant();
  if (u?.role === 'admin' && !(await aUneFiche(u))) redirect('/admin/validation');
  redirect('/saisie');
}
