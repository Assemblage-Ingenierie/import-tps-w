'use client';
// Filtre à choix unique présenté en bulles, comme les menus de « Créer une
// affaire » : la valeur choisie s'affiche en bulle colorée, la liste s'ouvre
// en dessous (flèches + Entrée, Échap ou clic extérieur pour fermer).
import { useEffect, useRef, useState } from 'react';

export interface OptionBulle { valeur: string; libelle: string; style?: React.CSSProperties; classe?: string }

const Coche = () => (
  <svg className="ca-coche" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>
);

function Bulle({ o }: { o: OptionBulle }) {
  return <span className={`ca-bulle ${o.classe || ''}`} style={o.style}>{o.libelle}</span>;
}

export default function FiltreBulles({ libelle, tous, options, valeur, onChange }: {
  libelle: string;        // nom accessible, ex. « Filtrer par pôle »
  tous: string;           // libellé de l'option « aucun filtre », ex. « Tous les pôles »
  options: OptionBulle[];
  valeur: string;
  onChange: (v: string) => void;
}) {
  const [ouvert, setOuvert] = useState(false);
  const [actif, setActif] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const toutes: OptionBulle[] = [{ valeur: '', libelle: tous, classe: 'fb-tous' }, ...options];
  const choisie = toutes.find(o => o.valeur === valeur) || toutes[0];

  useEffect(() => {
    if (!ouvert) return;
    setActif(Math.max(0, toutes.findIndex(o => o.valeur === valeur)));
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOuvert(false); };
    document.addEventListener('mousedown', f);
    return () => document.removeEventListener('mousedown', f);
  }, [ouvert]); // eslint-disable-line react-hooks/exhaustive-deps

  const choisir = (v: string) => { onChange(v); setOuvert(false); };
  const clavier = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { setOuvert(false); return; }
    if (!ouvert && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown')) { e.preventDefault(); setOuvert(true); return; }
    if (!ouvert) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActif(i => Math.min(i + 1, toutes.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActif(i => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); choisir(toutes[actif].valeur); }
  };

  return (
    <div className="ca-multi fb" ref={ref} onKeyDown={clavier}>
      <div role="button" tabIndex={0} className={`ca-declencheur fb-declencheur ${ouvert ? 'ouvert' : ''} ${valeur ? 'filtre-actif' : ''}`}
        aria-label={`${libelle} : ${choisie.libelle}`} aria-haspopup="listbox" aria-expanded={ouvert} onClick={() => setOuvert(o => !o)}>
        <Bulle o={choisie} />
        <span className="ca-chevron" aria-hidden="true" />
      </div>
      {ouvert && (
        <div className="ca-menu">
          <div className="ca-menu-liste" role="listbox" aria-label={libelle}>
            {toutes.map((o, i) => (
              <button type="button" role="option" aria-selected={o.valeur === valeur} key={o.valeur || '·'}
                className={`ca-opt ${i === actif ? 'actif' : ''}`} onMouseEnter={() => setActif(i)} onClick={() => choisir(o.valeur)}>
                <Bulle o={o} />
                {o.valeur === valeur && <Coche />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
