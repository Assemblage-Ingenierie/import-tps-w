'use client';
// Garde de session : si la connexion a expiré (onglet resté ouvert plusieurs
// jours, déconnexion ailleurs…), on renvoie vers la page de connexion au lieu
// de laisser saisir des temps qui ne seraient pas enregistrés.
//  · au retour sur l'onglet (ou au réveil du téléphone) : vérification de la
//    session, au plus une fois par minute ;
//  · toutes les 10 minutes tant que l'onglet est visible ;
//  · à toute réponse « 401 Non authentifié » d'une API de Carnet.
import { useEffect } from 'react';

const UNE_MINUTE = 60 * 1000;
let redirection = false;

function versConnexion() {
  if (redirection) return;
  redirection = true;
  location.replace('/login?expire=1');
}

export default function GardeSession() {
  useEffect(() => {
    let dernier = Date.now();
    const verifier = async (force = false) => {
      if (document.visibilityState !== 'visible') return;
      if (!force && Date.now() - dernier < UNE_MINUTE) return;
      dernier = Date.now();
      try {
        const r = await fetch('/api/me', { cache: 'no-store' });
        const d = await r.json();
        if (!d.connecte) versConnexion();
      } catch { /* hors ligne : on réessaiera au prochain retour */ }
    };

    // Toute API de Carnet qui répond 401 : session expirée.
    const fetchOrigine = window.fetch;
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const r = await fetchOrigine(...args);
      try {
        const url = new URL(typeof args[0] === 'string' ? args[0] : args[0] instanceof URL ? args[0].href : args[0].url, location.href);
        if (r.status === 401 && url.origin === location.origin && url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/auth/')) versConnexion();
      } catch { /* URL illisible : rien à faire */ }
      return r;
    };

    const auRetour = () => verifier();
    document.addEventListener('visibilitychange', auRetour);
    window.addEventListener('focus', auRetour);
    window.addEventListener('pageshow', auRetour);
    const minuterie = window.setInterval(() => verifier(true), 10 * UNE_MINUTE);
    return () => {
      window.fetch = fetchOrigine;
      document.removeEventListener('visibilitychange', auRetour);
      window.removeEventListener('focus', auRetour);
      window.removeEventListener('pageshow', auRetour);
      window.clearInterval(minuterie);
    };
  }, []);
  return null;
}
