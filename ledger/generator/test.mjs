import { HyperFormula } from 'hyperformula';
import { buildModel, serial } from './model.mjs';

const asofOverride = process.argv[2]; // optional ISO date to re-run with a different "today"
const sheets = buildModel({ demo: true, cap: { pay: 250, loan: 20, rep: 20, exp: 10, hand: 10 } });
if (asofOverride) sheets.find((s) => s.name === 'Settings').cells.B15.v = serial(asofOverride);

const decode = (a) => { const m = a.match(/^([A-Z]+)(\d+)$/); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return [Number(m[2]) - 1, c - 1]; };
const data = {};
for (const s of sheets) {
  const grid = [];
  for (const [a, cell] of Object.entries(s.cells)) {
    const [r, c] = decode(a); grid[r] ??= [];
    grid[r][c] = cell.f ? '=' + cell.f : (cell.v ?? null);
  }
  for (let i = 0; i < grid.length; i++) grid[i] ??= [];
  data[s.name] = grid;
}
const hf = HyperFormula.buildFromSheets(data, { licenseKey: 'gpl-v3', useArrayArithmetic: true });
const get = (sheet, a) => { const [row, col] = decode(a); return hf.getCellValue({ sheet: hf.getSheetId(sheet), row, col }); };

// error scan
let errs = 0; const errList = [];
for (const s of sheets) for (const [a, cell] of Object.entries(s.cells)) if (cell.f) {
  const v = get(s.name, a); if (v && typeof v === 'object' && v.type) { errs++; if (errList.length < 15) errList.push(`${s.name}!${a}: ${v.type} ${v.message || ''} | ${cell.f.slice(0, 120)}`); }
}
console.log('formula errors:', errs); errList.forEach((e) => console.log('  ', e));

const d = (n) => (typeof n === 'number' ? new Date(Date.UTC(1899, 11, 30) + n * 864e5).toISOString().slice(0, 10) : n);
const checks = [];
const eq = (label, got, exp) => checks.push([label, got, exp, Math.abs((got ?? 0) - exp) < 0.005 || got === exp]);
if (!asofOverride) {
  // Weekly_Grid statuses
  const row = (r) => Array.from({ length: 16 }, (_, k) => get('Weekly_Grid', String.fromCharCode(68 + k) + r));
  console.log('Anand  ', row(3).join(' | ')); console.log('Biju   ', row(4).join(' | '));
  console.log('Deepu  ', row(5).join(' | ')); console.log('Faizal ', row(6).join(' | ')); console.log('Rahul  ', row(13).join(' | '));
  eq('Deepu total fines (wk1 14d + wk13 14d unpaid)', get('Fines', 'C5'), 50); eq('Deepu fine paid', get('Fines', 'D5'), 25); eq('Deepu fine due', get('Fines', 'E5'), 25);
  eq('Faizal total fines', get('Fines', 'C6'), 75); eq('Faizal fine due', get('Fines', 'E6'), 75);
  eq('Biju fines', get('Fines', 'C4'), 0); eq('Rahul fines (exited)', get('Fines', 'C13'), 0);
  eq('L001 interest (1% early)', get('Loans', 'O2'), 100); eq('L002 interest (2 months, reducing)', get('Loans', 'O3'), 1125);
  eq('L003 interest (open 28 d → 1 month)', get('Loans', 'O4'), 700);
  console.log('L001 status', get('Loans', 'J2'), '| L002', get('Loans', 'J3'), '| L003', get('Loans', 'J4'), get('Loans', 'K4'), 'days', get('Loans', 'L4'));
  console.log('Pools: L001', get('Loans', 'E2'), 'cap', get('Loans', 'F2'), get('Loans', 'G2'), '| L003', get('Loans', 'E4'), get('Loans', 'F4'), get('Loans', 'G4'), '| L004', get('Loans', 'E5'), get('Loans', 'F5'), get('Loans', 'G5'));
  console.log('Repayments F/G rows:', [2, 3, 4].map((r) => `${get('Repayments', 'E' + r)}/${get('Repayments', 'F' + r)}/${get('Repayments', 'G' + r)}/${get('Repayments', 'H' + r)}`).join('  '));
  for (let r = 2; r <= 18; r++) console.log('  DB', get('Dashboard', 'A' + r), '=', d(get('Dashboard', 'B' + r)));
  for (let r = 6; r <= 8; r++) console.log('  OpenLoan', [4, 5, 6, 7, 8, 9, 10].map((c) => d(get('Dashboard', String.fromCharCode(64 + c + 1) + r))).join(' | '));
  for (let r = 23; r <= 33; r++) console.log('  PM', ['A', 'B', 'E', 'F', 'G', 'H', 'I', 'J', 'K'].map((c) => get('Dashboard', c + r)).join(' | '));
  for (let r = 2; r <= 11; r++) console.log('  ON', get('Onam_Settlement', 'A' + r), '=', d(get('Onam_Settlement', 'B' + r)));
  for (let r = 14; r <= 24; r++) console.log('  ONm', ['A', 'C', 'E', 'F', 'G', 'H', 'I', 'J', 'K'].map((c) => get('Onam_Settlement', c + r)).join(' | '));
  // Expected cash: contributions + fines + interest − loans + repaid − expenses
  console.log('PL checks sample:', [2, 3, 4].map((r) => get('Payments_Log', 'K' + r)).join(','));
} else {
  for (let r = 2; r <= 5; r++) console.log('Loan', get('Loans', 'A' + r), get('Loans', 'J' + r), 'days', get('Loans', 'K' + r), 'flag', get('Loans', 'L' + r), 'int', get('Loans', 'O' + r), 'months', get('Loans', 'T' + r));
  console.log('Deepu fines', get('Fines', 'C5'), 'Faizal', get('Fines', 'C6'), 'Deepu weeks pending', get('Dashboard', 'F25'));
}
checks.forEach(([l, g, e, ok]) => console.log(ok ? 'PASS' : 'FAIL', l, 'got', g, 'expected', e));
