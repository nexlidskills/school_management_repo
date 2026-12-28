"""Builds qa/Termly_QA_Report.xlsx from the real test results.

Run after `npm run e2e` and `npx vitest run --reporter=json --outputFile=e2e-results/db-results.json`:
    python e2e/qa_report.py

Reads e2e-results/results.json (browser tests), e2e-results/pages.json (page sweep) and
e2e-results/db-results.json (database rule tests). Nothing in the sheet is typed in by hand
except the expected results below, the bug log and the manual checklist.
"""
import json
import os
import re
from datetime import datetime, timezone, timedelta

from openpyxl import Workbook
from openpyxl.formatting.rule import CellIsRule, FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(ROOT, "e2e-results")
OUT = os.path.join(ROOT, "qa", "Termly_QA_Report.xlsx")

# ── Look ───────────────────────────────────────────────────────────────────────
F = "Arial"
TEAL = "0B5D63"
title_font = Font(name=F, size=16, bold=True, color=TEAL)
sub_font = Font(name=F, size=10, italic=True, color="555555")
head_font = Font(name=F, size=10, bold=True, color="FFFFFF")
body = Font(name=F, size=10)
bold = Font(name=F, size=10, bold=True)
link_green = Font(name=F, size=10, color="008000")
input_blue = Font(name=F, size=10, color="0000FF")
head_fill = PatternFill("solid", fgColor=TEAL)
yellow = PatternFill("solid", fgColor="FFFF00")
pale = PatternFill("solid", fgColor="EEF5F5")
pass_fill = PatternFill("solid", fgColor="D9F2E1")
fail_fill = PatternFill("solid", fgColor="F8D7DA")
amber_fill = PatternFill("solid", fgColor="FFF3CD")
thin = Side(style="thin", color="C8D3D3")
box = Border(left=thin, right=thin, top=thin, bottom=thin)
wrap = Alignment(wrap_text=True, vertical="top")
center = Alignment(horizontal="center", vertical="top", wrap_text=True)

# ── Modules ────────────────────────────────────────────────────────────────────
# (sheet name, browser-test prefixes, database test files)
MODULES = [
    ("Sign-in & Security", ["SEC"], ["hardening", "tenant-isolation"]),
    ("Students", ["STU"], ["academics"]),
    ("Imports & Class lists", ["IMP"], ["import", "class-lists"]),
    ("Staff", ["STF"], []),
    ("Attendance", ["ATT"], ["attendance"]),
    ("Results & Report cards", ["RES"], ["results", "ai", "parent-view"]),
    ("Fees & Payments", ["FEE"], ["finance"]),
    ("Expenses", ["EXP"], []),
    ("Payroll", ["PAY"], ["payroll"]),
    ("Announcements", ["ANN"], ["messaging"]),
    ("Promotion", [], ["promotion"]),
    ("Reports", ["REP"], ["reports", "paging"]),
    ("Settings & Branding", ["SET"], ["branding"]),
    ("Platform admin", ["PLT"], ["platform-stats", "platform-accounts"]),
    ("Phone app & Alerts", ["APP"], ["push"]),
    ("Help guide", [], ["help"]),
    ("Navigation (all pages)", ["NAV"], []),
]

