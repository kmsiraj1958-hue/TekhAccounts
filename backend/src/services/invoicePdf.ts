import PDFDocument from 'pdfkit';
import { prisma } from '../lib/prisma.js';
import { toDateInputValue, parseDateOnly } from './paymentTerms.js';

const ODOO_PURPLE = '#714B67';
const ODOO_TEAL = '#017E84';

function formatPdfDate(d: Date): string {
  const [y, m, day] = toDateInputValue(parseDateOnly(d)).split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${day} ${months[Number(m) - 1]} ${y}`;
}

export async function generateInvoicePdf(companyId: string, invoiceId: string): Promise<Buffer> {
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, companyId },
    include: {
      partner: true,
      lines: { include: { product: true } },
      company: true,
    },
  });

  if (!invoice) throw new Error('Invoice not found');

  const company = invoice.company;
  const primary = company.primaryColor || ODOO_PURPLE;
  const accent = company.accentColor || ODOO_TEAL;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 45 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header band (Odoo-style)
    doc.rect(0, 0, doc.page.width, 8).fill(primary);

    // Company block (left)
    doc.fillColor(primary).fontSize(22).font('Helvetica-Bold')
      .text(company.name, 45, 35, { width: 280 });
    doc.fillColor('#444').fontSize(9).font('Helvetica');
    if (company.legalName) doc.text(company.legalName);
    if (company.address) doc.text(company.address);
    if (company.city) doc.text(company.city);
    if (company.ntn) doc.text(`NTN: ${company.ntn}`);
    if (company.phone) doc.text(`Tel: ${company.phone}`);
    if (company.email) doc.text(company.email);

    // Invoice meta (right)
    doc.fillColor(accent).fontSize(28).font('Helvetica-Bold')
      .text('INVOICE', 320, 35, { width: 230, align: 'right' });
    doc.fillColor('#333').fontSize(10).font('Helvetica');
    doc.text(`Invoice Number`, 320, 75, { width: 120, align: 'right' });
    doc.font('Helvetica-Bold').text(invoice.number, 440, 75, { width: 110, align: 'right' });
    doc.font('Helvetica').text(`Invoice Date`, 320, 92, { width: 120, align: 'right' });
    doc.text(formatPdfDate(invoice.invoiceDate), 440, 92, { width: 110, align: 'right' });
    if (invoice.dueDate) {
      doc.text(`Due Date`, 320, 109, { width: 120, align: 'right' });
      doc.text(formatPdfDate(invoice.dueDate), 440, 109, { width: 110, align: 'right' });
    }
    doc.text(`Status`, 320, 126, { width: 120, align: 'right' });
    doc.text(invoice.status, 440, 126, { width: 110, align: 'right' });

    doc.moveDown(3);
    const billTop = 165;

    // Bill to box
    doc.fillColor(primary).fontSize(11).font('Helvetica-Bold').text('Bill To', 45, billTop);
    doc.rect(45, billTop + 16, 250, 70).stroke('#ddd');
    doc.fillColor('#333').fontSize(10).font('Helvetica');
    doc.text(invoice.partner.name, 55, billTop + 26, { width: 230 });
    if (invoice.partner.address) doc.text(invoice.partner.address, 55, doc.y, { width: 230 });
    if (invoice.partner.ntnCnic) doc.text(`NTN/CNIC: ${invoice.partner.ntnCnic}`, 55, doc.y, { width: 230 });

    // Line items table
    let y = billTop + 100;
    const cols = [45, 50, 95, 280, 330, 390, 450];

    doc.rect(45, y, 505, 22).fill(primary);
    doc.fillColor('#fff').fontSize(8).font('Helvetica-Bold');
    doc.text('#', cols[0], y + 7);
    doc.text('SKU', cols[1], y + 7);
    doc.text('Description', cols[2], y + 7);
    doc.text('Qty', cols[3], y + 7);
    doc.text('Unit Price', cols[4], y + 7);
    doc.text('Tax', cols[5], y + 7);
    doc.text('Amount', cols[6], y + 7);

    y += 26;
    doc.fillColor('#333').font('Helvetica');
    invoice.lines.forEach((line, i) => {
      if (y > 680) { doc.addPage(); y = 50; }
      if (i % 2 === 0) doc.rect(45, y - 2, 505, 20).fill('#f8f9fa');
      doc.fillColor('#333').fontSize(8);
      doc.text(String(i + 1), cols[0], y);
      doc.text(line.product?.sku || '—', cols[1], y, { width: 40 });
      doc.text(line.description, cols[2], y, { width: 175 });
      doc.text(String(line.quantity), cols[3], y);
      doc.text(line.unitPrice.toLocaleString(), cols[4], y);
      doc.text(`${line.taxRate}%`, cols[5], y);
      doc.text(line.lineTotal.toLocaleString(), cols[6], y);
      y += 22;
    });

    // Totals box
    y = Math.max(y + 15, 600);
    const totalsX = 360;
    const balanceDue = Math.round((invoice.total - invoice.amountPaid) * 100) / 100;
    doc.fontSize(10).fillColor('#333').font('Helvetica');
    doc.text('Subtotal:', totalsX, y, { width: 100 });
    doc.text(`${company.currency} ${invoice.subtotal.toLocaleString()}`, 465, y, { width: 85, align: 'right' });
    y += 16;
    doc.text('Tax:', totalsX, y, { width: 100 });
    doc.text(`${company.currency} ${invoice.taxAmount.toLocaleString()}`, 465, y, { width: 85, align: 'right' });
    y += 20;
    doc.rect(totalsX - 5, y - 4, 195, 26).fill('#f0f0f0');
    doc.fillColor(primary).font('Helvetica-Bold').fontSize(12);
    doc.text('Grand Total:', totalsX, y + 4, { width: 100 });
    doc.text(`${company.currency} ${invoice.total.toLocaleString()}`, 465, y + 4, { width: 85, align: 'right' });
    y += 30;
    doc.fillColor('#333').font('Helvetica').fontSize(10);
    doc.text(`Amount Paid: ${company.currency} ${invoice.amountPaid.toLocaleString()}`, totalsX, y);
    doc.font('Helvetica-Bold').text(`Balance Due: ${company.currency} ${balanceDue.toLocaleString()}`, totalsX, y + 16);

    // Payment info footer
    y = 720;
    doc.fillColor('#666').fontSize(8).font('Helvetica');
    if (company.bankName) {
      doc.text(`Bank: ${company.bankName} | Account: ${company.bankAccount || '—'} | IBAN: ${company.bankIban || '—'}`, 45, y);
    }
    if (invoice.terms || company.paymentTerms) {
      doc.text(`Payment terms: ${invoice.terms || company.paymentTerms}`, 45, y + 12);
    }
    if (invoice.notes) doc.text(`Notes: ${invoice.notes}`, 45, y + 24, { width: 500 });
    if (company.invoiceFooter) doc.text(company.invoiceFooter, 45, y + 36, { width: 500 });
    doc.text('This is a computer-generated invoice from TekhAccounts.', 45, y + 50);

    doc.fillColor(accent).fontSize(8).text('Powered by TekhAccounts — Tekhtalent Softwares', 45, 780, { align: 'center', width: 505 });

    doc.end();
  });
}
