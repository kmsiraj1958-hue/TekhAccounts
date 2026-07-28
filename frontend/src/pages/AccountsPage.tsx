import { useEffect, useState } from 'react';
import { api } from '../api/client';

export default function AccountsPage() {
  const [accounts, setAccounts] = useState<Array<{ code: string; name: string; type: string }>>([]);
  useEffect(() => { api('/accounts').then(setAccounts).catch(console.error); }, []);

  return (
    <div>
      <h1 className="page-title">Chart of Accounts</h1>
      <table className="data-table" style={{ marginTop: '1rem' }}>
        <thead><tr><th>Code</th><th>Name</th><th>Type</th></tr></thead>
        <tbody>
          {accounts.map((a) => (
            <tr key={a.code}><td><strong>{a.code}</strong></td><td>{a.name}</td><td>{a.type}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