# Who does it, on what, and what must happen — for every browser test.
EXPECT = {
    "STU-01": ("Principal", "Computer", "The student is admitted with an admission number, is found by name on the Students page, and their page shows the new parent."),
    "STU-02": ("Principal", "Computer", "The form says “Enter the surname”, stays open, and no student is saved."),
    "STU-03": ("Bursar; Subject teacher", "Computer", "The bursar gets the admission form; the teacher is turned away."),
    "STF-01": ("Principal", "Computer", "The staff member is saved and found by name on the Staff page."),
    "STF-02": ("Principal", "Computer", "“That staff number … is already used by another staff record.” is shown and nothing is saved."),
    "STF-03": ("Subject teacher; Parent", "Computer", "Both are turned away from the staff records."),
    "EXP-02": ("Bursar", "Computer", "“Give the transfer, POS or cheque reference” is shown and nothing is saved."),
    "EXP-03": ("Subject teacher; Parent", "Computer", "Both are turned away; there is no Record expense button."),
    "FEE-01": ("Bursar", "Computer", "The payment is saved with a receipt number; the receipt shows the amount and the family account’s balance and credit, and downloads as a PDF."),
    "FEE-05": ("Bursar", "Computer", "The receipt shows, for each bill paid, what is still to pay; the note typed in; and a balance still owed on the account."),
    "FEE-02": ("Bursar", "Computer", "“Enter the amount” is shown and nothing is saved."),
    "FEE-03": ("Parent", "Computer", "The family statement lists the ₦25,000 payment and the balance or credit."),
    "FEE-04": ("Subject teacher; Parent", "Computer", "Both are turned away from the fees office."),
    "EXP-01": ("Bursar", "Computer", "The expense is saved with an expense number (GMS/EXP/…) and the amount ₦12,500.00."),
    "ANN-01": ("Principal; Parent", "Computer", "The announcement is saved as a draft, published, then appears in the parent’s announcements and opens in full."),
    "ATT-01": ("Class teacher", "Phone", "“Register for Primary 4 A, 11 Dec 2026 saved” (or updated) is shown."),
    "ATT-02": ("Class teacher", "Computer", "The summary opens with the term’s attendance figures."),
    "ATT-03": ("Subject teacher", "Computer", "Another class’s register does not open, and there is no Save button."),
    "RES-01": ("Subject teacher", "Computer", "With every score filled, the sheet is submitted and locked: “Scores submitted to the class teacher for review.”"),
    "RES-02": ("Subject teacher", "Computer", "A score of 999 is refused with a message and nothing is saved."),
    "RES-03": ("Class teacher", "Computer", "The Mathematics sheet is accepted."),
    "RES-04": ("Principal", "Computer", "The class results are approved, then the report cards are published."),
    "RES-05": ("Class teacher", "Computer", "The whole class prints as one PDF, and two ticked pupils download as one PDF."),
    "RES-06": ("Class teacher", "Computer", "Another class’s report cards are refused (not found)."),
    "RES-07": ("Parent", "Computer", "The child’s page lists the published report card; it opens with totals and grades and downloads as a PDF."),
    "RES-08": ("Subject teacher", "Computer", "“2 student(s) have some scores missing” is shown and the sheet stays a draft."),
    "PAY-01": ("Principal", "Computer", "The payroll is approved, then shows “Paid on …”."),
    "PAY-02": ("Subject teacher", "Computer", "The teacher’s own payslip opens with gross and net pay."),
    "PAY-03": ("Subject teacher", "Computer", "Payroll does not open; there is no Prepare payroll button."),
    "IMP-01": ("Class teacher; Bursar", "Computer", "The list is sent; the bursar’s dashboard shows a list waiting; once approved, the pupil is on the Students page."),
    "IMP-02": ("Bursar", "Computer", "The template downloads with the right column headings."),
    "REP-01": ("Principal", "Computer", "Every report opens without an error, and each report’s CSV downloads."),
    "SET-01": ("Principal", "Computer", "School settings open and saving works without an error."),
    "PLT-01": ("Platform admin", "Computer", "Counts of students, staff and parents show; the CSV downloads; the school page shows the setup checklist."),
    "PLT-02": ("Platform admin", "Computer", "The school is created and a temporary password is shown once for its administrator."),
    "PLT-04": ("Platform admin", "Computer", "A new temporary password is shown once; the administrator signs in with it and is asked to choose their own."),
    "PLT-03": ("Principal", "Computer", "The platform pages do not open for school staff."),
    "SEC-01": ("Anyone", "Computer", "“The email/phone number or password is not correct.” — it does not say which one was wrong."),
    "SEC-02": ("Bursar", "Computer", "After Sign out, the fees page asks for a sign-in again."),
    "SEC-03": ("Not signed in", "Computer", "Dashboard, Students, Fees and Platform all go to the sign-in page."),
    "SEC-04": ("Other school’s head", "Computer", "Greenfield’s student, report card and payment are all “not found”."),
    "SEC-05": ("Parent", "Computer", "Students, Results and Staff pages are refused."),
    "SEC-06": ("Parent", "Phone", "The password typed in small letters is refused."),
    "APP-01": ("Parent", "Phone", "The app manifest, icons, service worker and offline page are all served; the app opens full screen."),
    "APP-02": ("Parent", "Phone", "With the network off, the “No network” page shows instead of a browser error."),
    "APP-03": ("Class teacher", "Phone", "The register is held while offline and saved when the network returns."),
    "APP-04": ("Principal, Bursar, Teacher, Parent", "Phone", "The Phone notifications page opens and explains what each person is told."),
}
NAV_EXPECT = "Every page this person can reach opens: no error page, no browser errors and, on a phone, nothing wider than the screen."

