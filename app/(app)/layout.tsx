import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { utilisateurCourant } from '@/lib/auth';
import { envCourant } from '@/lib/config';
import { aUneFiche } from '@/lib/referentiels';
import Entete from '@/components/Entete';
import Inspecteur from '@/components/Inspecteur';
import ProposerInstallation from '@/components/ProposerInstallation';
import GardeSession from '@/components/GardeSession';

export default async function LayoutApp({ children }: { children: React.ReactNode }) {
  const u = await utilisateurCourant();
  if (!u) redirect('/login');
  const perso = u.role !== 'admin' || await aUneFiche(u);
  return (
    <div className="app">
      <Suspense fallback={<aside className="lateral" />}>
        <Entete nom={u.nom || u.email} email={u.email} admin={u.role === 'admin'} peutBasculer={u.estAdmin && perso} perso={perso} test={envCourant() === 'test'} />
      </Suspense>
      <div className="app-contenu">
        <main className="page">{children}</main>
      </div>
      {u.estAdmin && <Inspecteur />}
      <ProposerInstallation />
      <GardeSession />
    </div>
  );
}
