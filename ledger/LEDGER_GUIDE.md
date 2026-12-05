# 90's Club Fund – Ledger: setup, daily use and formula reference

Files in this folder:

| File | What it is |
|---|---|
| `90's Club Fund – Ledger.xlsx` | The real ledger: empty logs, 11 placeholder member names. |
| `90's Club Fund – Ledger (DEMO).xlsx` | The same ledger with 3 months of made-up data, to show the colours, fines and loan maths working. Do not share it as the real ledger. |
| `setup_protection.gs` | Apps Script: warning-only protection on every formula cell, and locked-down sharing. |
| `generator/` | Node scripts that build the files (`npm i exceljs hyperformula`, then `node build.mjs <out-dir>`); `test.mjs` checks the maths. |

## 1. Put it in Google Sheets (one time, done by the Fund Handler)

1. Google Drive → **New → File upload** → `90's Club Fund – Ledger.xlsx`. Open it → **File → Save as Google Sheets**. The sheet title is "90's Club Fund – Ledger". Delete the uploaded .xlsx copy.
2. **Settings tab:** set *Fund start date* (must be the first due Sunday) and the real *Onam settlement date*. Both are placeholders now (06-Dec-2026 and 12-Sep-2027). Leave the other values unless the group changes a rule.
3. **Members tab:** type the 11 real names, phone numbers, join dates and rule-sign dates **before** recording anything. Names are what every tab matches on, so don't rename a member later.
4. **Handlers tab:** first row = today's handler, From date = fund start date.
5. **Extensions → Apps Script** → paste `setup_protection.gs` → put the members' emails in `MEMBER_EMAILS` (optional) → run `setupLedger` → allow the permissions. This:
   - adds **warning-only** protection to every formula cell (the handler gets a warning before overwriting one);
   - turns off "anyone with the link" sharing and stops editors re-sharing;
   - adds the listed members as **Viewers**.
