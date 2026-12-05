/**
 * 90's Club Fund – Ledger: one-time setup script.
 * In the Google Sheet: Extensions → Apps Script → paste this file → Save → run setupLedger().
 *  1. Warning-only protection on every formula cell (the handler gets a warning, members are view-only anyway).
 *  2. Turns off "anyone with the link" sharing and stops editors from re-sharing.
 *  3. Optionally adds the members as VIEWERS. Fill MEMBER_EMAILS first, or leave it empty and share by hand.
 */
const MEMBER_EMAILS = [
  // 'member1@gmail.com', ... (the 10 members other than the Fund Handler)
];

const FORMULA_RANGES = [
  ["Settings","B15"],
  ["Settings","B17"],
  ["Payments_Log","F2:F1001"],
  ["Payments_Log","I2:K1001"],
  ["Weekly_Grid","A1:BD26"],
  ["Fines","A1:BF13"],
  ["Loans","F1"],
  ["Loans","A2:A201"],
  ["Loans","E2:G201"],
  ["Loans","I2:U201"],
  ["Repayments","E2:H501"],
  ["Dashboard","A1:K40"],
  ["Onam_Settlement","A1:H24"],
  ["Onam_Settlement","J13:M24"],
  ["Onam_Settlement","I13"],
  ["Rules","A1:A35"],
  ["Guide","A1:A20"]
];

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
