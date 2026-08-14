import { formatMoney, formatDate } from '../api/client';

interface Line {
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  taxAmount: number;
  lineTotal: number;
  product?: { sku?: string | null; uom?: string | null } | null;
}

interface Partner {
  name: string;
  address?: string | null;
  ntnCnic?: string | null;
  city?: string | null;
}

interface Company {
  name: string;
  legalName?: string | null;
  address?: string | null;
  city?: string | null;
  ntn?: string | null;
  phone?: string | null;
  email?: string | null;
  currency?: string;
  bankName?: string | null;
  bankAccount?: string | null;
  bankIban?: string | null;
  paymentTerms?: string | null;
  invoiceFooter?: string | null;
  primaryColor?: string;
  accentColor?: string;
}

interface InvoiceDocumentProps {
  number: string;
  invoiceDate: string;
  dueDate?: string | null;
  status: string;
  subtotal: number;
  taxAmount: number;
  total: number;
  amountPaid?: number;
  notes?: string | null;
  terms?: string | null;
  partner: Partner;
  company: Company;
  lines: Line[];
}

export default function InvoiceDocument(props: InvoiceDocumentProps) {
  const { company, partner, lines } = props;
  const purple = company.primaryColor || '#714B67';
  const teal = company.accentColor || '#017E84';

  return (
    <div className="invoice-doc">
      <div className="invoice-doc-band" style={{ background: purple }} />
      <div className="invoice-doc-body">
        <div className="invoice-doc-header">
          <div className="invoice-doc-company">
            <h2 style={{ color: purple }}>{company.name}</h2>
            {company.legalName && <p>{company.legalName}</p>}
            {company.address && <p>{company.address}</p>}
            {company.city && <p>{company.city}</p>}
            {company.ntn && <p>NTN: {company.ntn}</p>}
            {company.phone && <p>Tel: {company.phone}</p>}
            {company.email && <p>{company.email}</p>}
          </div>
          <div className="invoice-doc-meta">
            <div className="title" style={{ color: teal }}>INVOICE</div>
            <table>
              <tbody>
                <tr><td>Invoice Number</td><td>{props.number}</td></tr>
                <tr><td>Invoice Date</td><td>{formatDate(props.invoiceDate)}</td></tr>
                {props.dueDate && <tr><td>Due Date</td><td>{formatDate(props.dueDate)}</td></tr>}
                <tr><td>Status</td><td>{props.status}</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="invoice-bill-to">
          <h4 style={{ color: purple }}>Bill To</h4>
          <div className="box">
            <strong>{partner.name}</strong>
            {partner.address && <div>{partner.address}</div>}
            {partner.city && <div>{partner.city}</div>}
            {partner.ntnCnic && <div>NTN/CNIC: {partner.ntnCnic}</div>}
          </div>
        </div>

        <table className="invoice-lines">
          <thead>
            <tr style={{ background: purple }}>
              <th>#</th>
              <th>SKU</th>
              <th>Description</th>
              <th className="num">Qty</th>
              <th className="num">Unit</th>
              <th className="num">Unit Price</th>
              <th className="num">Tax</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{line.product?.sku || '—'}</td>
                <td>{line.description}</td>
                <td className="num">{line.quantity}</td>
                <td className="num">{line.product?.uom || 'Unit'}</td>
                <td className="num">{formatMoney(line.unitPrice)}</td>
                <td className="num">{line.taxRate}%</td>
                <td className="num">{formatMoney(line.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="invoice-totals">
          <div className="row"><span>Subtotal</span><span>{formatMoney(props.subtotal)}</span></div>
          <div className="row"><span>Tax</span><span>{formatMoney(props.taxAmount)}</span></div>
          <div className="row total-row" style={{ color: purple }}>
            <span>Grand Total</span>
            <span>{formatMoney(props.total)}</span>
          </div>
          <div className="row"><span>Amount Paid</span><span>{formatMoney(props.amountPaid ?? 0)}</span></div>
          <div className="row"><span>Balance Due</span><span>{formatMoney(props.total - (props.amountPaid ?? 0))}</span></div>
        </div>

        <div className="invoice-footer">
          {company.bankName && (
            <p>Bank: {company.bankName} | Account: {company.bankAccount || '—'} | IBAN: {company.bankIban || '—'}</p>
          )}
          {(props.terms || company.paymentTerms) && (
            <p>Payment terms: {props.terms || company.paymentTerms}</p>
          )}
          {props.notes && <p>Notes: {props.notes}</p>}
          {company.invoiceFooter && <p>{company.invoiceFooter}</p>}
          <p>This is a computer-generated invoice from TekhAccounts.</p>
        </div>
      </div>
    </div>
  );
}
