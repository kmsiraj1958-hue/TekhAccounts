/** Frontend mirror of payment-term due-date rules. */

export const PAYMENT_TERM_OPTIONS = [
  { code: 'DUE_ON_RECEIPT', label: 'Due on Receipt', days: 0 },
  { code: 'NET_7', label: 'Net 7', days: 7 },
  { code: 'NET_15', label: 'Net 15', days: 15 },
  { code: 'NET_30', label: 'Net 30', days: 30 },
  { code: 'NET_45', label: 'Net 45', days: 45 },
  { code: 'NET_60', label: 'Net 60', days: 60 },
  { code: 'CUSTOM', label: 'Custom', days: null as number | null },
] as const;

export type PaymentTermCode = (typeof PAYMENT_TERM_OPTIONS)[number]['code'];

export function parseDateOnly(input: string | Date): Date {
  if (input instanceof Date) {
    return new Date(input.getFullYear(), input.getMonth(), input.getDate(), 12, 0, 0, 0);
  }
  const s = String(input).slice(0, 10);
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function toDateInputValue(date: Date): string {
  const d = parseDateOnly(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function resolvePaymentTermCode(codeOrLabel?: string | null) {
  const raw = (codeOrLabel || '').trim();
  const byCode = PAYMENT_TERM_OPTIONS.find((o) => o.code === raw || o.label === raw);
  if (byCode) return { code: byCode.code, label: byCode.label, days: byCode.days };

  const lower = raw.toLowerCase();
  if (lower.includes('receipt')) return { code: 'DUE_ON_RECEIPT' as const, label: 'Due on Receipt', days: 0 };
  const netMatch = lower.match(/net\s*[-_]?\s*(\d+)/) || lower.match(/(\d+)\s*days?/);
  if (netMatch) {
    const days = Number(netMatch[1]);
    const known = PAYMENT_TERM_OPTIONS.find((o) => o.days === days);
    if (known) return { code: known.code, label: known.label, days: known.days };
  }
  if (lower.includes('within 30') || lower.includes('30 days')) {
    return { code: 'NET_30' as const, label: 'Net 30', days: 30 };
  }
  return { code: 'CUSTOM' as const, label: raw || 'Custom', days: null };
}

export function calculateDueDateInput(
  invoiceDate: string,
  termCode: string,
  customDueDate?: string,
): { dueDate: string; termLabel: string } {
  const term = resolvePaymentTermCode(termCode);
  const inv = parseDateOnly(invoiceDate);
  if (term.code === 'CUSTOM') {
    if (customDueDate) {
      return { dueDate: toDateInputValue(parseDateOnly(customDueDate)), termLabel: term.label };
    }
    if (term.days != null) {
      const due = parseDateOnly(inv);
      due.setDate(due.getDate() + term.days);
      return { dueDate: toDateInputValue(due), termLabel: term.label };
    }
    return { dueDate: toDateInputValue(inv), termLabel: term.label };
  }
  const due = parseDateOnly(inv);
  due.setDate(due.getDate() + (term.days ?? 0));
  return { dueDate: toDateInputValue(due), termLabel: term.label };
}
