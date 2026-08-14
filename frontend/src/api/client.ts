const API = '/api';

function getToken() {
  return localStorage.getItem('tekhaccounts_token');
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
  ...(options.headers as Record<string, string>),
  };
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.message || 'Request failed');
  return data as T;
}

export const authApi = {
  login: (email: string, password: string) =>
    api<{ token: string; user: unknown }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  me: () => api('/auth/me'),
  vendorLicenseStatus: () => api('/vendor-license/status'),
};

export function formatMoney(n: number, currency = 'PKR') {
  return new Intl.NumberFormat('en-PK', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n || 0);
}

export function formatDate(d: string | Date) {
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) {
    const [y, m, day] = d.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, day).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }
  const dt = d instanceof Date ? d : new Date(d);
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Human-readable report period / as-of label (never raw ISO). */
export function formatReportLabel(raw?: string | null, kind: 'period' | 'asOf' = 'period') {
  if (!raw) return '';
  const s = String(raw).trim();
  if (!s) return '';
  // Already human (contains letters and spaces, not pure ISO)
  if (!/^\d{4}-\d{2}-\d{2}T/.test(s) && /[A-Za-z]/.test(s) && !s.endsWith('Z')) {
    return s.startsWith('Period:') || s.startsWith('As of') ? s : s;
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const nice = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return kind === 'asOf' ? `As of ${nice}` : nice;
}

export function isDemoCompany(company?: { id?: string; name?: string } | null) {
  if (!company) return false;
  if (company.id === 'seed-company') return true;
  const n = (company.name || '').toLowerCase();
  return n.includes('demo') || n.includes('tekhtalent demo');
}

export async function downloadPdf(path: string, filename: string) {
  const token = getToken();
  const res = await fetch(`${API}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || 'PDF download failed');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function csvEscape(v: unknown) {
  const s = String(v ?? '');
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const lines = [headers.map(csvEscape).join(',')].concat(rows.map((r) => r.map(csvEscape).join(',')));
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
