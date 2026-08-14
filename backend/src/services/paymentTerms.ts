/** Payment terms → due date helpers (shared accounting rules). */

export const PAYMENT_TERM_OPTIONS = [
  { code: 'DUE_ON_RECEIPT', label: 'Due on Receipt', days: 0 },
  { code: 'NET_7', label: 'Net 7', days: 7 },
  { code: 'NET_15', label: 'Net 15', days: 15 },
  { code: 'NET_30', label: 'Net 30', days: 30 },
  { code: 'NET_45', label: 'Net 45', days: 45 },
  { code: 'NET_60', label: 'Net 60', days: 60 },
  { code: 'CUSTOM', label: 'Custom', days: null },
] as const;

export type PaymentTermCode = (typeof PAYMENT_TERM_OPTIONS)[number]['code'];

export function parseDateOnly(input: string | Date): Date {
  if (input instanceof Date) {
    return new Date(input.getFullYear(), input.getMonth(), input.getDate(), 12, 0, 0, 0);
  }
  const s = String(input).slice(0, 10);
  const [y, m, d] = s.split('-').map(Number);
  if (!y || !m || !d) throw new Error('Invalid date');
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function addDaysLocal(date: Date, days: number): Date {
  const d = parseDateOnly(date);
  d.setDate(d.getDate() + days);
  return d;
}

export function toDateInputValue(date: Date): string {
  const d = parseDateOnly(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function normalizePaymentTerm(raw?: string | null): {
  code: PaymentTermCode;
  label: string;
  days: number | null;
} {
  const s = (raw || '').trim();
  if (!s) return { code: 'NET_30', label: 'Net 30', days: 30 };

  const lower = s.toLowerCase();
  if (lower.includes('receipt') || lower === 'cod' || lower.includes('due on receipt')) {
    return { code: 'DUE_ON_RECEIPT', label: 'Due on Receipt', days: 0 };
  }
  if (lower === 'custom') return { code: 'CUSTOM', label: 'Custom', days: null };

  const netMatch = lower.match(/net\s*[-_]?\s*(\d+)/) || lower.match(/(\d+)\s*days?/);
  if (netMatch) {
    const days = Number(netMatch[1]);
    const known = PAYMENT_TERM_OPTIONS.find((o) => o.days === days);
    if (known && known.code !== 'CUSTOM') {
      return { code: known.code, label: known.label, days: known.days };
    }
    return { code: 'CUSTOM', label: `Net ${days}`, days };
  }

  if (lower.includes('within 30') || lower.includes('30 days')) {
    return { code: 'NET_30', label: 'Net 30', days: 30 };
  }

  return { code: 'CUSTOM', label: s, days: null };
}

export function resolvePaymentTermCode(codeOrLabel?: string | null): {
  code: PaymentTermCode;
  label: string;
  days: number | null;
} {
  const raw = (codeOrLabel || '').trim();
  const byCode = PAYMENT_TERM_OPTIONS.find((o) => o.code === raw || o.label === raw);
  if (byCode) return { code: byCode.code, label: byCode.label, days: byCode.days };
  return normalizePaymentTerm(raw);
}

/**
 * Calculate due date from invoice date + payment terms.
 * Custom: uses customDueDate when provided; otherwise equals invoice date.
 */
export function calculateDueDate(
  invoiceDate: string | Date,
  termCodeOrLabel?: string | null,
  customDueDate?: string | Date | null,
): { dueDate: Date; termLabel: string; termCode: PaymentTermCode } {
  const term = resolvePaymentTermCode(termCodeOrLabel);
  const inv = parseDateOnly(invoiceDate);

  if (term.code === 'CUSTOM') {
    if (customDueDate) {
      return { dueDate: parseDateOnly(customDueDate), termLabel: term.label, termCode: term.code };
    }
    if (term.days != null) {
      return {
        dueDate: addDaysLocal(inv, term.days),
        termLabel: term.label,
        termCode: term.code,
      };
    }
    return { dueDate: inv, termLabel: term.label, termCode: term.code };
  }

  const days = term.days ?? 0;
  return {
    dueDate: addDaysLocal(inv, days),
    termLabel: term.label,
    termCode: term.code,
  };
}
