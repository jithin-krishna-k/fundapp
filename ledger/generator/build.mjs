import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';
import { buildModel } from './model.mjs';

const OUT = process.argv[2] || '.';
fs.mkdirSync(OUT, { recursive: true });
const FONT = 'Arial';
const TAB = { Settings: 'FF1F4E79', Members: 'FF1F4E79', Handlers: 'FF1F4E79', Payments_Log: 'FF1F4E79', Loans: 'FF1F4E79', Repayments: 'FF1F4E79', Expenses: 'FF1F4E79',
  Weekly_Grid: 'FF7F7F7F', Fines: 'FF7F7F7F', Dashboard: 'FF00B050', Onam_Settlement: 'FFC65911', Rules: 'FF7030A0', Guide: 'FF7030A0' };

async function write(demo, file) {
  const sheets = buildModel({ demo });
  const wb = new ExcelJS.Workbook();
  wb.creator = "90's Club Fund"; wb.title = "90's Club Fund – Ledger";
  wb.calcProperties.fullCalcOnLoad = true;
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name, { properties: { tabColor: { argb: TAB[s.name] } } });
    if (s.freeze) ws.views = [{ state: 'frozen', xSplit: s.freeze.x, ySplit: s.freeze.y, zoomScale: 100 }];
    for (const [c, w] of Object.entries(s.widths)) ws.getColumn(c).width = w;
    for (const [a, cell] of Object.entries(s.cells)) {
      const x = ws.getCell(a);
      if (cell.f) x.value = { formula: cell.f };
      else if (cell.v !== undefined && cell.v !== null) x.value = cell.v;
      const font = { name: FONT, size: 10 };
      if (cell.fmt) x.numFmt = cell.fmt;
      if (cell.input && !cell.hdr) font.color = { argb: 'FF0000FF' };
      if (cell.bold) font.bold = true;
      const al = { vertical: 'middle' };
      if (cell.wrap) al.wrapText = true;
      if (cell.center) al.horizontal = 'center';
      if (cell.hdr) {
        Object.assign(font, { bold: true, color: { argb: 'FFFFFFFF' } });
        x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: cell.hdr === 'input' ? 'FF1F4E79' : 'FF595959' } };
        Object.assign(al, { wrapText: true, horizontal: 'center' });
      }
      if (cell.title) Object.assign(font, { bold: true, size: 14 });
      if (cell.section) { Object.assign(font, { bold: true, size: 11 }); x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDEBF7' } }; }
      if (cell.note) Object.assign(font, { italic: true, color: { argb: 'FF595959' } });
      x.font = font; x.alignment = al;
    }
    if (['Payments_Log', 'Loans', 'Repayments', 'Expenses', 'Members', 'Handlers', 'Settings'].includes(s.name)) ws.getRow(1).height = 42;
    if (s.name === 'Weekly_Grid' || s.name === 'Fines') { ws.getRow(1).height = 18; ws.getRow(2).height = 18; }
    if (s.name === 'Rules' || s.name === 'Guide') ws.eachRow((row) => { const t = String(row.getCell(1).value || ''); row.height = Math.max(18, Math.ceil(t.length / 110) * 16); });
    for (const v of s.dv) {
      let dv;
      if (v.list) dv = { type: 'list', allowBlank: true, formulae: [v.list], showErrorMessage: true, errorStyle: 'stop', errorTitle: 'Pick from the list', error: 'Choose a value from the dropdown.' };
      else if (v.date) dv = { type: 'date', operator: 'greaterThan', allowBlank: true, formulae: [new Date(Date.UTC(2020, 0, 1))], showErrorMessage: true, errorTitle: 'Date needed', error: 'Enter a date (DD-MMM-YYYY).' };
      else if (v.positive) dv = { type: 'decimal', operator: 'greaterThan', allowBlank: true, formulae: [0], showErrorMessage: true, errorTitle: 'Amount', error: 'Enter a positive amount in rupees.' };
      ws.dataValidations.add(v.ref, dv);
    }
    let pri = 1;
    for (const c of s.cf) {
      const style = { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: c.fill } } };
      if (c.font) style.font = { color: { argb: c.font }, bold: !!c.bold };
      ws.addConditionalFormatting({ ref: c.ref, rules: [{ type: 'expression', priority: pri++, formulae: [c.expr], style }] });
    }
  }
  await wb.xlsx.writeFile(path.join(OUT, file));
  return sheets;
}

const sheets = await write(false, "90's Club Fund – Ledger.xlsx");
await write(true, "90's Club Fund – Ledger (DEMO).xlsx");

