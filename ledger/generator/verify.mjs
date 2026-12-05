import ExcelJS from 'exceljs'; import { HyperFormula } from 'hyperformula';
const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(process.argv[2]);
const data = {}; let nf = 0, ndv = 0, ncf = 0;
wb.eachSheet(ws => { const g = []; ws.eachRow({ includeEmpty: false }, (row, r) => { row.eachCell({ includeEmpty: false }, (c, col) => {
  (g[r-1] ??= [])[col-1] = c.formula ? (nf++, '=' + c.formula) : (c.value instanceof Date ? (c.value - Date.UTC(1899,11,30))/864e5 : c.value); }); });
  for (let i=0;i<g.length;i++) g[i] ??= []; data[ws.name] = g;
  ndv += Object.keys(ws.dataValidations.model).length; ncf += ws.conditionalFormattings.length; });
console.log('sheets', wb.worksheets.map(w=>w.name).join(','), '\nformulas', nf, 'dv cells', ndv, 'cf blocks', ncf);
const hf = HyperFormula.buildFromSheets(data, { licenseKey: 'gpl-v3', useArrayArithmetic: true });
let errs = 0; for (const n of hf.getSheetNames()) { const v = hf.getSheetValues(hf.getSheetId(n)); v.forEach((row,r)=>row.forEach((x,c)=>{ if (x && typeof x==='object' && x.type) { errs++; if (errs<5) console.log(n, r+1, c+1, x.type, x.message); } })); }
const g = (s,r,c)=>hf.getCellValue({sheet:hf.getSheetId(s),row:r,col:c});
console.log('errors', errs, '| cash', g('Dashboard',10,1), '| contributions', g('Dashboard',4,1), '| net profit', g('Dashboard',14,1), '| handler', g('Dashboard',2,1));
