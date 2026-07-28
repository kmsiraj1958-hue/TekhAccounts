import { useEffect, useState } from 'react';
import { api } from '../api/client';

export default function JournalsPage() {
  const [journals, setJournals] = useState<Array<{ id: string; code: string; name: string; type: string; _count: { entries: number } }>>([]);
  useEffect(() => { api('/journals').then(setJournals).catch(console.error); }, []);

  return (
    <div>
      <h1 className="page-title">Journals</h1>
      <table className="data-table" style={{ marginTop: '1rem' }}>
        <thead><tr><th>Code</th><th>Name</th><th>Type</th><th>Entries</th></tr></thead>
        <tbody>
          {journals.map((j) => (
            <tr key={j.id}><td>{j.code}</td><td>{j.name}</td><td>{j.type}</td><td>{j._count.entries}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
