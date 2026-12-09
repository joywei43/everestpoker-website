# Builds tournament/everest-tournament-template.xlsx (run: python3 tournament/template/make_template.py).
# Simple template: Tournament Info, Structure, Prize Pool. Read by importSimple() in tournament/core.js.
import json, subprocess, os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
levels = json.loads(subprocess.check_output(['node', '-e', "import('" + ROOT + "/core.js').then(C=>console.log(JSON.stringify(C.DEFAULT_LEVELS)))"]))

NAVY = '0B1626'
head_font = Font(bold=True, color='FFFFFF'); head_fill = PatternFill('solid', fgColor=NAVY)
edit_fill = PatternFill('solid', fgColor='FFF8E6'); thin = Side(style='thin', color='C9CED6')
box = Border(left=thin, right=thin, top=thin, bottom=thin)
note_font = Font(color='666666', italic=True)

def header(ws, row, cols):
    for i, c in enumerate(cols, 1):
        cell = ws.cell(row=row, column=i, value=c); cell.font = head_font; cell.fill = head_fill; cell.border = box
        cell.alignment = Alignment(vertical='center', wrap_text=True)

def edit(ws, row, col, v, money=False):
    c = ws.cell(row=row, column=col, value=v); c.fill = edit_fill; c.border = box
    if money and isinstance(v, (int, float)): c.number_format = '#,##0'
    return c

def build(out, info, entries, levels, prizes, ante=True):
    wb = Workbook()

    # ---------- Tournament Info ----------
    ws = wb.active; ws.title = 'Tournament Info'
    header(ws, 1, ['Field', 'Value', '', '', '', ''])
    for i, (f, v, n) in enumerate(info, 2):
        ws.cell(row=i, column=1, value=f).font = Font(bold=True)
        edit(ws, i, 2, v)
        ws.cell(row=i, column=3, value=n).font = note_font
    d = DataValidation(type='list', formula1='"7%,8%,10%,12%,15%"', allow_blank=False); ws.add_data_validation(d)
    d.add('B%d' % (2 + [f for f, _, _ in info].index('ITM')))

    r0 = len(info) + 3
    header(ws, r0, ['Entry', 'Pool (₱)', 'Fee (₱)', 'Bounty (₱)', 'Max per player', 'Chips'])
    for i, row in enumerate(entries, r0 + 1):
        ws.cell(row=i, column=1, value=row[0]).font = Font(bold=True); ws.cell(row=i, column=1).border = box
        for j, v in enumerate(row[1:], 2):
            if v is None:
                c = ws.cell(row=i, column=j, value='—'); c.border = box; c.alignment = Alignment(horizontal='center'); c.font = note_font
            else: edit(ws, i, j, v, money=True)
    notes = [
        'Pool = goes into the prize pool. Fee = Registration / Re-Entry / Add-on fee (house). The player pays Pool + Fee (+ Bounty).',
        'Bounty tournaments: write the bounty value in Buy-in (Re-Entry uses the same bounty). 0 = no bounty.',
        'Max per player: Re-Entry 0 = no limit. Add-on: how many add-ons per entry.',
        'No Re-Entry: put 0 in Pool, Fee and Chips. No Add-on: put 0 in Chips.',
        'PAGCOR 25% and CDC 5% of the fees are fixed and shown in the report.',
    ]
    for k, t in enumerate(notes):
        ws.cell(row=r0 + 5 + k, column=1, value=t).font = note_font
    for col, w in zip('ABCDEF', [36, 30, 12, 12, 16, 12]): ws.column_dimensions[col].width = w

    # ---------- Structure ----------
    ws = wb.create_sheet('Structure')
    cols = ['Level', 'SB', 'BB'] + (['BB Ante'] if ante else []) + ['Minutes', 'Remove chip']
    header(ws, 1, cols)
    nb = 3 if ante else 2  # blind columns after Level
    lv = br = 0
    for i, l in enumerate(levels, 2):
        if l['type'] == 'break':
            br += 1
            ws.cell(row=i, column=1, value=f'B{br}').font = Font(bold=True, color='8A6A1F'); ws.cell(row=i, column=1).border = box
            for j in range(2, 2 + nb):
                c = ws.cell(row=i, column=j, value='—'); c.border = box; c.alignment = Alignment(horizontal='center'); c.font = note_font
            edit(ws, i, 2 + nb, l['minutes']); edit(ws, i, 3 + nb, l.get('chipRace'))
        else:
            lv += 1
            ws.cell(row=i, column=1, value=lv).border = box
            vals = [l['sb'], l['bb']] + ([l['ante']] if ante else []) + [l['minutes']]
            for j, v in enumerate(vals, 2): edit(ws, i, j, v, money=j < 2 + nb)
            ws.cell(row=i, column=3 + nb).border = box
    ws.cell(row=1, column=8, value='One row per level. Breaks: write B1, B2 … in Level, the minutes, and the chip to remove (colour up / chip race) if any.').font = note_font
    for col, w in zip('ABCDEF', [8, 12, 12, 12, 10, 13]): ws.column_dimensions[col].width = w
    ws.column_dimensions['H'].width = 100
    ws.freeze_panes = 'A2'

    # ---------- Prize Pool ----------
    ws = wb.create_sheet('Prize Pool')
    header(ws, 1, ['Place', 'Cash (₱)', 'Prize (not cash)', 'Prize value (₱)'])
    for i, (cash, prize, value) in enumerate(prizes, 2):
        ws.cell(row=i, column=1, value=i - 1).border = box
        edit(ws, i, 2, cash, money=True); edit(ws, i, 3, prize or None); edit(ws, i, 4, value, money=True)
    for k, t in enumerate([
        f'Guaranteed prize pool = total of Cash + Prize value of all places (here ₱{sum((c or 0) + (v or 0) for c, _, v in prizes):,}).',
        'A prize that is not cash (ticket, item): write what it is and its value in ₱.',
        'When more money comes in than guaranteed, the system splits it by the ITM % — and no place gets less than written here.',
        'Leave the sheet empty (only the header) for no guarantee: the prize pool is what players pay in, split by the ITM %.',
    ]):
        ws.cell(row=1 + k, column=6, value=t).font = note_font
    for col, w in zip('ABCD', [8, 14, 26, 16]): ws.column_dimensions[col].width = w
    ws.column_dimensions['F'].width = 100

    wb.save(out); print('saved', out)


