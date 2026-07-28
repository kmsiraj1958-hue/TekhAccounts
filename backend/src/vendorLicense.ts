import express, { type Express } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
// @ts-expect-error shared JS module
import { setupVendorLicense } from '../../../shared/vendor-license/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function initVendorLicense(app: Express) {
  setupVendorLicense(app, express, {
    dataFile: path.join(__dirname, '../data/vendor-license.json'),
    productName: 'TekhAccounts',
  });
}
