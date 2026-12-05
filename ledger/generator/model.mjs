// Builds the 90's Club Fund ledger as a plain data model.
// The same model is written to .xlsx (build.mjs) and evaluated with HyperFormula (test.mjs).

export const W = 53; // week columns available (start date → Onam, max one year)

export function colL(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
export function serial(iso) { const [y, m, d] = iso.split('-').map(Number); return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000; }

export const FMT = { CUR: '"₹"#,##0', CUR2: '"₹"#,##0.00', DATE: 'dd-mmm-yyyy', PCT: '0%', NUM: '0.00;-0.00;;@', INT: '0' };

const NAMES_DEMO = ['Anand', 'Biju', 'Deepu', 'Faizal', 'Gokul', 'Hari', 'Jobin', 'Kiran', 'Manu', 'Nithin', 'Rahul'];

export function buildModel({ demo = false, cap = {} } = {}) {
  const PR = cap.pay ?? 1000, LR = cap.loan ?? 200, RR = cap.rep ?? 500, ER = cap.exp ?? 300, HR = cap.hand ?? 40;
  const pEnd = PR + 1, lEnd = LR + 1, rEnd = RR + 1, eEnd = ER + 1, hEnd = HR + 1;
  const sheets = [];
  const S = (name, opts = {}) => { const s = { name, cells: {}, widths: {}, freeze: null, dv: [], cf: [], protect: [], merges: [], rowHeights: {}, ...opts }; sheets.push(s); return s; };
  const put = (s, addr, v, o = {}) => { s.cells[addr] = { ...(s.cells[addr] || {}), ...o, ...(v !== undefined ? { v } : {}) }; };
  const F = (s, addr, f, o = {}) => put(s, addr, undefined, { f, ...o });
  const header = (s, cols, row = 1) => cols.forEach(([c, text, kind, width]) => {
    put(s, `${c}${row}`, text, { hdr: kind || 'auto' }); if (width) s.widths[c] = width;
  });

  const ST = 'Settings!';
  const asof = `${ST}$B$15`, weekly = `${ST}$B$4`, members = `${ST}$B$5`;
  const PL = (c) => `Payments_Log!$${c}$2:$${c}$${pEnd}`;
  const LN = (c) => `Loans!$${c}$2:$${c}$${lEnd}`;
  const RP = (c) => `Repayments!$${c}$2:$${c}$${rEnd}`;
  const EX = (c) => `Expenses!$${c}$2:$${c}$${eEnd}`;
  const wFirst = 'D', wLast = colL(3 + W);          // Weekly_Grid week columns D..BD
  const fFirst = 'F', fLast = colL(5 + W);          // Fines week columns F..BF

  // ───────────────────────── 1. Settings
  const st = S('Settings', { freeze: { x: 0, y: 1 } });
  header(st, [['A', 'Setting', 'auto', 44], ['B', 'Value', 'input', 18], ['C', 'Notes', 'auto', 70]]);
  const settings = [
    ['Fund start date (first due Sunday)', serial('2026-12-06'), FMT.DATE, 'Must be a Sunday. Week 1 is due on this date. Confirm before use.'],
    ['Onam settlement date', serial('2027-09-12'), FMT.DATE, 'PLACEHOLDER: set the actual Onam (Thiruvonam) settlement date.'],
    ['Weekly amount (₹)', 250, FMT.CUR, 'Rule 2(a)'],
    ['Member count', 11, FMT.INT, 'Rule 2(a), used for the equal profit split (rule 5b)'],
    ['Loan cap (% of available pool)', 0.65, FMT.PCT, 'Rule 3(b)'],
    ['Early interest (flat %)', 0.01, FMT.PCT, 'Rule 4(a): fully repaid within the early-repay window'],
    ['Early-repay window (days)', 7, FMT.INT, 'Rule 4(a)'],
    ['Monthly interest (%)', 0.05, FMT.PCT, 'Rule 4(a): per started month on outstanding principal'],
    ['Max loan days', 100, FMT.INT, 'Rule 4(c): loan due date = date taken + this'],
    ['Fine per week (₹)', 25, FMT.CUR, 'Rule 4(d)'],
    ['Fine grace weeks', 1, FMT.INT, 'Rule 4(d): first late week is free'],
    ['Weekly due time', 'Sunday 9:00 PM', null, 'Information only. A payment dated on the due Sunday counts as on time.'],
    ['Days per interest month', 30, FMT.INT, 'Interest is charged per started block of this many days from the loan date'],
    ['As-of date (today)', null, FMT.DATE, 'Formula =TODAY(). Drives overdue weeks, running fines and open-loan interest.'],
    ["Deduct expenses from an exited member's share?", 'Yes', null, 'Rule 5(d) mentions interest + fines only; "Yes" uses net profit (interest + fines − expenses). Group to confirm.'],
    ['Weekly pool inflow (auto)', null, FMT.CUR, 'Weekly amount × member count'],
  ];
  settings.forEach(([label, val, fmt, note], i) => {
    const r = i + 2; put(st, `A${r}`, label); put(st, `C${r}`, note, { wrap: true });
    if (r === 15) F(st, `B${r}`, demo ? null : 'TODAY()', { fmt });
    else if (r === 17) F(st, `B${r}`, 'B4*B5', { fmt });
    else put(st, `B${r}`, val, { fmt, input: true });
  });
  if (demo) { delete st.cells.B15.f; put(st, 'B15', serial('2027-03-14'), { fmt: FMT.DATE, input: true }); st.cells.C15.v = 'DEMO: fixed date 14-Mar-2027. In the real ledger this is =TODAY().'; }
  st.dv.push({ ref: 'B16', list: '"Yes,No"' });
  st.protect.push('B15', 'B17');

  // ───────────────────────── 2. Members
  const mb = S('Members', { freeze: { x: 2, y: 1 } });
  header(mb, [['A', 'ID', 'input', 8], ['B', 'Name', 'input', 22], ['C', 'Phone', 'input', 16], ['D', 'Join date', 'input', 14],
    ['E', 'Status', 'input', 11], ['F', 'Exit date', 'input', 14], ['G', 'Rule-sign date', 'input', 15]]);
  for (let i = 0; i < 11; i++) {
    const r = i + 2;
    put(mb, `A${r}`, `M${String(i + 1).padStart(2, '0')}`);
    put(mb, `B${r}`, demo ? NAMES_DEMO[i] : `Member ${String(i + 1).padStart(2, '0')}`, { input: true });
    put(mb, `C${r}`, demo ? `9${String(800000000 + i * 1111111).slice(0, 9)}` : null, { input: true });
    put(mb, `D${r}`, demo ? serial('2026-12-06') : null, { fmt: FMT.DATE, input: true });
    put(mb, `E${r}`, demo && i === 10 ? 'Exited' : 'Active', { input: true });
    put(mb, `F${r}`, demo && i === 10 ? serial('2027-02-01') : null, { fmt: FMT.DATE, input: true });
    put(mb, `G${r}`, demo ? serial('2026-12-06') : null, { fmt: FMT.DATE, input: true });
  }
  mb.dv.push({ ref: 'E2:E12', list: '"Active,Exited"' }, { ref: 'D2:D12', date: true }, { ref: 'F2:G12', date: true });
  put(mb, 'I1', 'Do not rename a member after payments are recorded: every tab matches on the name.', { note: true });

  // ───────────────────────── 3. Handlers
  const hd = S('Handlers', { freeze: { x: 0, y: 1 } });
  header(hd, [['A', 'From date', 'input', 14], ['B', 'To date', 'input', 14], ['C', 'Handler name', 'input', 22], ['D', 'Notes', 'input', 40]]);
  for (let r = 2; r <= hEnd; r++) { put(hd, `A${r}`, null, { fmt: FMT.DATE }); put(hd, `B${r}`, null, { fmt: FMT.DATE }); }
  if (demo) {
    Object.assign(hd.cells.A2, { v: serial('2026-12-06') }); Object.assign(hd.cells.B2, { v: serial('2027-03-06') }); put(hd, 'C2', 'Anand');
    Object.assign(hd.cells.A3, { v: serial('2027-03-07') }); put(hd, 'C3', 'Biju'); put(hd, 'D3', 'Quarterly handover (rule 4f)');
  }
  hd.dv.push({ ref: `C2:C${hEnd}`, list: 'Members!$B$2:$B$12' }, { ref: `A2:B${hEnd}`, date: true });

  // ───────────────────────── 4. Payments_Log
  const pl = S('Payments_Log', { freeze: { x: 0, y: 1 } });
  header(pl, [['A', 'Date', 'input', 14], ['B', 'Member', 'input', 18], ['C', 'Amount', 'input', 12], ['D', 'Mode', 'input', 9],
    ['E', 'UPI ref / screenshot link', 'input', 34], ['F', 'Weeks covered', 'auto', 10], ['G', 'Notes', 'input', 28],
    ['H', 'Type', 'input', 13], ['I', 'Cum. weeks after (helper)', 'auto', 12], ['J', 'Cum. weeks before (helper)', 'auto', 12], ['K', 'Check', 'auto', 26]]);
  for (let r = 2; r <= pEnd; r++) {
    put(pl, `A${r}`, null, { fmt: FMT.DATE }); put(pl, `C${r}`, null, { fmt: FMT.CUR });
    F(pl, `F${r}`, `IF(OR(C${r}="",H${r}="Fine"),"",C${r}/${weekly})`, { fmt: '0.##' });
    F(pl, `I${r}`, `IF(OR(B${r}="",C${r}="",H${r}="Fine"),0,SUMPRODUCT((${PL('B')}=B${r})*(${PL('H')}<>"Fine")*((${PL('A')}<A${r})+(${PL('A')}=A${r})*(ROW(${PL('A')})<=ROW(A${r}))),${PL('C')})/${weekly})`, { fmt: FMT.NUM });
    F(pl, `J${r}`, `IF(I${r}=0,0,I${r}-C${r}/${weekly})`, { fmt: FMT.NUM });
    F(pl, `K${r}`, `IF(B${r}="","",IF(A${r}="","Enter the date",IF(AND(D${r}="UPI",E${r}=""),"Add UPI ref / screenshot",IF(AND(H${r}<>"Fine",MOD(C${r},${weekly})<>0),"Not a multiple of weekly amount","OK"))))`);
  }
  pl.dv.push({ ref: `B2:B${pEnd}`, list: 'Members!$B$2:$B$12' }, { ref: `D2:D${pEnd}`, list: '"UPI,Cash"' },
    { ref: `H2:H${pEnd}`, list: '"Contribution,Fine"' }, { ref: `A2:A${pEnd}`, date: true }, { ref: `C2:C${pEnd}`, positive: true });
  pl.cf.push({ ref: `K2:K${pEnd}`, expr: 'AND(K2<>"",K2<>"OK")', fill: 'FFFFC7CE', font: 'FF9C0006' });
  pl.protect.push(`F2:F${pEnd}`, `I2:K${pEnd}`);

  // ───────────────────────── 5. Weekly_Grid
  const wg = S('Weekly_Grid', { freeze: { x: 3, y: 2 } });
  header(wg, [['A', 'ID', 'auto', 7], ['B', 'Week # →', 'auto', 18], ['C', 'Weeks paid', 'auto', 10]]);
  put(wg, 'B2', 'Due Sunday →', { hdr: 'auto' }); put(wg, 'A2', '', { hdr: 'auto' }); put(wg, 'C2', '', { hdr: 'auto' });
  for (let k = 1; k <= W; k++) {
    const c = colL(3 + k); wg.widths[c] = 11.5;
    put(wg, `${c}1`, k, { hdr: 'auto' });
    F(wg, `${c}2`, `IF(${ST}$B$2+7*(${c}$1-1)>${ST}$B$3,"",${ST}$B$2+7*(${c}$1-1))`, { fmt: FMT.DATE, hdr: 'auto' });
  }
  put(wg, 'A15', 'Paid-on date for each week (helper: payments are applied to the oldest unpaid week first)', { section: true });
  for (let i = 0; i < 11; i++) {
    const r = 3 + i, h = 16 + i, m = 2 + i;
    F(wg, `A${r}`, `Members!A${m}`); F(wg, `B${r}`, `Members!B${m}`);
    F(wg, `C${r}`, `IF(B${r}="","",SUMIFS(${PL('C')},${PL('B')},B${r},${PL('H')},"<>Fine")/${weekly})`, { fmt: '0.##' });
    F(wg, `A${h}`, `A${r}`); F(wg, `B${h}`, `B${r}`);
    for (let k = 1; k <= W; k++) {
      const c = colL(3 + k);
      F(wg, `${c}${h}`, `IF(OR(${c}$2="",$B${h}=""),"",IFERROR(1/(1/SUMPRODUCT((${PL('B')}=$B${h})*(${PL('J')}<${c}$1)*(${PL('I')}>=${c}$1)*${PL('A')})),""))`, { fmt: FMT.DATE });
      F(wg, `${c}${r}`, `IF(OR(${c}$2="",$B${r}=""),"",IF(${c}${h}<>"",IF(${c}${h}<=${c}$2,"Paid","Late"),IF(AND(Members!$F${m}<>"",${c}$2>Members!$F${m}),"Exited",IF(${c}$2<${asof},"Due",""))))`, { center: true });
    }
  }
  put(wg, 'A28', 'Legend: green "Paid" = paid on or before the due Sunday · amber "Late" = paid after the due Sunday · red "Due" = unpaid and overdue · blank = not yet due · grey "Exited" = after exit date', { note: true });
  wg.cf.push(
    { ref: `${wFirst}3:${wLast}13`, expr: `${wFirst}3="Paid"`, fill: 'FFC6EFCE', font: 'FF006100' },
    { ref: `${wFirst}3:${wLast}13`, expr: `${wFirst}3="Late"`, fill: 'FFFFEB9C', font: 'FF9C5700' },
    { ref: `${wFirst}3:${wLast}13`, expr: `${wFirst}3="Due"`, fill: 'FFFFC7CE', font: 'FF9C0006' },
    { ref: `${wFirst}3:${wLast}13`, expr: `${wFirst}3="Exited"`, fill: 'FFEDEDED', font: 'FF808080' });
  wg.protect.push(`A1:${wLast}26`);

  // ───────────────────────── 6. Fines
  const fn = S('Fines', { freeze: { x: 5, y: 2 } });
  header(fn, [['A', 'ID', 'auto', 7], ['B', 'Name', 'auto', 18], ['C', 'Total fines', 'auto', 12], ['D', 'Fine paid', 'auto', 12], ['E', 'Fine still due', 'auto', 13]]);
  ['A', 'B', 'C', 'D', 'E'].forEach((c) => put(fn, `${c}2`, c === 'B' ? 'Due Sunday →' : '', { hdr: 'auto' }));
  for (let k = 1; k <= W; k++) {
    const c = colL(5 + k), wc = colL(3 + k); fn.widths[c] = 11.5;
    put(fn, `${c}1`, k, { hdr: 'auto' });
    F(fn, `${c}2`, `Weekly_Grid!${wc}$2`, { fmt: FMT.DATE, hdr: 'auto' });
  }
  for (let i = 0; i < 11; i++) {
    const r = 3 + i, h = 16 + i, m = 2 + i;
    F(fn, `A${r}`, `Members!A${m}`); F(fn, `B${r}`, `Members!B${m}`);
    F(fn, `C${r}`, `SUM(${fFirst}${r}:${fLast}${r})`, { fmt: FMT.CUR });
    F(fn, `D${r}`, `IF(B${r}="",0,SUMIFS(${PL('C')},${PL('B')},B${r},${PL('H')},"Fine"))`, { fmt: FMT.CUR });
    F(fn, `E${r}`, `C${r}-D${r}`, { fmt: FMT.CUR });
    for (let k = 1; k <= W; k++) {
      const c = colL(5 + k), wc = colL(3 + k);
      const due = `${c}$2`, pd = `Weekly_Grid!${wc}${h}`;
      const ms = `DATE(YEAR(${due}),MONTH(${due}),1)`;
      const wdates = `Weekly_Grid!$${wFirst}$2:$${wLast}$2`, wpaid = `Weekly_Grid!$${wFirst}${h}:$${wLast}${h}`;
      const exempt = `COUNTIFS(${wdates},">="&${ms},${wdates},"<="&EOMONTH(${due},0),${wpaid},">0",${wpaid},"<="&(${ms}+6))=COUNTIFS(${wdates},">="&${ms},${wdates},"<="&EOMONTH(${due},0))`;
      const fineFor = (ref) => `MAX(0,ROUNDUP((${ref}-${due})/7,0)-${ST}$B$12)*${ST}$B$11`;
      F(fn, `${c}${r}`, `IF(${due}="","",IF(${exempt},0,IF(${pd}<>"",${fineFor(pd)},IF(OR(${due}>=${asof},AND(Members!$F${m}<>"",${due}>Members!$F${m})),0,${fineFor(asof)}))))`, { fmt: FMT.CUR });
    }
  }
  put(fn, 'A15', 'Fine per week = Fine per week × max(0, weeks late − grace weeks). Weeks late = days from the due Sunday to the paid date (or to today if still unpaid) ÷ 7, rounded up. A week is exempt when every week of that month was paid by the 7th of the month (rule 4e). Fines are paid through Payments_Log with Type = "Fine".', { note: true });
  fn.cf.push({ ref: `${fFirst}3:${fLast}13`, expr: `AND(ISNUMBER(${fFirst}3),${fFirst}3>0)`, fill: 'FFFFEB9C', font: 'FF9C5700' },
    { ref: 'E3:E13', expr: 'E3>0', fill: 'FFFFC7CE', font: 'FF9C0006' });
  fn.protect.push(`A1:${fLast}13`);

  // ───────────────────────── 7. Loans
  const ln = S('Loans', { freeze: { x: 2, y: 1 } });
  header(ln, [['A', 'Loan ID', 'auto', 9], ['B', 'Member', 'input', 16], ['C', 'Date taken', 'input', 13], ['D', 'Amount', 'input', 12],
    ['E', 'Available pool on that date', 'auto', 14], ['F', '65% cap', 'auto', 12], ['G', 'Over-cap check', 'auto', 12], ['H', 'Priority reason', 'input', 12],
    ['I', 'Due date', 'auto', 13], ['J', 'Status', 'auto', 9], ['K', 'Days outstanding', 'auto', 11], ['L', 'Overdue flag', 'auto', 22],
    ['M', 'Principal repaid', 'auto', 12], ['N', 'Principal outstanding', 'auto', 12], ['O', 'Interest due', 'auto', 11], ['P', 'Interest paid', 'auto', 11],
    ['Q', 'Interest balance', 'auto', 11], ['R', 'Principal cleared on (helper)', 'auto', 13], ['S', 'Interest end date (helper)', 'auto', 13],
    ['T', 'Months charged (helper)', 'auto', 10], ['U', 'Open # (helper)', 'auto', 8], ['V', 'Notes', 'input', 30]]);
  ln.cells.F1 = { f: `TEXT(${ST}$B$6,"0%")&" cap"`, hdr: 'auto' };
  const rp = (c) => RP(c);
  for (let r = 2; r <= lEnd; r++) {
    put(ln, `C${r}`, null, { fmt: FMT.DATE }); put(ln, `D${r}`, null, { fmt: FMT.CUR });
    F(ln, `A${r}`, `IF(B${r}="","","L"&RIGHT("00"&(ROW()-1),3))`);
    F(ln, `E${r}`, `IF(A${r}="","",SUMIFS(${PL('C')},${PL('A')},"<="&C${r})+SUMIFS(${rp('C')},${rp('A')},"<="&C${r})+SUMIFS(${rp('D')},${rp('A')},"<="&C${r})-SUMIFS(${EX('C')},${EX('A')},"<="&C${r})-SUMIFS($D$2:$D$${lEnd},$C$2:$C$${lEnd},"<"&C${r})-SUMIFS($D$1:D${r - 1},$C$1:C${r - 1},C${r}))`, { fmt: FMT.CUR });
    F(ln, `F${r}`, `IF(A${r}="","",ROUNDDOWN(MAX(0,E${r})*${ST}$B$6,0))`, { fmt: FMT.CUR });
    F(ln, `G${r}`, `IF(A${r}="","",IF(D${r}>F${r},"OVER CAP","OK"))`, { center: true });
    F(ln, `I${r}`, `IF(A${r}="","",C${r}+${ST}$B$10)`, { fmt: FMT.DATE });
    F(ln, `J${r}`, `IF(A${r}="","",IF(AND(N${r}<=0,Q${r}<=0),"Closed","Open"))`, { center: true });
    F(ln, `K${r}`, `IF(A${r}="","",S${r}-C${r})`, { fmt: FMT.INT });
    F(ln, `L${r}`, `IF(A${r}="","",IF(K${r}>${ST}$B$10,IF(N${r}>0,"OVERDUE (>"&${ST}$B$10&" days)","Repaid after "&${ST}$B$10&" days"),IF(AND(N${r}>0,I${r}-${asof}<=14),"Due in "&(I${r}-${asof})&" days","")))`);
    F(ln, `M${r}`, `IF(A${r}="","",SUMIFS(${rp('C')},${rp('B')},A${r}))`, { fmt: FMT.CUR });
    F(ln, `N${r}`, `IF(A${r}="","",D${r}-M${r})`, { fmt: FMT.CUR });
    const n = `T${r}`, x = `ROUNDUP((${rp('A')}-C${r})/${ST}$B$14,0)`;
    F(ln, `O${r}`, `IF(A${r}="","",ROUND(IF(S${r}-C${r}<=${ST}$B$8,${ST}$B$7*D${r},${ST}$B$9*(${n}*D${r}-SUMPRODUCT((${rp('B')}=A${r})*${rp('C')}*(${n}-${x})*((${n}-${x})>0)))),0))`, { fmt: FMT.CUR });
    F(ln, `P${r}`, `IF(A${r}="","",SUMIFS(${rp('D')},${rp('B')},A${r}))`, { fmt: FMT.CUR });
    F(ln, `Q${r}`, `IF(A${r}="","",O${r}-P${r})`, { fmt: FMT.CUR });
    F(ln, `R${r}`, `IF(A${r}="","",IF(N${r}<=0,SUMPRODUCT(MAX((${rp('B')}=A${r})*(${rp('C')}>0)*${rp('A')})),""))`, { fmt: FMT.DATE });
    F(ln, `S${r}`, `IF(A${r}="","",IF(R${r}<>"",R${r},${asof}))`, { fmt: FMT.DATE });
    F(ln, `T${r}`, `IF(A${r}="","",MAX(1,ROUNDUP((S${r}-C${r})/${ST}$B$14,0)))`, { fmt: FMT.INT });
    F(ln, `U${r}`, `IF(J${r}="Open",COUNTIF(J$2:J${r},"Open"),"")`, { fmt: FMT.INT });
  }
  ln.dv.push({ ref: `B2:B${lEnd}`, list: 'Members!$B$2:$B$12' }, { ref: `H2:H${lEnd}`, list: '"Normal,Medical,Urgent"' },
    { ref: `C2:C${lEnd}`, date: true }, { ref: `D2:D${lEnd}`, positive: true });
  ln.cf.push({ ref: `G2:G${lEnd}`, expr: 'G2="OVER CAP"', fill: 'FFFF0000', font: 'FFFFFFFF', bold: true },
    { ref: `G2:G${lEnd}`, expr: 'G2="OK"', fill: 'FFC6EFCE', font: 'FF006100' },
    { ref: `L2:L${lEnd}`, expr: 'LEFT(L2,7)="OVERDUE"', fill: 'FFFF0000', font: 'FFFFFFFF', bold: true },
    { ref: `L2:L${lEnd}`, expr: 'OR(LEFT(L2,6)="Repaid",LEFT(L2,6)="Due in")', fill: 'FFFFEB9C', font: 'FF9C5700' },
    { ref: `J2:J${lEnd}`, expr: 'J2="Open"', fill: 'FFFFF2CC' });
  ln.protect.push('F1', `A2:A${lEnd}`, `E2:G${lEnd}`, `I2:U${lEnd}`);

  // ───────────────────────── 8. Repayments
  const rpS = S('Repayments', { freeze: { x: 0, y: 1 } });
  header(rpS, [['A', 'Date', 'input', 14], ['B', 'Loan ID', 'input', 10], ['C', 'Principal repaid', 'input', 13], ['D', 'Interest paid', 'input', 12],
    ['E', 'Interest due (loan)', 'auto', 12], ['F', 'Interest balance after this row', 'auto', 14], ['G', 'Principal outstanding after this row', 'auto', 15],
    ['H', 'Member', 'auto', 16], ['I', 'Mode', 'input', 9], ['J', 'UPI ref / screenshot link', 'input', 30], ['K', 'Notes', 'input', 28]]);
  const upto = (r) => `((${RP('A')}<A${r})+(${RP('A')}=A${r})*(ROW(${RP('A')})<=ROW(A${r})))`;
  for (let r = 2; r <= rEnd; r++) {
    put(rpS, `A${r}`, null, { fmt: FMT.DATE }); put(rpS, `C${r}`, null, { fmt: FMT.CUR }); put(rpS, `D${r}`, null, { fmt: FMT.CUR });
    F(rpS, `E${r}`, `IF(B${r}="","",INDEX(${LN('O')},MATCH(B${r},${LN('A')},0)))`, { fmt: FMT.CUR });
    F(rpS, `F${r}`, `IF(B${r}="","",E${r}-SUMPRODUCT((${RP('B')}=B${r})*${upto(r)},${RP('D')}))`, { fmt: FMT.CUR });
    F(rpS, `G${r}`, `IF(B${r}="","",INDEX(${LN('D')},MATCH(B${r},${LN('A')},0))-SUMPRODUCT((${RP('B')}=B${r})*${upto(r)},${RP('C')}))`, { fmt: FMT.CUR });
    F(rpS, `H${r}`, `IF(B${r}="","",INDEX(${LN('B')},MATCH(B${r},${LN('A')},0)))`);
  }
  rpS.dv.push({ ref: `B2:B${rEnd}`, list: `Loans!$A$2:$A$${lEnd}` }, { ref: `I2:I${rEnd}`, list: '"UPI,Cash"' }, { ref: `A2:A${rEnd}`, date: true });
  rpS.cf.push({ ref: `G2:G${rEnd}`, expr: 'AND(ISNUMBER(G2),G2<0)', fill: 'FFFFC7CE', font: 'FF9C0006' });
  rpS.protect.push(`E2:H${rEnd}`);

  // ───────────────────────── 9. Expenses
  const ex = S('Expenses', { freeze: { x: 0, y: 1 } });
  header(ex, [['A', 'Date', 'input', 14], ['B', 'Description', 'input', 36], ['C', 'Amount', 'input', 12], ['D', 'Paid by', 'input', 18], ['E', 'Receipt link', 'input', 34]]);
  for (let r = 2; r <= eEnd; r++) { put(ex, `A${r}`, null, { fmt: FMT.DATE }); put(ex, `C${r}`, null, { fmt: FMT.CUR }); }
  ex.dv.push({ ref: `A2:A${eEnd}`, date: true }, { ref: `D2:D${eEnd}`, list: 'Members!$B$2:$B$12' }, { ref: `C2:C${eEnd}`, positive: true });

  // ───────────────────────── 10. Dashboard
  const db = S('Dashboard', { freeze: { x: 0, y: 3 } });
  Object.assign(db.widths, { A: 36, B: 16, C: 3, D: 5, E: 10, F: 16, G: 14, H: 13, I: 14, J: 12, K: 24 });
  put(db, 'A1', "90's Club Fund: Dashboard (read-only)", { title: true });
  put(db, 'A2', 'As of'); F(db, 'B2', asof, { fmt: FMT.DATE, bold: true });
  put(db, 'A3', 'Current fund handler');
  F(db, 'B3', `IFERROR(INDEX(Handlers!$C$2:$C$${hEnd},1/(1/SUMPRODUCT(MAX((Handlers!$A$2:$A$${hEnd}<=${asof})*(Handlers!$A$2:$A$${hEnd}<>"")*(ROW(Handlers!$A$2:$A$${hEnd})-1))))),"")`, { bold: true });
  const kf = [
    ['Total contributions collected', `SUMIFS(${PL('C')},${PL('H')},"<>Fine")`],
    ['Total fines collected', `SUMIFS(${PL('C')},${PL('H')},"Fine")`],
    ['Total interest earned (collected)', `SUM(${RP('D')})`],
    ['Total loans disbursed', `SUM(${LN('D')})`],
    ['Total principal repaid', `SUM(${RP('C')})`],
    ['Total expenses', `SUM(${EX('C')})`],
    ['Cash available in pool', 'B5+B7+B6-B8+B9-B10'],
    ['Max loanable right now (cap × available pool)', `ROUNDDOWN(MAX(0,B11)*${ST}$B$6,0)`],
    ['Principal still out on loans', `SUM(${LN('N')})`],
    ['Interest due on open loans (not yet collected)', `SUMIFS(${LN('Q')},${LN('J')},"Open")`],
    ['Net profit to date (interest + fines − expenses)', 'B7+B6-B10'],
    ['Net profit per member (÷ member count)', `ROUND(B15/${members},2)`],
    ['Members with weeks pending', 'COUNTIF(F23:F33,">0")'],
    ['Fines due (unpaid, all members)', 'SUM(G23:G33)'],
  ];
  put(db, 'A4', 'Key figures', { section: true });
  kf.forEach(([label, f], i) => { const r = 5 + i; put(db, `A${r}`, label); F(db, `B${r}`, f, { fmt: [16].includes(r) ? FMT.CUR2 : r === 17 ? FMT.INT : FMT.CUR, bold: [11, 12, 15].includes(r) }); });
  put(db, 'D4', 'Open loans', { section: true });
  [['D', '#'], ['E', 'Loan ID'], ['F', 'Member'], ['G', 'Date taken'], ['H', 'Amount'], ['I', 'Principal outstanding'], ['J', 'Days outstanding'], ['K', 'Flag']]
    .forEach(([c, t]) => put(db, `${c}5`, t, { hdr: 'auto' }));
  for (let k = 1; k <= 10; k++) {
    const r = 5 + k; put(db, `D${r}`, k, { center: true });
    const m = (col) => `IFERROR(INDEX(${LN(col)},MATCH($D${r},${LN('U')},0)),"")`;
    F(db, `E${r}`, m('A')); F(db, `F${r}`, m('B')); F(db, `G${r}`, m('C'), { fmt: FMT.DATE }); F(db, `H${r}`, m('D'), { fmt: FMT.CUR });
    F(db, `I${r}`, m('N'), { fmt: FMT.CUR }); F(db, `J${r}`, m('K'), { fmt: FMT.INT }); F(db, `K${r}`, m('L'));
  }
  put(db, 'D16', 'Shows the first 10 open loans; see the Loans tab for all.', { note: true });
  put(db, 'A21', 'Per-member summary', { section: true });
  [['A', 'Member'], ['B', 'Principal paid'], ['C', ''], ['D', 'ID'], ['E', 'Weeks paid'], ['F', 'Weeks pending'], ['G', 'Fines due'], ['H', 'Loan principal outstanding'], ['I', 'Loan interest due'], ['J', 'Status'], ['K', 'Alert']]
    .forEach(([c, t]) => put(db, `${c}22`, t, { hdr: 'auto' }));
  for (let i = 0; i < 11; i++) {
    const r = 23 + i, m = 2 + i;
    F(db, `A${r}`, `Members!B${m}`); F(db, `D${r}`, `Members!A${m}`, { center: true });
    F(db, `B${r}`, `SUMIFS(${PL('C')},${PL('B')},A${r},${PL('H')},"<>Fine")`, { fmt: FMT.CUR });
    F(db, `E${r}`, `B${r}/${weekly}`, { fmt: '0.##' });
    F(db, `F${r}`, `COUNTIF(Weekly_Grid!$${wFirst}${3 + i}:$${wLast}${3 + i},"Due")`, { fmt: FMT.INT, center: true });
    F(db, `G${r}`, `Fines!E${3 + i}`, { fmt: FMT.CUR });
    F(db, `H${r}`, `SUMIFS(${LN('N')},${LN('B')},A${r})`, { fmt: FMT.CUR });
    F(db, `I${r}`, `SUMIFS(${LN('Q')},${LN('B')},A${r},${LN('J')},"Open")`, { fmt: FMT.CUR });
    F(db, `J${r}`, `Members!E${m}`);
    F(db, `K${r}`, `IF(AND(H${r}>0,F${r}>0),"Loan open + weekly dues pending (rule 4b)",IF(F${r}>0,"Weekly dues pending",IF(G${r}>0,"Fine due","")))`);
  }
  db.cf.push({ ref: 'F23:F33', expr: 'F23>0', fill: 'FFFFC7CE', font: 'FF9C0006' },
    { ref: 'G23:G33', expr: 'G23>0', fill: 'FFFFEB9C', font: 'FF9C5700' },
    { ref: 'K23:K33', expr: 'K23<>""', fill: 'FFFFC7CE', font: 'FF9C0006' },
    { ref: 'K6:K15', expr: 'LEFT(K6,7)="OVERDUE"', fill: 'FFFF0000', font: 'FFFFFFFF' },
    { ref: 'B11', expr: 'B11<0', fill: 'FFFF0000', font: 'FFFFFFFF' });
  db.protect.push('A1:K40');

  // ───────────────────────── 11. Onam_Settlement
  const on = S('Onam_Settlement', { freeze: { x: 2, y: 13 } });
  Object.assign(on.widths, { A: 44, B: 16, C: 10, D: 13, E: 14, F: 15, G: 14, H: 15, I: 13, J: 15, K: 15, L: 12, M: 14 });
  put(on, 'A1', 'Onam settlement', { title: true });
  const ob = [
    ['Onam settlement date', `${ST}$B$3`, FMT.DATE],
    ['Interest collected up to Onam', `SUMIFS(${RP('D')},${RP('A')},"<="&B2)`, FMT.CUR],
    ['Fines collected up to Onam', `SUMIFS(${PL('C')},${PL('H')},"Fine",${PL('A')},"<="&B2)`, FMT.CUR],
    ['Expenses up to Onam', `SUMIFS(${EX('C')},${EX('A')},"<="&B2)`, FMT.CUR],
    ['Net profit (interest + fines − expenses)', 'B3+B4-B5', FMT.CUR],
    ['Profit shares of exited members (to exit date)', 'SUM(F14:F24)', FMT.CUR2],
    ['Active members', 'COUNTIFS(Members!$B$2:$B$12,"<>",Members!$E$2:$E$12,"<>Exited")', FMT.INT],
    ['Profit share per active member', 'IF(B8=0,0,ROUND((B6-B7)/B8,2))', FMT.CUR2],
    ['Cash in pool now (Dashboard)', 'Dashboard!B11', FMT.CUR],
    ['Difference: cash − total payable (0 once all loans are closed)', 'B10-SUM(H14:H24)', FMT.CUR2],
  ];
  ob.forEach(([l, f, fmt], i) => { put(on, `A${2 + i}`, l); F(on, `B${2 + i}`, f, { fmt, bold: i === 4 || i === 7 }); });
  [['A', 'Member'], ['B', 'ID'], ['C', 'Status'], ['D', 'Exit date'], ['E', 'Principal paid'], ['F', 'Profit to exit date (exited only)'], ['G', 'Equal profit share'],
    ['H', 'Total payable'], ['I', 'Choice'], ['J', 'Pay out at Onam'], ['K', 'Carry to next year'], ['L', 'Fines still due'], ['M', 'Loan balance (principal + interest)']]
    .forEach(([c, t]) => put(on, `${c}13`, t, { hdr: c === 'I' ? 'input' : 'auto' }));
  for (let i = 0; i < 11; i++) {
    const r = 14 + i, m = 2 + i;
    F(on, `A${r}`, `Members!B${m}`); F(on, `B${r}`, `Members!A${m}`); F(on, `C${r}`, `Members!E${m}`);
    F(on, `D${r}`, `IF(Members!F${m}="","",Members!F${m})`, { fmt: FMT.DATE });
    F(on, `E${r}`, `SUMIFS(${PL('C')},${PL('B')},A${r},${PL('H')},"<>Fine")`, { fmt: FMT.CUR });
    F(on, `F${r}`, `IF(C${r}<>"Exited","",IF(D${r}="","Set exit date",MAX(0,ROUND((SUMIFS(${RP('D')},${RP('A')},"<="&D${r})+SUMIFS(${PL('C')},${PL('H')},"Fine",${PL('A')},"<="&D${r})-IF(${ST}$B$16="Yes",SUMIFS(${EX('C')},${EX('A')},"<="&D${r}),0))/${members},2))))`, { fmt: FMT.CUR2 });
    F(on, `G${r}`, `IF(A${r}="","",IF(C${r}="Exited",IF(ISNUMBER(F${r}),F${r},0),$B$9))`, { fmt: FMT.CUR2 });
    F(on, `H${r}`, `IF(A${r}="","",E${r}+G${r})`, { fmt: FMT.CUR2, bold: true });
    put(on, `I${r}`, demo && i === 2 ? 'Roll over' : null, { input: true });
    F(on, `J${r}`, `IF(A${r}="","",IF(AND(I${r}="Roll over",C${r}<>"Exited"),G${r},H${r}))`, { fmt: FMT.CUR2 });
    F(on, `K${r}`, `IF(A${r}="","",IF(AND(I${r}="Roll over",C${r}<>"Exited"),E${r},0))`, { fmt: FMT.CUR });
    F(on, `L${r}`, `Fines!E${3 + i}`, { fmt: FMT.CUR });
    F(on, `M${r}`, `SUMIFS(${LN('N')},${LN('B')},A${r})+SUMIFS(${LN('Q')},${LN('B')},A${r},${LN('J')},"Open")`, { fmt: FMT.CUR });
  }
  put(on, 'A26', 'Exited members (rule 5d): principal paid + (interest + fines [− expenses, per Settings B16] collected up to the exit date) ÷ member count (never below ₹0). Exited members are always paid out. The rest of the profit is split equally among active members. Clear fines and loan balances (columns L and M) before paying out.', { note: true });
  on.dv.push({ ref: 'I14:I24', list: '"Withdraw,Roll over"' });
  on.cf.push({ ref: 'L14:M24', expr: 'L14>0', fill: 'FFFFC7CE', font: 'FF9C0006' });
  on.protect.push('A1:H24', 'J13:M24', 'I13');

  // ───────────────────────── Rules (Malayalam)
  const ru = S('Rules', { freeze: { x: 0, y: 1 } });
  ru.widths.A = 120;
  RULES_ML.forEach((line, i) => put(ru, `A${i + 1}`, line.text, { wrap: true, ...(line.kind === 'title' ? { title: true } : line.kind === 'h' ? { section: true } : {}) }));
  ru.protect.push(`A1:A${RULES_ML.length}`);

  // ───────────────────────── Guide
  const gd = S('Guide', {});
  gd.widths.A = 120;
  GUIDE.forEach((line, i) => put(gd, `A${i + 1}`, line.text, { wrap: true, ...(line.kind === 'title' ? { title: true } : line.kind === 'h' ? { section: true } : {}) }));
  gd.protect.push(`A1:A${GUIDE.length}`);

  if (demo) addDemoData({ pl, ln, rpS, ex, put, serial });
  return sheets;
}

function addDemoData({ pl, ln, rpS, ex, put }) {
  const pays = []; // [date, member, amount, mode, ref, type, note]
  const sundays = []; for (let k = 0; k < 15; k++) sundays.push(serial('2026-12-06') + 7 * k); // 06-Dec … 14-Mar
  const upi = (i) => `UPI${String(410000 + i)}`;
  sundays.forEach((d) => pays.push([d, 'Anand', 250, 'UPI', '', 'Contribution']));                          // on time every week
  [['2026-12-06', 1000], ['2027-01-03', 1250], ['2027-02-07', 1000], ['2027-03-07', 1000]]                   // pays each month in its 1st week
    .forEach(([d, a]) => pays.push([serial(d), 'Biju', a, 'Cash', '', 'Contribution', 'Month in advance']));
  pays.push([serial('2026-12-20'), 'Deepu', 750, 'UPI', '', 'Contribution', 'Weeks 1–3 together']);         // wk1 14 d late → ₹25
  sundays.slice(3, 12).forEach((d) => pays.push([d, 'Deepu', 250, 'UPI', '', 'Contribution']));             // then stops after 28-Feb
  pays.push([serial('2027-01-03'), 'Deepu', 25, 'Cash', '', 'Fine', 'Fine for week 1']);
  sundays.slice(0, 9).forEach((d) => pays.push([d, 'Faizal', 250, 'Cash', '', 'Contribution']));
  pays.push([serial('2027-02-22'), 'Faizal', 750, 'Cash', '', 'Contribution', 'Weeks 10–12']);               // wk10 15 d → ₹50, wk11 8 d → ₹25
  sundays.slice(12).forEach((d) => pays.push([d, 'Faizal', 250, 'Cash', '', 'Contribution']));
  ['Gokul', 'Hari', 'Jobin', 'Kiran', 'Manu', 'Nithin'].forEach((n) => sundays.forEach((d) => pays.push([d, n, 250, 'UPI', '', 'Contribution'])));
  sundays.slice(0, 9).forEach((d) => pays.push([d, 'Rahul', 250, 'Cash', '', 'Contribution']));             // exits 01-Feb-2027
  pays.sort((a, b) => a[0] - b[0]);
  pays.forEach((p, i) => {
    const r = i + 2;
    put(pl, `A${r}`, p[0]); put(pl, `B${r}`, p[1]); put(pl, `C${r}`, p[2]); put(pl, `D${r}`, p[3]);
    put(pl, `E${r}`, p[3] === 'UPI' ? upi(i) : ''); put(pl, `H${r}`, p[5]); if (p[6]) put(pl, `G${r}`, p[6]);
  });
  const loans = [['Gokul', '2027-01-10', 10000, 'Normal'], ['Hari', '2027-01-17', 15000, 'Medical'], ['Kiran', '2027-02-14', 14000, 'Urgent'], ['Manu', '2027-02-14', 6000, 'Normal']];
  loans.forEach(([m, d, a, p], i) => { const r = i + 2; put(ln, `B${r}`, m); put(ln, `C${r}`, serial(d)); put(ln, `D${r}`, a); put(ln, `H${r}`, p); });
  const reps = [['2027-01-15', 'L001', 10000, 100, 'UPI'], ['2027-02-06', 'L002', 7500, 0, 'Cash'], ['2027-03-03', 'L002', 7500, 1125, 'Cash']];
  reps.forEach(([d, id, pr, it, mode], i) => { const r = i + 2; put(rpS, `A${r}`, serial(d)); put(rpS, `B${r}`, id); put(rpS, `C${r}`, pr); put(rpS, `D${r}`, it); put(rpS, `I${r}`, mode); });
  [['2026-12-10', 'Letter pad printing', 350, 'Anand'], ['2027-01-05', 'Stationery (register, pens)', 120, 'Anand']]
    .forEach(([d, t, a, by], i) => { const r = i + 2; put(ex, `A${r}`, serial(d)); put(ex, `B${r}`, t); put(ex, `C${r}`, a); put(ex, `D${r}`, by); });
}

const L = (text, kind) => ({ text, kind });
export const RULES_ML = [
  L("90's ക്ലബ്ബ് ഫണ്ട്: പ്രവർത്തന നിയമങ്ങൾ", 'title'),
  L('ഫണ്ടിന്റെ സുതാര്യവും സൗഹൃദപരവുമായ നടത്തിപ്പിനായി എല്ലാ അംഗങ്ങളും പാലിക്കേണ്ട നിയമങ്ങൾ:'),
  L('1. പൊതുനിയമങ്ങൾ', 'h'),
  L('1(a). കാശിന്റെ പേരിൽ സൗഹൃദത്തിന് ഒരിക്കലും വിള്ളൽ ഉണ്ടാവരുത്. ഫണ്ടുമായി ബന്ധപ്പെട്ട് ഏതെങ്കിലും തരത്തിൽ പ്രശ്നങ്ങളോ അഭിപ്രായവ്യത്യാസങ്ങളോ ഉണ്ടാവുകയാണെങ്കിൽ, എല്ലാവരും ഒരുമിച്ച് സംസാരിച്ച് സൗഹാർദ്ദപരമായി പരിഹാരം കാണണം.'),
  L('1(b). ഫണ്ട് കൈകാര്യം ചെയ്യുന്ന വ്യക്തിക്ക് ഏതെങ്കിലും തരത്തിലുള്ള അസൗകര്യങ്ങളോ വ്യക്തിപരമായ തിരക്കുകളോ ഉണ്ടായാൽ, മറ്റൊരു അംഗം ആ ഉത്തരവാദിത്തം ഏറ്റെടുത്ത് ഫണ്ട് കൈകാര്യം ചെയ്യേണ്ടതാണ്.'),
  L('1(c). ഫണ്ടുമായി ബന്ധപ്പെട്ട കണക്കുകളോ മറ്റ് വിവരങ്ങളോ ഗ്രൂപ്പ് അംഗങ്ങളല്ലാത്ത മറ്റാരുമായും പങ്കുവെയ്ക്കാൻ (Share ചെയ്യാൻ) പാടില്ല.'),
  L('1(d). ഫണ്ടിലേക്ക് പുതുതായി ഒരു അംഗത്തെ ഉൾപ്പെടുത്തണമെങ്കിൽ, നിലവിലുള്ള എല്ലാ അംഗങ്ങളുടെയും പൂർണ്ണ അനുവാദം നിർബന്ധമായും വാങ്ങിയിരിക്കണം.'),
  L('1(e). വ്യക്തിബന്ധങ്ങളുടെ അടിസ്ഥാനത്തിൽ ഫണ്ടുമായി ബന്ധപ്പെട്ട കാര്യങ്ങളിൽ യാതൊരു തരത്തിലുള്ള വിവേചനമോ പക്ഷപാതമോ അനുവദിക്കുന്നതല്ല. എല്ലാ അംഗങ്ങൾക്കും ഒരേ നിയമങ്ങളായിരിക്കും ബാധകം.'),
  L('1(f). ഫണ്ടുമായി ബന്ധപ്പെട്ട കാര്യങ്ങൾ മാത്രം പങ്കുവെയ്ക്കാനാണ് (Share ചെയ്യാനാണ്) ഈ ഗ്രൂപ്പ്. മറ്റ് വിഷയങ്ങളോ അനാവശ്യ മെസ്സേജുകളോ ഈ ഗ്രൂപ്പിൽ അനുവദിക്കുന്നതല്ല.'),
  L('1(g). ഫണ്ടിന്റെ നിയമങ്ങളിൽ (Rules) എന്തെങ്കിലും മാറ്റം കൊണ്ടുവരുന്നത് എല്ലാ അംഗങ്ങളുടെയും അറിവോടും സമ്മതത്തോടും കൂടി മാത്രമായിരിക്കണം.'),
  L('1(h). ഫണ്ട് കൈകാര്യം ചെയ്യുന്നതിന് ആവശ്യമായ ചെലവുകൾ (സ്റ്റേഷനറി, ലെറ്റർ പാഡ് മുതലായവ) ഫണ്ടിൽ നിന്ന് തന്നെ കണ്ടെത്തേണ്ടതാണ്.'),
  L('2. പ്രതിവാര വിഹിതവും ട്രാക്കിംഗും', 'h'),
  L('2(a). 11 അംഗങ്ങളിൽ ഓരോരുത്തരും എല്ലാ ആഴ്ചയും ഞായറാഴ്ച രാത്രി 9.00 മണിക്ക് മുമ്പായി UPI വഴിയോ നേരിട്ടോ 250 രൂപ ഫണ്ട് കൈകാര്യം ചെയ്യുന്ന വ്യക്തിക്ക് നൽകിയിരിക്കണം.'),
  L('2(b). ആഴ്ചതോറും ഉള്ള വരി സംഖ്യ ഒറ്റ തവണ ആയി അടക്കാവുന്നത് ആണ് (250*4=1000 എന്ന രീതിയിൽ).'),
  L('2(c). ഇത് വഴി ഓരോ ആഴ്ചയും 2,750 രൂപ പൂളിലേക്ക് ചേർക്കപ്പെടുന്നു. ഓരോ പേയ്മെന്റും ലോണും തിരിച്ചടവും പങ്കിട്ട ഒരു ഗൂഗിൾ ഷീറ്റിൽ രേഖപ്പെടുത്തുന്നതിനാൽ സംഘാംഗങ്ങൾക്കെല്ലാം പൂർണ്ണ സുതാര്യത ഉണ്ടായിരിക്കും.'),
  L('2(d). ഓൺലൈൻ വഴി (UPI) ഇടപാടുകൾ നടത്തുന്നവർ, പണമടച്ചതിന്റെ സ്ക്രീൻഷോട്ട് (Screenshot) ഫണ്ട് കൈകാര്യം ചെയ്യുന്ന വ്യക്തിക്ക് നിർബന്ധമായും അയച്ചിരിക്കണം. ഫണ്ട് പിരിയുന്നതുവരെ സ്ക്രീൻഷോട്ട് ഫണ്ട് കൈകാര്യം ചെയ്യുന്ന വ്യക്തി കൈവശം വയ്ക്കേണ്ടതാണ്.'),
  L('3. വായ്പ എടുക്കുന്നതിനുള്ള മാർഗ്ഗനിർദ്ദേശങ്ങൾ', 'h'),
  L('3(a). പണമാവശ്യമുള്ള അംഗങ്ങൾക്ക് ആദ്യം വരുന്നവർക്ക് ആദ്യം എന്ന അടിസ്ഥാനത്തിൽ ലഭ്യമായ പൂളിൽ നിന്ന് വായ്പ ആവശ്യപ്പെടാം.'),
  L('3(b). മറ്റുള്ളവർക്കും പണം ലഭ്യമാണെന്ന് ഉറപ്പാക്കാൻ, ഒരു അംഗത്തിന് ഒരു സമയം പരമാവധി ലഭ്യമായ പൂളിന്റെ 65% വരെ മാത്രമേ കടമെടുക്കാനാകൂ.'),
  L('3(c). ഒരേ ആഴ്ചയിൽ ഒന്നിലധികം അംഗങ്ങൾക്ക് പണം ആവശ്യമുണ്ടെങ്കിൽ, അടിയന്തിര വ്യക്തിഗത അല്ലെങ്കിൽ മെഡിക്കൽ ആവശ്യങ്ങൾക്കാണ് മുൻഗണന നൽകുന്നത്. (എല്ലാവരുടെയും തീരുമാന പ്രകാരം)'),
  L('4. പലിശയും തിരിച്ചടവും പിഴയും ഉത്തരവാദിത്തവും', 'h'),
  L('4(a). ഫണ്ടിൽ നിന്നും എടുക്കുന്ന തുക അതേ ആഴ്ചയിൽ (7 ദിവസത്തിനുള്ളിൽ) തന്നെ തിരിച്ചടച്ചാൽ തുകയുടെ 1% പലിശ നൽകണം. എന്നാൽ രണ്ടാമത്തെ ആഴ്ച മുതൽ പ്രതിമാസം തുകയുടെ 5% എന്ന നിരക്കിൽ പലിശ ഈടാക്കുന്നതാണ്.'),
  L('4(b). വായ്പ നിലനിൽക്കുമ്പോഴും, കടം വാങ്ങിയയാൾ അവരുടെ സാധാരണ പ്രതിവാര വിഹിതമായ 250 രൂപ നൽകണം.'),
  L('4(c). മറ്റ് അംഗങ്ങൾക്കും പണം ലഭിക്കുന്നതിനായി വായ്പത്തുക 2 മുതൽ 3 മാസത്തിനുള്ളിൽ (പരമാവധി 100 ദിവസത്തിനുള്ളിൽ) തീർപ്പാക്കണം.'),
  L('4(d). ആഴ്ചയിലെ അടവ് സംഖ്യയായ ₹250 അടയ്ക്കാൻ വിട്ടുപോയാൽ ആദ്യത്തെ ആഴ്ച പിഴയോ പലിശയോ ഉണ്ടായിരിക്കുന്നതല്ല. എന്നാൽ രണ്ടാമത്തെ ആഴ്ച മുതൽ ആഴ്ചയിൽ ₹25 വീതം പിഴ (Fine) ഈടാക്കുന്നതാണ്.'),
  L('4(e). ഒരു മാസത്തെ മുഴുവൻ പ്രതിവാര വിഹിതവും ആ മാസത്തിന്റെ ആദ്യ ആഴ്ച തന്നെ ഒരുമിച്ച് അടയ്ക്കുകയാണെങ്കിൽ പിഴ ഈടാക്കുന്നതല്ല. എന്നാൽ ആദ്യ ആഴ്ചയ്ക്ക് ശേഷമുള്ള ദിവസങ്ങളിലോ ആഴ്ചകളിലോ ആണ് തുക അടയ്ക്കുന്നതെങ്കിൽ, അതുവരെ പിന്നിട്ട ആഴ്ചകളിലെ കുടിശ്ശികയ്ക്ക് കൃത്യമായി പിഴ ഈടാക്കുന്നതാണ്.'),
  L('4(f). UPI പേയ്മെന്റുകൾ ശേഖരിക്കാനും ലോണുകൾ വിതരണം ചെയ്യാനും ലെഡ്ജർ അപ്ഡേറ്റ് ചെയ്യാനും ഗ്രൂപ്പ് ഒരു വ്യക്തിയെ (ഓരോ 3 മാസം കൂടുമ്പോഴും മാറ്റാം) നിയമിക്കും (ആവശ്യമെങ്കിൽ മാത്രം).'),
  L('5. വർഷാവസാന സെറ്റിൽമെന്റും ലാഭവിഹിതവും', 'h'),
  L('5(a). എല്ലാ വർഷവും ഓണത്തിന് ഫണ്ട് കണക്കെടുത്ത് പിരിയുന്നതായിരിക്കും.'),
  L('5(b). വർഷം മുഴുവനും ശേഖരിച്ച മൊത്തം പലിശയും പിഴയും 11 അംഗങ്ങൾക്കും ലാഭവിഹിതമായി തുല്യമായി വിതരണം ചെയ്യും.'),
  L('5(c). അംഗങ്ങൾക്ക് അവരുടെ അടിസ്ഥാന തുക പിൻവലിക്കാനോ അല്ലെങ്കിൽ അടുത്ത വർഷത്തെ ഫണ്ട് തുടങ്ങാനായി നിലനിർത്താനോ തീരുമാനിക്കാം.'),
  L('5(d). ഏതെങ്കിലും അംഗം ഫണ്ട് ഇടയ്ക്ക് വെച്ച് നിർത്തി പിന്മാറുന്ന പക്ഷം, അതുവരെ അടച്ച തുക യാതൊരു കാരണവശാലും ഉടനെ തിരികെ നൽകുന്നതല്ല. ഓണത്തിന് ഫണ്ട് പിരിയുമ്പോൾ മാത്രമേ അയാൾ അടച്ച ആകെ തുകയോടൊപ്പം, ഫണ്ട് നിർത്തിയ തീയതി വരെ ഗ്രൂപ്പിന് ലഭിച്ച പലിശയുടെയും പിഴയുടെയും അർഹമായ വിഹിതം കൂടി ചേർത്ത് നൽകുകയുള്ളൂ.'),
  L('അംഗങ്ങളുടെ സമ്മതപത്രവും ഒപ്പും', 'h'),
  L('90s ക്ലബ്ബ് ഫണ്ടിന്റെ സുതാര്യവും സൗഹൃദപരവുമായ നടത്തിപ്പിനായി മുകളിൽ പറഞ്ഞിരിക്കുന്ന (നിയമം 5d വരെയുള്ള) എല്ലാ നിയമങ്ങളും നിബന്ധനകളും ഞാൻ വായിച്ചു മനസ്സിലാക്കിയിട്ടുണ്ട്. ഫണ്ടിന്റെ വളർച്ചയ്ക്കും നമ്മുടെ സൗഹൃദത്തിന്റെ കെട്ടുറപ്പിനും വേണ്ടി ഈ നിയമങ്ങൾ പൂർണ്ണമായും സത്യസന്ധമായും പാലിക്കുമെന്ന് ഇതിനാൽ ഉറപ്പുനൽകുന്നു. ഇതിന് സാക്ഷ്യമായി ചുവടെ ഒപ്പുവെയ്ക്കുന്നു.'),
  L('(ഓരോ അംഗവും ഒപ്പുവെച്ച തീയതി Members ടാബിലെ "Rule-sign date" കോളത്തിൽ രേഖപ്പെടുത്തിയിട്ടുണ്ട്.)'),
];

export const GUIDE = [
  L('How the Fund Handler uses this ledger', 'title'),
  L('Header colours: blue = you type here · grey = automatic (formula, do not type). Formula cells show a warning if you try to edit them.'),
  L('Every member can view every tab. Only the Fund Handler edits. Never share this sheet outside the 11 members (rule 1c).'),
  L('Record a weekly payment', 'h'),
  L('1. Payments_Log → first empty row. Date = the day the money arrived (not the week it is for). Member = pick from the list. Amount = rupees received (₹250 × number of weeks, e.g. ₹1,000 for 4 weeks).'),
  L('2. Mode = UPI or Cash. For UPI, paste the UPI reference or the screenshot link (Drive) in "UPI ref / screenshot link". The Check column turns red until this is filled.'),
  L('3. Type = Contribution (leave blank = Contribution). Weeks covered fills itself. Weekly_Grid applies the money to the member\'s oldest unpaid week first; Fines and Dashboard update automatically.'),
  L('4. A fine payment is a separate row with Type = Fine (Weeks covered stays empty). It reduces "Fine still due" on the Fines tab.'),
  L('Record a loan', 'h'),
  L('1. Check Dashboard → "Max loanable right now". If two members ask in the same week, the group decides; Medical/Urgent come first (rule 3c).'),
  L('2. Loans → first empty row: Member, Date taken, Amount, Priority reason. Loan ID, available pool on that date, 65% cap, due date (+100 days), status and interest fill themselves.'),
  L('3. If "Over-cap check" turns red (OVER CAP), the amount is above 65% of the available pool: reduce it before paying out.'),
  L('Record a repayment', 'h'),
  L('1. Look at Loans → "Interest due" for that loan (for an open loan this is "if fully settled today": 1% within 7 days, otherwise 5% per started 30-day month on the outstanding principal).'),
  L('2. Repayments → first empty row: Date, Loan ID (from the list), Principal repaid, Interest paid, Mode, UPI ref. Partial principal repayments are fine; interest is usually collected with the final repayment.'),
  L('3. "Interest balance after this row" and "Principal outstanding after this row" show what is still owed. The loan becomes Closed when both reach ₹0.'),
  L('Other tasks', 'h'),
  L('Expense: Expenses tab, one row per bill, with a receipt link. Handler change (every 3 months): close the old row in Handlers with a To date and add a new row. Member exit: Members → Status = Exited and Exit date; nothing is paid back until Onam (rule 5d).'),
  L('Onam: Onam_Settlement → each member picks Withdraw or Roll over in the Choice column. Clear fines and loan balances first. "Difference" should be ₹0 once every loan is closed.'),
  L('Do not insert, delete or sort rows on Loans (Loan IDs come from the row number). On the other tabs, add new rows at the bottom; do not delete rows.'),
];