6. **Share** (if you didn't use `MEMBER_EMAILS`): add only the other 10 members, role **Viewer**. Nobody else (rule 1c). No tab is hidden and no range is protected from viewing, so every member sees everything.

## 2. Day-to-day: what the handler types

Blue headers mean you type there. Grey headers are formulas: don't type in them.

**A weekly payment:** in **Payments_Log**, fill the next empty row:
- **Date** money received.
- **Member** (dropdown).
- **Amount**, e.g. ₹250, or ₹1,000 for 4 weeks.
- **Mode**: UPI or Cash.
- **UPI ref / screenshot link** (required for UPI; the *Check* column stays red until it's filled).
- **Type**: leave as Contribution.

*Weeks covered* fills itself. **Weekly_Grid** applies the money to the member's oldest unpaid week first. **Fines** and **Dashboard** update by themselves.

**A fine payment:** a separate row in Payments_Log with **Type = Fine**. It reduces *Fine still due* for that member.

**A loan:**
1. Check **Dashboard → Max loanable right now**. If two members ask in the same week, Medical/Urgent go first by group decision (rule 3c).
2. In **Loans**, fill the next row: **Member**, **Date taken**, **Amount**, **Priority reason**.
3. The Loan ID, available pool on that date, 65% cap, over-cap check, due date (+100 days), status, days outstanding and interest fill themselves.
4. If **Over-cap check** shows red **OVER CAP**, lower the amount before paying out.

**A repayment:**
1. Look up the loan's **Interest due** on **Loans**. For an open loan this is the amount "if fully settled today".
2. In **Repayments**, fill the next row: **Date**, **Loan ID** (dropdown), **Principal repaid**, **Interest paid**, Mode, UPI ref.
3. *Interest balance after this row* and *Principal outstanding after this row* show what's still owed. The loan turns **Closed** when both are ₹0.

Partial repayments are fine.

**Other tasks:**
- **Expense:** a row in **Expenses** with a receipt link.
- **Handler change** (every 3 months): give the old row in **Handlers** a To date and add a new row.
- **Member leaving:** set **Members → Status = Exited** and **Exit date**. Nothing is paid back until Onam (rule 5d).
- **Onam:** in **Onam_Settlement**, set each member's **Choice** (Withdraw / Roll over). Clear fines and loan balances first.

Don't insert, delete or sort rows on **Loans**: Loan IDs come from the row number. On every input tab, add rows at the bottom.

## 3. How the rules are worked out

| Rule | How the sheet does it |
|---|---|
| Weekly ₹250, due Sunday | Week *k* is due on Start date + 7·(k−1), up to the Onam date (53 columns available). A payment dated on the due Sunday counts as on time. The 9 PM cut-off is noted but not tracked, because only dates are recorded. |
| Advance / lump payments | Each payment covers Amount ÷ 250 weeks. A running total per member (Payments_Log I/J) decides which weeks each payment covers, oldest unpaid week first. |
| Late fine | For each member-week: weeks late = days from the due Sunday to the paid date (or to today if still unpaid) ÷ 7, rounded up. Fine = ₹25 × max(0, weeks late − 1). Unpaid weeks keep adding to the fine every week until paid. |
| Whole month paid in week 1 | A week's fine is 0 if every week due in that calendar month was paid on or before the 7th of that month. |
| 65% cap | Available pool on the loan date = all money received up to that date (contributions, fines, interest, principal repaid) − expenses − earlier loans. Cap = 65% of that, rounded down. |
| Interest | Fully repaid within 7 days of the loan date: 1% of the amount. Otherwise, 5% for each started 30-day month, charged on the principal still outstanding when that month starts. Example: ₹15,000 on 17-Jan, ₹7,500 back on day 20, ₹7,500 on day 45 → 750 + 375 = ₹1,125. |
| 100-day limit | Due date = date taken + 100. Flags: "Due in N days" within 14 days of the due date, red **OVERDUE** after 100 days, "Repaid after 100 days" for late closures. |
| Borrower keeps paying ₹250 | Dashboard alert: "Loan open + weekly dues pending". |
| Profit | Interest collected + fines collected − expenses (cash basis). |
| Exited member (5d) | Principal paid + (interest + fines − expenses collected up to the exit date) ÷ 11, never below ₹0. The rest of the profit is split equally among active members, so the total paid out always equals the total profit. Settings B16 controls whether expenses are deducted from an exited member's share; rule 5(d) itself mentions only interest and fines. |

## 4. Formula reference (row 2 / first member row; the same pattern repeats down each column)

### Settings

| Cell | Column / figure | Formula |
|---|---|---|
| B15 | As-of date (today) | `=TODAY()` |
| B17 | Weekly pool inflow (auto) | `=B4*B5` |

### Payments_Log

| Cell | Column / figure | Formula |
|---|---|---|
| F2 | Weeks covered | `=IF(OR(C2="",H2="Fine"),"",C2/Settings!$B$4)` |
| I2 | Cum. weeks after (helper) | `=IF(OR(B2="",C2="",H2="Fine"),0,SUMPRODUCT((Payments_Log!$B$2:$B$1001=B2)*(Payments_Log!$H$2:$H$1001<>"Fine")*((Payments_Log!$A$2:$A$1001<A2)+(Payments_Log!$A$2:$A$1001=A2)*(ROW(Payments_Log!$A$2:$A$1001)<=ROW(A2))),Payments_Log!$C$2:$C$1001)/Settings!$B$4)` |
| J2 | Cum. weeks before (helper) | `=IF(I2=0,0,I2-C2/Settings!$B$4)` |
| K2 | Check | `=IF(B2="","",IF(A2="","Enter the date",IF(AND(D2="UPI",E2=""),"Add UPI ref / screenshot",IF(AND(H2<>"Fine",MOD(C2,Settings!$B$4)<>0),"Not a multiple of weekly amount","OK"))))` |

### Weekly_Grid

| Cell | Column / figure | Formula |
|---|---|---|
| D2 | Due Sunday (row 2) | `=IF(Settings!$B$2+7*(D$1-1)>Settings!$B$3,"",Settings!$B$2+7*(D$1-1))` |
| C3 | Weeks paid | `=IF(B3="","",SUMIFS(Payments_Log!$C$2:$C$1001,Payments_Log!$B$2:$B$1001,B3,Payments_Log!$H$2:$H$1001,"<>Fine")/Settings!$B$4)` |
| D16 | Paid-on date helper (rows 16–26) | `=IF(OR(D$2="",$B16=""),"",IFERROR(1/(1/SUMPRODUCT((Payments_Log!$B$2:$B$1001=$B16)*(Payments_Log!$J$2:$J$1001<D$1)*(Payments_Log!$I$2:$I$1001>=D$1)*Payments_Log!$A$2:$A$1001)),""))` |
| D3 | Week status cell (rows 3–13) | `=IF(OR(D$2="",$B3=""),"",IF(D16<>"",IF(D16<=D$2,"Paid","Late"),IF(AND(Members!$F2<>"",D$2>Members!$F2),"Exited",IF(D$2<Settings!$B$15,"Due",""))))` |

### Fines

| Cell | Column / figure | Formula |
|---|---|---|
| F2 | Due Sunday (row 2) | `=Weekly_Grid!D$2` |
| F3 | Fine for one member-week (F3:BF13) | `=IF(F$2="","",IF(COUNTIFS(Weekly_Grid!$D$2:$BD$2,">="&DATE(YEAR(F$2),MONTH(F$2),1),Weekly_Grid!$D$2:$BD$2,"<="&EOMONTH(F$2,0),Weekly_Grid!$D16:$BD16,">0",Weekly_Grid!$D16:$BD16,"<="&(DATE(YEAR(F$2),MONTH(F$2),1)+6))=COUNTIFS(Weekly_Grid!$D$2:$BD$2,">="&DATE(YEAR(F$2),MONTH(F$2),1),Weekly_Grid!$D$2:$BD$2,"<="&EOMONTH(F$2,0)),0,IF(Weekly_Grid!D16<>"",MAX(0,ROUNDUP((Weekly_Grid!D16-F$2)/7,0)-Settings!$B$12)*Settings!$B$11,IF(OR(F$2>=Settings!$B$15,AND(Members!$F2<>"",F$2>Members!$F2)),0,MAX(0,ROUNDUP((Settings!$B$15-F$2)/7,0)-Settings!$B$12)*Settings!$B$11))))` |
| C3 | Total fines | `=SUM(F3:BF3)` |
| D3 | Fine paid | `=IF(B3="",0,SUMIFS(Payments_Log!$C$2:$C$1001,Payments_Log!$B$2:$B$1001,B3,Payments_Log!$H$2:$H$1001,"Fine"))` |
| E3 | Fine still due | `=C3-D3` |

### Loans

| Cell | Column / figure | Formula |
|---|---|---|
| A2 | Loan ID | `=IF(B2="","","L"&RIGHT("00"&(ROW()-1),3))` |
| E2 | Available pool on that date | `=IF(A2="","",SUMIFS(Payments_Log!$C$2:$C$1001,Payments_Log!$A$2:$A$1001,"<="&C2)+SUMIFS(Repayments!$C$2:$C$501,Repayments!$A$2:$A$501,"<="&C2)+SUMIFS(Repayments!$D$2:$D$501,Repayments!$A$2:$A$501,"<="&C2)-SUMIFS(Expenses!$C$2:$C$301,Expenses!$A$2:$A$301,"<="&C2)-SUMIFS($D$2:$D$201,$C$2:$C$201,"<"&C2)-SUMIFS($D$1:D1,$C$1:C1,C2))` |
| F2 | 65% cap | `=IF(A2="","",ROUNDDOWN(MAX(0,E2)*Settings!$B$6,0))` |
| G2 | Over-cap check | `=IF(A2="","",IF(D2>F2,"OVER CAP","OK"))` |
| I2 | Due date | `=IF(A2="","",C2+Settings!$B$10)` |
| J2 | Status | `=IF(A2="","",IF(AND(N2<=0,Q2<=0),"Closed","Open"))` |
| K2 | Days outstanding | `=IF(A2="","",S2-C2)` |
| L2 | Overdue flag | `=IF(A2="","",IF(K2>Settings!$B$10,IF(N2>0,"OVERDUE (>"&Settings!$B$10&" days)","Repaid after "&Settings!$B$10&" days"),IF(AND(N2>0,I2-Settings!$B$15<=14),"Due in "&(I2-Settings!$B$15)&" days","")))` |
| M2 | Principal repaid | `=IF(A2="","",SUMIFS(Repayments!$C$2:$C$501,Repayments!$B$2:$B$501,A2))` |
| N2 | Principal outstanding | `=IF(A2="","",D2-M2)` |
| O2 | Interest due | `=IF(A2="","",ROUND(IF(S2-C2<=Settings!$B$8,Settings!$B$7*D2,Settings!$B$9*(T2*D2-SUMPRODUCT((Repayments!$B$2:$B$501=A2)*Repayments!$C$2:$C$501*(T2-ROUNDUP((Repayments!$A$2:$A$501-C2)/Settings!$B$14,0))*((T2-ROUNDUP((Repayments!$A$2:$A$501-C2)/Settings!$B$14,0))>0)))),0))` |
| P2 | Interest paid | `=IF(A2="","",SUMIFS(Repayments!$D$2:$D$501,Repayments!$B$2:$B$501,A2))` |
| Q2 | Interest balance | `=IF(A2="","",O2-P2)` |
| R2 | Principal cleared on (helper) | `=IF(A2="","",IF(N2<=0,SUMPRODUCT(MAX((Repayments!$B$2:$B$501=A2)*(Repayments!$C$2:$C$501>0)*Repayments!$A$2:$A$501)),""))` |
| S2 | Interest end date (helper) | `=IF(A2="","",IF(R2<>"",R2,Settings!$B$15))` |
| T2 | Months charged (helper) | `=IF(A2="","",MAX(1,ROUNDUP((S2-C2)/Settings!$B$14,0)))` |
| U2 | Open # (helper) | `=IF(J2="Open",COUNTIF(J$2:J2,"Open"),"")` |

### Repayments

| Cell | Column / figure | Formula |
|---|---|---|
| E2 | Interest due (loan) | `=IF(B2="","",INDEX(Loans!$O$2:$O$201,MATCH(B2,Loans!$A$2:$A$201,0)))` |
| F2 | Interest balance after this row | `=IF(B2="","",E2-SUMPRODUCT((Repayments!$B$2:$B$501=B2)*((Repayments!$A$2:$A$501<A2)+(Repayments!$A$2:$A$501=A2)*(ROW(Repayments!$A$2:$A$501)<=ROW(A2))),Repayments!$D$2:$D$501))` |
| G2 | Principal outstanding after this row | `=IF(B2="","",INDEX(Loans!$D$2:$D$201,MATCH(B2,Loans!$A$2:$A$201,0))-SUMPRODUCT((Repayments!$B$2:$B$501=B2)*((Repayments!$A$2:$A$501<A2)+(Repayments!$A$2:$A$501=A2)*(ROW(Repayments!$A$2:$A$501)<=ROW(A2))),Repayments!$C$2:$C$501))` |
| H2 | Member | `=IF(B2="","",INDEX(Loans!$B$2:$B$201,MATCH(B2,Loans!$A$2:$A$201,0)))` |

### Dashboard

| Cell | Column / figure | Formula |
|---|---|---|
| B3 | Current fund handler | `=IFERROR(INDEX(Handlers!$C$2:$C$41,1/(1/SUMPRODUCT(MAX((Handlers!$A$2:$A$41<=Settings!$B$15)*(Handlers!$A$2:$A$41<>"")*(ROW(Handlers!$A$2:$A$41)-1))))),"")` |
| B5 | Total contributions collected | `=SUMIFS(Payments_Log!$C$2:$C$1001,Payments_Log!$H$2:$H$1001,"<>Fine")` |
| B6 | Total fines collected | `=SUMIFS(Payments_Log!$C$2:$C$1001,Payments_Log!$H$2:$H$1001,"Fine")` |
| B7 | Total interest earned (collected) | `=SUM(Repayments!$D$2:$D$501)` |
| B8 | Total loans disbursed | `=SUM(Loans!$D$2:$D$201)` |
| B9 | Total principal repaid | `=SUM(Repayments!$C$2:$C$501)` |
| B10 | Total expenses | `=SUM(Expenses!$C$2:$C$301)` |
| B11 | Cash available in pool | `=B5+B7+B6-B8+B9-B10` |
| B12 | Max loanable right now (cap × available pool) | `=ROUNDDOWN(MAX(0,B11)*Settings!$B$6,0)` |
| B13 | Principal still out on loans | `=SUM(Loans!$N$2:$N$201)` |
| B14 | Interest due on open loans (not yet collected) | `=SUMIFS(Loans!$Q$2:$Q$201,Loans!$J$2:$J$201,"Open")` |
| B15 | Net profit to date (interest + fines − expenses) | `=B7+B6-B10` |
| B16 | Net profit per member (÷ member count) | `=ROUND(B15/Settings!$B$5,2)` |
| B17 | Members with weeks pending | `=COUNTIF(F23:F33,">0")` |
| B18 | Fines due (unpaid, all members) | `=SUM(G23:G33)` |
| E6 | Open-loans list (E6:K15, same pattern per column) | `=IFERROR(INDEX(Loans!$A$2:$A$201,MATCH($D6,Loans!$U$2:$U$201,0)),"")` |
| B23 | Principal paid | `=SUMIFS(Payments_Log!$C$2:$C$1001,Payments_Log!$B$2:$B$1001,A23,Payments_Log!$H$2:$H$1001,"<>Fine")` |
| E23 | Weeks paid | `=B23/Settings!$B$4` |
| F23 | Weeks pending | `=COUNTIF(Weekly_Grid!$D3:$BD3,"Due")` |
| G23 | Fines due | `=Fines!E3` |
| H23 | Loan principal outstanding | `=SUMIFS(Loans!$N$2:$N$201,Loans!$B$2:$B$201,A23)` |
| I23 | Loan interest due | `=SUMIFS(Loans!$Q$2:$Q$201,Loans!$B$2:$B$201,A23,Loans!$J$2:$J$201,"Open")` |
| K23 | Alert | `=IF(AND(H23>0,F23>0),"Loan open + weekly dues pending (rule 4b)",IF(F23>0,"Weekly dues pending",IF(G23>0,"Fine due","")))` |

### Onam_Settlement

| Cell | Column / figure | Formula |
|---|---|---|
| B3 | Interest collected up to Onam | `=SUMIFS(Repayments!$D$2:$D$501,Repayments!$A$2:$A$501,"<="&B2)` |
| B4 | Fines collected up to Onam | `=SUMIFS(Payments_Log!$C$2:$C$1001,Payments_Log!$H$2:$H$1001,"Fine",Payments_Log!$A$2:$A$1001,"<="&B2)` |
| B5 | Expenses up to Onam | `=SUMIFS(Expenses!$C$2:$C$301,Expenses!$A$2:$A$301,"<="&B2)` |
| B6 | Net profit (interest + fines − expenses) | `=B3+B4-B5` |
| B7 | Profit shares of exited members (to exit date) | `=SUM(F14:F24)` |
| B8 | Active members | `=COUNTIFS(Members!$B$2:$B$12,"<>",Members!$E$2:$E$12,"<>Exited")` |
| B9 | Profit share per active member | `=IF(B8=0,0,ROUND((B6-B7)/B8,2))` |
| B11 | Difference: cash − total payable (0 once all loans are closed) | `=B10-SUM(H14:H24)` |
| E14 | Principal paid | `=SUMIFS(Payments_Log!$C$2:$C$1001,Payments_Log!$B$2:$B$1001,A14,Payments_Log!$H$2:$H$1001,"<>Fine")` |
| F14 | Profit to exit date (exited only) | `=IF(C14<>"Exited","",IF(D14="","Set exit date",MAX(0,ROUND((SUMIFS(Repayments!$D$2:$D$501,Repayments!$A$2:$A$501,"<="&D14)+SUMIFS(Payments_Log!$C$2:$C$1001,Payments_Log!$H$2:$H$1001,"Fine",Payments_Log!$A$2:$A$1001,"<="&D14)-IF(Settings!$B$16="Yes",SUMIFS(Expenses!$C$2:$C$301,Expenses!$A$2:$A$301,"<="&D14),0))/Settings!$B$5,2))))` |
| G14 | Equal profit share | `=IF(A14="","",IF(C14="Exited",IF(ISNUMBER(F14),F14,0),$B$9))` |
| H14 | Total payable | `=IF(A14="","",E14+G14)` |
| J14 | Pay out at Onam | `=IF(A14="","",IF(AND(I14="Roll over",C14<>"Exited"),G14,H14))` |
| K14 | Carry to next year | `=IF(A14="","",IF(AND(I14="Roll over",C14<>"Exited"),E14,0))` |
| M14 | Loan balance (principal + interest) | `=SUMIFS(Loans!$N$2:$N$201,Loans!$B$2:$B$201,A14)+SUMIFS(Loans!$Q$2:$Q$201,Loans!$B$2:$B$201,A14,Loans!$J$2:$J$201,"Open")` |
