// « Mes notes » : notes personnelles par affaire, façon Google Keep.
import { Suspense } from 'react';
import Notes from '@/components/Notes';

export default function PageNotes() {
  return <Suspense fallback={<div className="chargement">Chargement…</div>}><Notes /></Suspense>;
}
