// Company bank details, numbers and signatures are stored encrypted (AES-256-GCM) and read back on the server only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { typescriptLoader } from './helpers/load-typescript.mjs';

test('sealed company details are unreadable in the database and open again with the key', () => {
  const env = { ...process.env };
  try {
    process.env.COMPANY_DATA_KEY = 'k'.repeat(40);
    const c = typescriptLoader()('app/lib/takeoff/company-crypto.ts');
    const plain = { name: '2A Construction', accountNumber: '12345678', sortCode: '12-34-56', accountName: '2A Construction Ltd', bankName: 'Barclays', vatNo: 'GB123', signatories: [{ id: 's1', name: 'A', role: 'CEO', signatureUrl: 'https://u/sig.png' }] };
    const sealed = c.sealCompany(plain);
    assert.equal(sealed.name, '2A Construction', 'public details stay readable');
    for (const f of ['accountNumber', 'sortCode', 'accountName', 'bankName', 'vatNo']) { assert.match(sealed[f], /^enc:v1:/); assert.ok(!sealed[f].includes(plain[f])); }
    assert.match(sealed.signatories[0].signatureUrl, /^enc:v1:/);
    assert.notEqual(c.encryptText('12345678'), c.encryptText('12345678'), 'a fresh random IV each time');
    assert.deepEqual(c.openRawCompany(sealed), plain);
    assert.equal(c.sealCompany(sealed).accountNumber, sealed.accountNumber, 'sealing twice changes nothing');
    // Tampered text does not decrypt.
    assert.equal(c.decryptText(sealed.accountNumber.slice(0, -4) + 'AAAA'), '');
    // Details sealed with the fallback key still open once an own key is added.
    delete process.env.COMPANY_DATA_KEY; process.env.CRON_SECRET = 'c'.repeat(32);
    const old = c.encryptText('87654321');
    process.env.COMPANY_DATA_KEY = 'n'.repeat(40);
    assert.equal(c.decryptText(old), '87654321');
  } finally { process.env = env; }
});