if __name__ == '__main__':
    levels_default = [dict(l, chipRace=25 if l['type'] == 'break' and i == 8 else None) for i, l in enumerate(levels)]
    build(os.path.join(ROOT, 'everest-tournament-template.xlsx'),
          info=[('Tournament name', 'Christmas Series Freeroll 10K', 'Shown on the TV.'), ('Day', '2026-12-08', 'YYYY-MM-DD'),
                ('Start time', '14:00', 'Manila time, e.g. 14:00 or 2:00 PM. Before the clock starts, the Cage sells only on this day and until late registration should close.'),
                ('Minimum players', 8, 'The tournament starts only with this many players (0 = no minimum). Players can buy in before the start.'),
                ('Re-Buy or Re-Entry', 'Re-Buy', 'Re-Buy = the same entry comes back to its seat. Re-Entry = a new entry (2nd Entry), new seat, fee every time.'),
                ('Double Re-Buy', 'Yes', 'Yes = also sell a Double Re-Buy: 2 x Pool + one Fee, 2 x chips.'),
                ('Double Add-on', 'Yes', 'Yes = also sell a Double Add-on: 2 x Pool + one Fee, 2 x chips (counts as one add-on).'),
                ('Late registration until', 'Break 1', 'e.g. Level 8, Break 1, or None'), ('ITM', '10%', '7% / 8% / 10% / 12% (round up) · 15% (round down)'),
                ('Balance tables when they differ by', 2, 'players'), ('Hand-for-hand minutes per hand', 2, 'minutes taken off the clock per hand')],
          entries=[('Buy-in', 0, 0, 0, None, 5000), ('Re-Buy', 300, 50, 0, 0, 10000), ('Add-on', 300, 0, None, 1, 20000)],
          levels=levels_default, prizes=[(4000, '', None), (2500, '', None), (1600, '', None), (1100, '', None), (800, '', None)])