DB_HOW = "Database rule test"
DB_EXPECT = "Holds as described. Checked against the database’s own security rules, as the app’s sign-in."


def load(name):
    with open(os.path.join(RES, name), encoding="utf-8") as f:
        return json.load(f)


def nice_db(title):
    """'phase 3: results are private' → 'Results are private'."""
    t = re.sub(r"^phase \d+[a-z]?:\s*", "", title)
    t = re.sub(r"\s*\(\d{4}\)", "", t)
    return t[:1].upper() + t[1:]


def status(s):
    return {"passed": "PASS", "failed": "FAIL"}.get(s, "NOT RUN")


def main():
    e2e = load("results.json")
    db = load("db-results.json")
    pages = load("pages.json")
    lagos = timezone(timedelta(hours=1))
    ran = datetime.fromtimestamp(e2e["startTime"] / 1000, lagos).strftime("%d %b %Y, %H:%M (Lagos time)")

    browser = {}  # ID -> row
    for f in e2e["testResults"]:
        for a in f["assertionResults"]:
            m = re.match(r"([A-Z]{3}-\d{2}) (.*)", a["title"])
            if not m:
                continue
            tid, scen = m.groups()
            if tid.startswith("NAV"):
                who = scen.split(":")[0]
                device = "Phone" if "(phone)" in scen else "Computer"
                exp = NAV_EXPECT
            else:
                who, device, exp = EXPECT.get(tid, ("", "", ""))
            note = ""
            if a["status"] == "failed":
                note = (a.get("failureMessages") or [""])[0].splitlines()[0][:250]
            browser[tid] = dict(id=tid, scen=scen, who=who, how=f"Browser test ({device.lower()})", exp=exp,
                                res=status(a["status"]), secs=round((a.get("duration") or 0) / 1000, 1), note=note)

    dbtests = {}  # file stem -> [rows]
    for f in db["testResults"]:
        stem = os.path.basename(f["name"]).replace(".test.ts", "")
        lst = []
        for a in f["assertionResults"]:
            scen = " — ".join([nice_db(t) for t in a["ancestorTitles"]] + [a["title"][:1].upper() + a["title"][1:]])
            note = ""
            if a["status"] == "failed":
                note = (a.get("failureMessages") or [""])[0].splitlines()[0][:250]
            lst.append(dict(scen=scen, who="—", how=DB_HOW, exp=DB_EXPECT, res=status(a["status"]),
                            secs=round((a.get("duration") or 0) / 1000, 1), note=note))
        dbtests[stem] = lst

    used = {s for _, _, files in MODULES for s in files}
    missing = set(dbtests) - used
    assert not missing, f"database test files with no module: {missing}"
    prefixes = {p for _, ps, _ in MODULES for p in ps}
    assert all(t[:3] in prefixes for t in browser), "browser test with no module"

    wb = Workbook()
    guide = wb.active
    guide.title = "Guide"
    summary = wb.create_sheet("Summary")

    module_sheets = []
    for name, prefs, files in MODULES:
        ws = wb.create_sheet(name[:31])
        module_sheets.append(ws)
        ws["A1"] = name
        ws["A1"].font = title_font
        ws["A2"] = f"What was tested in this module, and the result. Tests ran {ran}."
        ws["A2"].font = sub_font
        heads = ["ID", "What is tested", "Who", "How it was tested", "Expected result", "Result", "Time (s)", "Notes"]
        widths = [10, 58, 20, 22, 58, 10, 9, 40]
        for i, (h, w) in enumerate(zip(heads, widths), 1):
            c = ws.cell(row=4, column=i, value=h)
            c.font, c.fill, c.alignment, c.border = head_font, head_fill, center, box
            ws.column_dimensions[get_column_letter(i)].width = w
        r = 5
        rows = [browser[k] for k in sorted(browser) if k[:3] in prefs]
        abbrev = prefs[0] if prefs else re.sub(r"[^A-Z]", "", name.upper())[:3]
        n = 0
        for stem in files:
            for row in dbtests.get(stem, []):
                n += 1
                rows.append(dict(row, id=f"DB-{abbrev}-{n:02d}"))
        for row in rows:
            vals = [row["id"], row["scen"], row["who"], row["how"], row["exp"], row["res"], row["secs"], row["note"]]
            for i, v in enumerate(vals, 1):
                c = ws.cell(row=r, column=i, value=v)
                c.font, c.alignment, c.border = body, wrap, box
            ws.cell(row=r, column=1).font = bold
            ws.cell(row=r, column=6).alignment = center
            ws.cell(row=r, column=7).number_format = "0.0"
            r += 1
        last = max(r - 1, 5)
        rng = f"F5:F{last}"
        ws.conditional_formatting.add(rng, CellIsRule(operator="equal", formula=['"PASS"'], fill=pass_fill))
        ws.conditional_formatting.add(rng, CellIsRule(operator="equal", formula=['"FAIL"'], fill=fail_fill))
        ws.conditional_formatting.add(rng, CellIsRule(operator="equal", formula=['"NOT RUN"'], fill=amber_fill))
        ws.freeze_panes = "C5"
        ws.auto_filter.ref = f"A4:H{last}"
        ws.sheet_view.zoomScale = 90

    # ── Pages sheet ────────────────────────────────────────────────────────────
    pg = wb.create_sheet("Pages opened")
    pg["A1"] = "Every page opened, for each person"
    pg["A1"].font = title_font
    pg["A2"] = "The test signs in as each person, opens every page in their menu, then follows the links on each page (up to 150 pages per person)."
    pg["A2"].font = sub_font
    for i, (h, w) in enumerate(zip(["Person", "Device", "Page address", "Result", "Problem"], [22, 12, 60, 10, 50]), 1):
        c = pg.cell(row=4, column=i, value=h)
        c.font, c.fill, c.alignment, c.border = head_font, head_fill, center, box
        pg.column_dimensions[get_column_letter(i)].width = w
    labels = {"principal": "Principal", "bursar": "Bursar", "classTeacher": "Class teacher",
              "teacher": "Subject teacher", "parent": "Parent", "platform": "Platform admin"}
    r = 5
    for key, lst in pages.items():
        who = labels.get(key.split(" ")[0], key)
        device = "Phone" if "(phone)" in key else "Computer"
        for p in lst:
            for i, v in enumerate([who, device, p["path"], "PASS" if p["ok"] else "FAIL", p.get("problem") or ""], 1):
                c = pg.cell(row=r, column=i, value=v)
                c.font, c.border = body, box
            r += 1
    plast = r - 1
    pg.conditional_formatting.add(f"D5:D{plast}", CellIsRule(operator="equal", formula=['"PASS"'], fill=pass_fill))
    pg.conditional_formatting.add(f"D5:D{plast}", CellIsRule(operator="equal", formula=['"FAIL"'], fill=fail_fill))
    pg.freeze_panes = "A5"
    pg.auto_filter.ref = f"A4:E{plast}"

    # ── Bugs sheet ─────────────────────────────────────────────────────────────
    bugs = wb.create_sheet("Bugs found")
    bugs["A1"] = "Problems found by this testing"
    bugs["A1"].font = title_font
    bugs["A2"] = "Each one, what it did to users, and what was done."
    bugs["A2"].font = sub_font
    bh = ["Bug", "Module", "What users saw", "Cause", "Fix", "Proved by", "Status"]
    bw = [8, 20, 50, 50, 50, 26, 16]
    for i, (h, w) in enumerate(zip(bh, bw), 1):
        c = bugs.cell(row=4, column=i, value=h)
        c.font, c.fill, c.alignment, c.border = head_font, head_fill, center, box
        bugs.column_dimensions[get_column_letter(i)].width = w
    bug_rows = [
        ["BUG-1", "Results & Report cards",
         "On a child’s page, parents were told “No report card has been published yet” even when report cards were published. (The dashboard did show them.)",
         "The page looked up the class name in the school’s results office records, which parents are rightly not allowed to read, so every card dropped out.",
         "The class name now comes from the published report card itself, which parents can read.",
         "RES-07 and DB-RES test “lists every published report card the parent can open”", "Fixed"],
        ["BUG-2", "Navigation (all pages)",
         "The “Page not found” and “Something went wrong” pages had two main areas, which confuses screen readers for blind users.",
         "Those two pages added a second main area inside the app’s own.",
         "They now sit inside the app’s main area.", "ATT-03", "Fixed"],
        ["BUG-3", "Platform admin",
         "On the live site, opening a school’s page under Platform showed “Something went wrong” (reference 575386478).",
         "The live database does not yet have the latest update (0015), which adds the per-school counts. The code is correct: PLT-01 passes.",
         "Run the database update on the live database: git pull, npm install, npm run db:setup. Then check /api/health lists 0015_platform_school_stats.sql.",
         "Manual check M-02", "Waiting on you"],
    ]
    for r, row in enumerate(bug_rows, 5):
        for i, v in enumerate(row, 1):
            c = bugs.cell(row=r, column=i, value=v)
            c.font, c.alignment, c.border = body, wrap, box
        bugs.cell(row=r, column=1).font = bold
    bugs.conditional_formatting.add("G5:G20", CellIsRule(operator="equal", formula=['"Fixed"'], fill=pass_fill))
    bugs.conditional_formatting.add("G5:G20", CellIsRule(operator="equal", formula=['"Waiting on you"'], fill=amber_fill))
    bugs.freeze_panes = "A5"

    # ── Manual checklist ───────────────────────────────────────────────────────
    ck = wb.create_sheet("Manual checklist")
    ck["A1"] = "Manual acceptance checklist — for you and the pilot school"
    ck["A1"].font = title_font
    ck["A2"] = "Things a robot cannot prove: real phones, real printers, real money and real people. Fill in the yellow cells. Row 5 is a filled-in example."
    ck["A2"].font = sub_font
    ch = ["ID", "Module", "What to check", "How", "Expected", "Result", "Checked by", "Date", "Notes"]
    cw = [8, 20, 40, 55, 45, 12, 16, 12, 30]
    for i, (h, w) in enumerate(zip(ch, cw), 1):
        c = ck.cell(row=4, column=i, value=h)
        c.font, c.fill, c.alignment, c.border = head_font, head_fill, center, box
        ck.column_dimensions[get_column_letter(i)].width = w
    checks = [
        ("M-01", "Sign-in & Security", "The live site is up to date", "Open https://school-management-repo-three.vercel.app/api/health on your phone.", "It says ok and lists 0015_platform_school_stats.sql as the latest update."),
        ("M-02", "Platform admin", "Each school’s page opens on the live site", "Sign in as the platform admin, open Platform, then click Greenfield.", "Counts, the “This term” table and the setup checklist show. No “Something went wrong”."),
        ("M-03", "Platform admin", "A real school can be set up", "Platform → Add a school, with the pilot school’s real details and the head’s own email.", "The temporary password shows once; the head signs in and must choose a new password."),
        ("M-04", "Sign-in & Security", "Every role signs in on their own phone", "The pilot school’s principal, bursar, two teachers and two parents each sign in on their own phone.", "Each sees only their own menu; parents see only their own children."),
        ("M-05", "Sign-in & Security", "A forgotten password can be reset", "The principal resets a teacher’s password under Settings → Users.", "The teacher signs in with the new temporary password and must choose their own."),
        ("M-06", "Phone app & Alerts", "Install on Android", "In Chrome: menu ⋮ → Add to Home screen (or Install app). Open Termly from the icon.", "Termly opens full screen with its own icon, no browser address bar."),
        ("M-07", "Phone app & Alerts", "Install on iPhone", "iPhone with iOS 16.4 or newer: Safari → Share → Add to Home Screen. Open it from the icon.", "Termly opens full screen with its own icon."),
        ("M-08", "Phone app & Alerts", "Notifications reach a parent’s phone", "Parent turns on notifications on the dashboard; the class teacher marks their child absent.", "The parent’s phone shows “… was marked absent today” within a minute; tapping it opens Termly."),
        ("M-09", "Phone app & Alerts", "Payment and announcement alerts", "The bursar records a payment for that family; the principal publishes an announcement to all parents.", "The parent gets both notifications."),
        ("M-10", "Phone app & Alerts", "Working with a poor network", "Turn mobile data off, take a register, then turn data on.", "“No network” banner shows; the register is saved once data is back."),
        ("M-11", "Results & Report cards", "Report cards print well", "Print one report card and a whole class on the school’s own printer (A4).", "Logo, names, scores, comments and signatures fit on the page and are readable."),
        ("M-12", "Results & Report cards", "Totals and positions are right", "For one class, a teacher works out three pupils’ totals, averages and positions by hand.", "They match Termly exactly."),
        ("M-13", "Results & Report cards", "Parents see published report cards", "After publishing, a parent opens their child’s page and downloads the PDF.", "The report card is listed and the PDF opens."),
        ("M-14", "Fees & Payments", "Money matches the bank", "For one week, compare every payment in Termly with the school’s bank statement.", "Every amount, date and reference matches; receipt numbers have no gaps."),
        ("M-15", "Fees & Payments", "Receipts look right", "Download and print a receipt; send one to a parent on WhatsApp.", "School name, logo, amount in words and receipt number are correct."),
        ("M-16", "Imports & Class lists", "A real Excel class list imports", "A class teacher uploads the school’s own Excel list; the bursar approves it.", "Every pupil is admitted in the right class; names are spelled as in the list."),
        ("M-17", "Payroll", "A month’s payroll is right", "Prepare one month’s payroll and compare with the school’s own salary sheet.", "Each person’s gross, deductions and net pay match."),
        ("M-18", "Announcements", "The right people see an announcement", "Send one announcement to a single class’s parents.", "Parents in that class see it; parents in other classes do not."),
        ("M-19", "Reports", "Reports open in Excel", "Download a fees report and an attendance report CSV and open them in Excel.", "Columns are tidy; naira amounts and dates read correctly."),
        ("M-20", "Sign-in & Security", "Backups are on", "In Supabase (Pro plan): Database → Backups.", "Daily backups are listed. Try one restore to a test project once."),
        ("M-21", "Sign-in & Security", "Accounts are locked down", "Turn on two-step sign-in for GitHub, Vercel and Supabase.", "Each asks for a code when you sign in on a new device."),
        ("M-22", "Settings & Branding", "School branding shows", "The principal uploads the real logo and picks a colour.", "The menu, report cards and receipts show the logo and colour."),
    ]
    example = ["M-00", "Example", "Example: dashboard opens on a phone", "Sign in as the principal on a phone.", "The dashboard shows today’s figures.", "Pass", "Head teacher", "28/12/2026", "Took 3 seconds on 4G"]
    for i, v in enumerate(example, 1):
        c = ck.cell(row=5, column=i, value=v)
        c.font, c.alignment, c.border = Font(name=F, size=10, italic=True, color="777777"), wrap, box
    for r, row in enumerate(checks, 6):
        for i, v in enumerate(row, 1):
            c = ck.cell(row=r, column=i, value=v)
            c.font, c.alignment, c.border = body, wrap, box
        ck.cell(row=r, column=1).font = bold
        for col in (6, 7, 8, 9):
            c = ck.cell(row=r, column=col)
            c.fill, c.font, c.border, c.alignment = yellow, input_blue, box, wrap
        ck.cell(row=r, column=8).number_format = "dd/mm/yyyy"
    clast = 5 + len(checks)
    dv = DataValidation(type="list", formula1='"Pass,Fail,Not tried"', allow_blank=True)
    dv.error, dv.errorTitle = "Choose Pass, Fail or Not tried.", "Result"
    ck.add_data_validation(dv)
    dv.add(f"F6:F{clast}")
    ck.conditional_formatting.add(f"F5:F{clast}", CellIsRule(operator="equal", formula=['"Pass"'], fill=pass_fill))
    ck.conditional_formatting.add(f"F5:F{clast}", CellIsRule(operator="equal", formula=['"Fail"'], fill=fail_fill))
    ck.freeze_panes = "D6"

    # ── Summary (formulas over the module sheets) ─────────────────────────────
    s = summary
    s["A1"] = "Termly — quality check summary"
    s["A1"].font = title_font
    s["A2"] = f"Automatic tests ran {ran}, on a test copy of the database with the Greenfield demo school."
    s["A2"].font = sub_font
    sh = ["Module", "Tests", "Passed", "Failed", "Not run", "Pass rate", "Verdict"]
    for i, (h, w) in enumerate(zip(sh, [28, 10, 10, 10, 10, 12, 30]), 1):
        c = s.cell(row=4, column=i, value=h)
        c.font, c.fill, c.alignment, c.border = head_font, head_fill, center, box
        s.column_dimensions[get_column_letter(i)].width = w
    r = 5
    for ws in module_sheets:
        q = f"'{ws.title}'"
        s.cell(row=r, column=1, value=ws.title).font = link_green
        s.cell(row=r, column=1).hyperlink = f"#{q}!A1"
        s.cell(row=r, column=2, value=f"=COUNTA({q}!A5:A500)")
        s.cell(row=r, column=3, value=f'=COUNTIF({q}!F5:F500,"PASS")')
        s.cell(row=r, column=4, value=f'=COUNTIF({q}!F5:F500,"FAIL")')
        s.cell(row=r, column=5, value=f'=COUNTIF({q}!F5:F500,"NOT RUN")')
        s.cell(row=r, column=6, value=f"=IF(B{r}=0,0,C{r}/B{r})").number_format = "0.0%"
        s.cell(row=r, column=7, value=f'=IF(B{r}=0,"No tests",IF(D{r}+E{r}=0,"All passed",D{r}+E{r}&" to look at"))')
        for col in range(1, 8):
            s.cell(row=r, column=col).border = box
            if col > 1:
                s.cell(row=r, column=col).font = body
                s.cell(row=r, column=col).alignment = center
        r += 1
    tot = r
    s.cell(row=tot, column=1, value="All modules").font = bold
    for col, L in zip(range(2, 6), "BCDE"):
        s.cell(row=tot, column=col, value=f"=SUM({L}5:{L}{tot - 1})").font = bold
    s.cell(row=tot, column=6, value=f"=IF(B{tot}=0,0,C{tot}/B{tot})").number_format = "0.0%"
    s.cell(row=tot, column=6).font = bold
    s.cell(row=tot, column=7, value=f'=IF(D{tot}+E{tot}=0,"All passed",D{tot}+E{tot}&" to look at")').font = bold
    for col in range(1, 8):
        c = s.cell(row=tot, column=col)
        c.fill, c.border = pale, box
        if col > 1:
            c.alignment = center
    s.conditional_formatting.add(f"G5:G{tot}", FormulaRule(formula=[f'G5="All passed"'], fill=pass_fill))
    s.conditional_formatting.add(f"G5:G{tot}", FormulaRule(formula=[f'ISNUMBER(SEARCH("look",G5))'], fill=fail_fill))

    r = tot + 2
    s.cell(row=r, column=1, value="Other figures").font = bold
    extra = [
        ("Pages opened by the page sweep", f"=COUNTA('Pages opened'!C5:C{plast})", "0"),
        ("Pages with a problem", f"=COUNTIF('Pages opened'!D5:D{plast},\"FAIL\")", "0"),
        ("Browser tests (a real browser, clicking like a user)", f"=COUNTIF('{module_sheets[0].title}'!D5:D500,\"Browser*\")+" + "+".join(f"COUNTIF('{w.title}'!D5:D500,\"Browser*\")" for w in module_sheets[1:]), "0"),
        ("Database rule tests (who may see and change what)", f"=COUNTIF('{module_sheets[0].title}'!D5:D500,\"Database*\")+" + "+".join(f"COUNTIF('{w.title}'!D5:D500,\"Database*\")" for w in module_sheets[1:]), "0"),
        ("Bugs found", "=COUNTA('Bugs found'!A5:A50)", "0"),
        ("Bugs fixed", "=COUNTIF('Bugs found'!G5:G50,\"Fixed\")", "0"),
        ("Manual checks done (Pass)", f"=COUNTIF('Manual checklist'!F6:F{clast},\"Pass\")", "0"),
        ("Manual checks failed", f"=COUNTIF('Manual checklist'!F6:F{clast},\"Fail\")", "0"),
        ("Manual checks still to do", f"=COUNTA('Manual checklist'!A6:A{clast})-COUNTIF('Manual checklist'!F6:F{clast},\"Pass\")-COUNTIF('Manual checklist'!F6:F{clast},\"Fail\")", "0"),
    ]
    for i, (label, formula, fmt) in enumerate(extra, r + 1):
        s.cell(row=i, column=1, value=label).font = body
        s.merge_cells(start_row=i, start_column=1, end_row=i, end_column=5)
        c = s.cell(row=i, column=6, value=formula)
        c.font, c.number_format, c.alignment = link_green, fmt, center
        for col in range(1, 7):
            s.cell(row=i, column=col).border = box
    s.freeze_panes = "A5"

    # ── Guide ─────────────────────────────────────────────────────────────────
    g = guide
    g.column_dimensions["A"].width = 26
    g.column_dimensions["B"].width = 100
    g["A1"] = "Termly — quality check report"
    g["A1"].font = title_font
    g["A2"] = f"Built from the real test results of {ran}."
    g["A2"].font = sub_font
    lines = [
        ("What this is", "Every module of Termly was tested two ways. Browser tests sign in as a real person (principal, bursar, teachers, parent, platform admin) and click through the app on a computer and a phone. Database rule tests check, directly against the database, who may see and change what — for example that one school can never see another school’s pupils."),
        ("Summary", "One line per module: how many tests, how many passed, and a verdict. Click a module name to open its sheet."),
        ("Module sheets", "One per module. ID, what is tested, who, how, the expected result and the actual result (PASS or FAIL). IDs starting with DB- are database rule tests."),
        ("Pages opened", "Every page each person could reach, opened on a computer and on a phone, and whether it worked."),
        ("Bugs found", "What the testing found, what users would have seen, and what was done."),
        ("Manual checklist", "Checks only a person can do: real phones, printers, money and people. Fill in the yellow cells as you and the pilot school go through it. The Summary counts them."),
        ("Colours", "Green cell = passed. Red = failed. Amber = not run, or waiting on you. Yellow = for you to fill in. Blue text = what you type. Green text = worked out from other sheets."),
        ("Run the tests again", "On the computer with the code and a local test database (never the live one): npm run e2e, then npx vitest run --reporter=json --outputFile=e2e-results/db-results.json, then python e2e/qa_report.py. On Windows, run npx playwright install chromium once first."),
        ("Safety", "The tests refuse to run unless the database is on this computer (localhost). They wipe and refill the test database each time, so they can never touch live school data."),
    ]
    for i, (k, v) in enumerate(lines, 4):
        g.cell(row=i, column=1, value=k).font = bold
        g.cell(row=i, column=2, value=v).font = body
        g.cell(row=i, column=1).alignment = wrap
        g.cell(row=i, column=2).alignment = wrap

    for ws in wb.worksheets:
        ws.sheet_properties.tabColor = TEAL if ws.title in ("Guide", "Summary") else None
    wb.move_sheet("Summary", offset=-1)
    wb.active = 0
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    wb.save(OUT)
    print(OUT, len(browser), "browser tests,", sum(len(v) for v in dbtests.values()), "database tests,", plast - 4, "pages")


if __name__ == "__main__":
    main()