// ── Apps Script: warning-only protection + sharing lock-down
const ranges = sheets.flatMap((s) => s.protect.map((r) => [s.name, r]));
const gs = `/**
 * 90's Club Fund – Ledger: one-time setup script.
 * In the Google Sheet: Extensions → Apps Script → paste this file → Save → run setupLedger().
 *  1. Warning-only protection on every formula cell (the handler gets a warning, members are view-only anyway).
 *  2. Turns off "anyone with the link" sharing and stops editors from re-sharing.
 *  3. Optionally adds the members as VIEWERS. Fill MEMBER_EMAILS first, or leave it empty and share by hand.
 */
const MEMBER_EMAILS = [
  // 'member1@gmail.com', ... (the 10 members other than the Fund Handler)
];

const FORMULA_RANGES = ${JSON.stringify(ranges, null, 0).replace(/\],\[/g, '],\n  [').replace('[[', '[\n  [').replace(/\]\]$/, ']\n]')};

function setupLedger() {
  protectFormulaCells();
  lockDownSharing();
}

function protectFormulaCells() {
  const ss = SpreadsheetApp.getActive();
  ss.getProtections(SpreadsheetApp.ProtectionType.RANGE)
    .filter(p => (p.getDescription() || '').indexOf('AUTO:') === 0)
    .forEach(p => p.remove());
  FORMULA_RANGES.forEach(([sheetName, a1]) => {
    const sh = ss.getSheetByName(sheetName);
    if (!sh) throw new Error('Missing tab: ' + sheetName);
    const p = sh.getRange(a1).protect();
    p.setDescription('AUTO: formula cells (' + sheetName + '!' + a1 + ')');
    p.setWarningOnly(true);
  });
  SpreadsheetApp.getUi().alert('Warning-only protection applied to ' + FORMULA_RANGES.length + ' formula ranges.');
}

function lockDownSharing() {
  const ss = SpreadsheetApp.getActive();
  const file = DriveApp.getFileById(ss.getId());
  file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); // no link sharing
  file.setShareableByEditors(false);
  if (MEMBER_EMAILS.length) ss.addViewers(MEMBER_EMAILS);
  const editors = ss.getEditors().map(u => u.getEmail());
  const viewers = ss.getViewers().map(u => u.getEmail()).filter(e => editors.indexOf(e) < 0);
  Logger.log('Editors: ' + editors.join(', '));
  Logger.log('Viewers: ' + viewers.join(', '));
  if (editors.length > 1) SpreadsheetApp.getUi().alert('Note: more than one editor (' + editors.join(', ') + '). Only the Fund Handler should edit; change the others to Viewer.');
}
`;
fs.writeFileSync(path.join(OUT, 'setup_protection.gs'), gs);

// ── Formula reference (generated from the model so it always matches the file)
const pick = {
  Settings: ['B15', 'B17'],
  Payments_Log: ['F2', 'I2', 'J2', 'K2'],
  Weekly_Grid: ['D2', 'C3', 'D16', 'D3'],
  Fines: ['F2', 'F3', 'C3', 'D3', 'E3'],
  Loans: ['A2', 'E2', 'F2', 'G2', 'I2', 'J2', 'K2', 'L2', 'M2', 'N2', 'O2', 'P2', 'Q2', 'R2', 'S2', 'T2', 'U2'],
  Repayments: ['E2', 'F2', 'G2', 'H2'],
  Dashboard: ['B3', 'B5', 'B6', 'B7', 'B8', 'B9', 'B10', 'B11', 'B12', 'B13', 'B14', 'B15', 'B16', 'B17', 'B18', 'E6', 'B23', 'E23', 'F23', 'G23', 'H23', 'I23', 'K23'],
  Onam_Settlement: ['B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'B9', 'B11', 'E14', 'F14', 'G14', 'H14', 'J14', 'K14', 'M14'],
};
const labelFor = (s, a) => {
  const col = a.match(/[A-Z]+/)[0], row = Number(a.match(/\d+/)[0]);
  if (['Dashboard', 'Onam_Settlement', 'Settings'].includes(s.name) && col === 'B' && row < 20) return s.cells[`A${row}`]?.v ?? a;
  if (s.name === 'Weekly_Grid' && a === 'D2') return 'Due Sunday (row 2)';
  if (s.name === 'Weekly_Grid' && a === 'D3') return 'Week status cell (rows 3–13)';
  if (s.name === 'Weekly_Grid' && a === 'D16') return 'Paid-on date helper (rows 16–26)';
  if (s.name === 'Fines' && a === 'F3') return 'Fine for one member-week (F3:BF13)';
  if (s.name === 'Fines' && a === 'F2') return 'Due Sunday (row 2)';
  if (s.name === 'Dashboard' && a === 'E6') return 'Open-loans list (E6:K15, same pattern per column)';
  const hdrRow = s.name === 'Dashboard' ? 22 : s.name === 'Onam_Settlement' ? 13 : 1;
  const h = s.cells[`${col}${hdrRow}`];
  return (h?.v ?? (h?.f ? '65% cap' : a));
};
let md = '';
for (const s of sheets) {
  if (!pick[s.name]) continue;
  md += `\n### ${s.name}\n\n| Cell | Column / figure | Formula |\n|---|---|---|\n`;
  for (const a of pick[s.name]) {
    const c = s.cells[a]; if (!c?.f) continue;
    md += `| ${a} | ${labelFor(s, a)} | \`=${c.f.replace(/\|/g, '\\|')}\` |\n`;
  }
}
fs.writeFileSync(path.join(OUT, '_formulas.generated.md'), md);
console.log('written to', OUT, '| protected ranges:', ranges.length);
