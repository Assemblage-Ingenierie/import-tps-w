'use client';
import { useEffect, useState } from 'react';

const QUOTA = 100000;

export default function PageParametres() {
  const [d, setD] = useState<{ balanceVisibleUsers: boolean; facturationVisibleUsers: boolean; admins: string[]; env: string; appels: { mois: string; total: number; jours: Record<string, number> }[] | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    fetch('/api/admin/parametres').then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.erreur); setD(j); }).catch(e => setErr(e.message));
  }, []);

  async function basculer(cle: 'balanceVisibleUsers' | 'facturationVisibleUsers', v: boolean) {
    setEnCours(true); setErr(null);
    try {
      const r = await fetch('/api/admin/parametres', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [cle]: v }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.erreur);
      setD(x => (x ? { ...x, [cle]: j[cle] } : x));
    } catch (e) { setErr((e as Error).message); } finally { setEnCours(false); }
  }

  return (
    <div>
      <h1>Paramètres</h1>
      {err && <div className="bandeau err">{err}</div>}
      {!d && !err && <div className="chargement">Chargement…</div>}
      {d && <>
        <div className="carte">
          <label className="interrupteur">
            <input type="checkbox" checked={d.balanceVisibleUsers} disabled={enCours} onChange={e => basculer('balanceVisibleUsers', e.target.checked)} />
            <span><strong>Balance visible par les Users</strong><br />
              <small>Désactivé par défaut. Tant qu&apos;il est désactivé, aucune donnée de balance n&apos;est envoyée au navigateur d&apos;un User. Activé, chaque User voit la balance de ses affaires dans « Mes affaires ».</small></span>
          </label>
        </div>
        <div className="carte">
          <label className="interrupteur">
            <input type="checkbox" checked={d.facturationVisibleUsers} disabled={enCours} onChange={e => basculer('facturationVisibleUsers', e.target.checked)} />
            <span><strong>% de facturation visible par les Users</strong><br />
              <small>Désactivé par défaut. Activé, chaque User voit dans « Mes affaires en cours » le pourcentage facturé de ses affaires (formule Airtable « % Facturé »). Les Admins le voient toujours.</small></span>
          </label>
        </div>
        <div className="carte">
          <strong>Administrateurs</strong>
          <p className="discret">Définis par la variable d&apos;environnement Vercel <code>ADMIN_EMAILS</code>. Tout autre compte @assemblage.net a le rôle User.</p>
          <ul>{d.admins.map(a => <li key={a}>{a}</li>)}</ul>
        </div>
        <div className="carte">
          <strong>Appels API Airtable</strong>
          <p className="discret">Requêtes envoyées par Carnet à Airtable (preview comprise), comptées depuis le 3 décembre 2026. Quota du plan Team : {QUOTA.toLocaleString('fr-FR')} appels par mois pour tout l&apos;espace, autres outils compris. Compte approximatif, à quelques appels près.</p>
          {!d.appels ? <p className="discret">Compteur indisponible.</p>
            : !d.appels.length ? <p className="discret">Pas encore d&apos;appel compté.</p>
            : <table className="tableau tableau-appels">
                <thead><tr><th>Mois</th><th className="num">Appels</th><th className="num">Moyenne / jour</th><th className="num">Part du quota</th></tr></thead>
                <tbody>{d.appels.map(a => {
                  const nj = Object.keys(a.jours).length || 1;
                  return <tr key={a.mois}>
                    <td>{new Date(a.mois + '-01T12:00:00').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</td>
                    <td className="num">{a.total.toLocaleString('fr-FR')}</td>
                    <td className="num">{Math.round(a.total / nj).toLocaleString('fr-FR')}</td>
                    <td className="num">{(100 * a.total / QUOTA).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</td>
                  </tr>;
                })}</tbody>
              </table>}
        </div>
        <div className="carte">
          <strong>Environnement</strong>
          <p className="discret">{d.env === 'production' ? 'Production : les saisies sont écrites dans « Temps W ».' : 'Test : les saisies sont écrites dans « Temps W TEST ». Bascule par la variable TPSW_ENV=production.'}</p>
        </div>
      </>}
    </div>
  );
}
