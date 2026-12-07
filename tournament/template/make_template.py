# Builds tournament/everest-tournament-template.xlsx (run: python3 tournament/template/make_template.py).
# The labels in the Tournament sheet must match TEMPLATE_FIELDS in tournament/core.js.
import json, subprocess, os
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
levels = json.loads(subprocess.check_output(['node', '-e', "import('" + ROOT + "/core.js').then(C=>console.log(JSON.stringify(C.DEFAULT_LEVELS)))"]))

NAVY, GOLD, GREY = '0B1626', 'E7C27A', 'F2F4F7'
head_font = Font(bold=True, color='FFFFFF'); head_fill = PatternFill('solid', fgColor=NAVY)
edit_fill = PatternFill('solid', fgColor='FFF8E6'); thin = Side(style='thin', color='C9CED6')
box = Border(left=thin, right=thin, top=thin, bottom=thin)

def header(ws, row, cols):
    for i, c in enumerate(cols, 1):
        cell = ws.cell(row=row, column=i, value=c); cell.font = head_font; cell.fill = head_fill; cell.alignment = Alignment(vertical='center'); cell.border = box

wb = Workbook()
# ---------- Instructions ----------
ws = wb.active; ws.title = 'Instructions'
lines = [
    ('EVEREST TOURNAMENT TEMPLATE', True),
    ('', False),
    ('How to use', True),
    ('1. Edit the yellow cells in the sheets Tournament, Blind Structure, Ticket Prizes and Tables. Do not rename the sheets or the labels in column A of Tournament.', False),
    ('2. Save as Excel (.xlsx).', False),
    ('3. Tournament Director → Settings → "Upload Excel" (or New tournament → "Settings from Excel"). Check the summary, then press Save settings.', False),
    ('', False),
    ('Rules', True),
    ('• Paid places (ITM) = (buy-ins + rebuys) × ITM %. Add-ons do not count.', False),
    ('• Prize pool = the Buy-in / Re-Entry / Add-on amounts (not the Registration Fee), minus Staff / Service fee % and Tournament Leaderboard %.', False),
    ('• Guaranteed: if the prize pool is lower than the guarantee, the house pays the difference (overlay).', False),
    ('• Guaranteed Payouts (optional): your own amounts per place for a guaranteed tournament; they must add up to the guarantee.', False),
    ('• Hand-for-hand: the clock stops; each finished hand takes the set minutes off (2 by default).', False),
    ('• Ticket prizes are taken off the prize pool first; the rest is split as cash by the ITM template.', False),
    ('• Bounty: paid with the buy-in / rebuy, kept apart from the prize pool; the eliminator collects it at the Cage with their member card. The winner gets their own bounty.', False),
    ('• The reg. fee is house income; PAGCOR % and CDC % of it are shown in the tournament report.', False),
    ('• Late registration until: Level 8, Break 1, or None (closes when the clock starts). Registration closes at the END of that level / break.', False),
    ('• Blind Structure: one row per level or break. Type = Level or Break. Chip race (breaks only): the chip to race off, e.g. 25.', False),
    ('• Tables: the order is the breaking order — the LAST open table breaks first.', False),
    ('• A sheet you delete keeps the tournament\'s current settings for that part.', False),
]
for i, (t, b) in enumerate(lines, 1):
    c = ws.cell(row=i, column=1, value=t); c.font = Font(bold=b, size=14 if i == 1 else 11, color=NAVY if b else '222222')
ws.column_dimensions['A'].width = 130

# ---------- Tournament ----------
ws = wb.create_sheet('Tournament')
header(ws, 1, ['Field', 'Value', 'Notes'])
rows = [
    ('Tournament name', 'Everest Daily Deepstack', 'Shown on the TV.'),
    ('Day', '', 'YYYY-MM-DD. Leave empty to keep the day you chose.'),
    ('TV subtitle', 'BUY-IN ₱1,200 · REBUY ₱1,200 · ₱20,000 GTD', 'Line under the name on the TV.'),
    ('TV footer', 'Boost your chips, contact staff', ''),
    ('Buy-in', 1000, '₱ that goes into the prize pool.'),
    ('Buy-in Registration Fee', 200, '₱ house income. The player pays Buy-in + Registration Fee (+ Bounty).'),
    ('Buy-in chips', 20000, 'Starting stack.'),
    ('Rebuy allowed', 'Yes', 'Yes / No'),
    ('Re-Entry name', 'Re-Entry', 'Re-Entry or Rebuy (what staff and the TV call it).'),
    ('Re-Entry', 1000, '₱ that goes into the prize pool.'),
    ('Re-Entry Registration Fee', 200, '₱ house income.'),
    ('Rebuy chips', 20000, ''),
    ('Rebuy max per player', 0, '0 = no limit.'),
    ('Rebuy while still playing', 'No', 'Yes = a player may top up without busting.'),
    ('Rebuy keeps the same seat', 'No', 'Yes = after busting, the same seat if it is still free.'),
    ('Bounty per entry', 0, '₱ bounty in every buy-in / rebuy (0 = no bounty). Not in the prize pool; the player who knocks someone out collects it.'),
    ('Add-on allowed', 'No', 'Yes / No (can also be turned on at the add-on break).'),
    ('Add-on', 500, '₱ that goes into the prize pool.'),
    ('Add-on Registration Fee', 0, '₱ house income.'),
    ('Add-on chips', 10000, ''),
    ('Add-on max per entry', 1, ''),
    ('Late registration until', 'Break 1', 'Level 8, Break 1 … or None.'),
    ('Prize pool type', 'Guaranteed', 'From players / Guaranteed / Fixed amount'),
    ('Guaranteed prize pool', 20000, '₱ (only for Guaranteed)'),
    ('Fixed prize pool', 0, '₱ (only for Fixed amount)'),
    ('Staff / Service fee %', 10, '0 – 10. Taken off the prize pool.'),
    ('Tournament Leaderboard %', 0, '0 – 3. Taken off the prize pool.'),
    ('ITM template', '15% round down', '7% round up / 10% round up / 12% round up / 15% round down / Fixed number of places'),
    ('Fixed paid places', 0, 'Only for "Fixed number of places".'),
    ('Minimum paid places', 1, ''),
    ('Round each cash prize to', 100, '₱1 / 10 / 50 / 100 / 500 / 1000. The rest goes to 1st place.'),
    ('PAGCOR % of reg. fee', 25, 'For the report.'),
    ('CDC % of reg. fee', 5, 'For the report.'),
    ('Hand-for-hand minutes per hand', 2, 'During hand-for-hand the clock stops; each finished hand takes this many minutes off.'),
    ('Balance tables when they differ by', 2, 'Players (2 or more).'),
    ('Final table at (players)', 9, ''),
    ('Final table name', '', 'Empty = the first open table.'),
]
for i, (f, v, n) in enumerate(rows, 2):
    ws.cell(row=i, column=1, value=f).font = Font(bold=True)
    c = ws.cell(row=i, column=2, value=v); c.fill = edit_fill; c.border = box
    if isinstance(v, int): c.number_format = '#,##0'
    ws.cell(row=i, column=3, value=n).font = Font(color='666666', italic=True)
ws.column_dimensions['A'].width = 34; ws.column_dimensions['B'].width = 44; ws.column_dimensions['C'].width = 80
ws.freeze_panes = 'A2'
row_of = {f: i for i, (f, _, _) in enumerate(rows, 2)}
def dv(options, *fields):
    d = DataValidation(type='list', formula1='"' + ','.join(options) + '"', allow_blank=True); ws.add_data_validation(d)
    for f in fields: d.add(f'B{row_of[f]}')
dv(['Yes', 'No'], 'Rebuy allowed', 'Rebuy while still playing', 'Rebuy keeps the same seat', 'Add-on allowed')
dv(['Re-Entry', 'Rebuy'], 'Re-Entry name')
dv(['From players', 'Guaranteed', 'Fixed amount'], 'Prize pool type')
dv(['7% round up', '10% round up', '12% round up', '15% round down', 'Fixed number of places'], 'ITM template')
dv(['1', '10', '50', '100', '500', '1000'], 'Round each cash prize to')

# ---------- Blind Structure ----------
ws = wb.create_sheet('Blind Structure')
header(ws, 1, ['Level', 'SB', 'BB', 'BB Ante', 'Minutes', 'Type', 'Chip race'])
lv = br = 0
for i, l in enumerate(levels, 2):
    if l['type'] == 'break': br += 1; label = f'Break {br}'
    else: lv += 1; label = lv
    vals = [label, None if l['type'] == 'break' else l['sb'], None if l['type'] == 'break' else l['bb'], None if l['type'] == 'break' else l['ante'], l['minutes'], 'Break' if l['type'] == 'break' else 'Level', '25' if l['type'] == 'break' and br == 1 else None]
    for j, v in enumerate(vals, 1):
        c = ws.cell(row=i, column=j, value=v); c.border = box
        if j > 1: c.fill = edit_fill
        if isinstance(v, int) and j in (2, 3, 4): c.number_format = '#,##0'
    if l['type'] == 'break':
        for j in range(1, 8): ws.cell(row=i, column=j).font = Font(bold=True, color='8A6A1F')
d = DataValidation(type='list', formula1='"Level,Break"', allow_blank=False); ws.add_data_validation(d); d.add('F2:F200')
for col, w in zip('ABCDEFG', [10, 12, 12, 12, 10, 10, 12]): ws.column_dimensions[col].width = w
ws.freeze_panes = 'A2'

# ---------- Guaranteed Payouts ----------
ws = wb.create_sheet('Guaranteed Payouts')
header(ws, 1, ['Place', 'Cash (₱)', 'Note'])
for i, (amt, note) in enumerate([(6400, ''), (4000, ''), (2800, ''), (1800, ''), (1400, '')], 2):
    for j, v in enumerate([i - 1, amt, note], 1):
        c = ws.cell(row=i, column=j, value=v); c.border = box
        if j > 1: c.fill = edit_fill
        if j == 2: c.number_format = '#,##0'
ws.cell(row=1, column=5, value='Optional, only for Prize pool type = Guaranteed. Cash + ticket prizes of these places must add up to the guarantee (the system checks it). Used while the pool is at the guarantee; above it the ITM template is used. Delete the rows to use the ITM template.').font = Font(color='666666', italic=True)
for col, w in zip('ABC', [8, 14, 30]): ws.column_dimensions[col].width = w
ws.column_dimensions['E'].width = 120

# ---------- Ticket Prizes ----------
ws = wb.create_sheet('Ticket Prizes')
header(ws, 1, ['From place', 'To place', 'Value (₱ each)', 'Label'])
for j, v in enumerate([1, 3, 1200, 'Main Event ticket'], 1):
    c = ws.cell(row=2, column=j, value=v); c.fill = edit_fill; c.border = box
ws.cell(row=1, column=6, value='Delete the rows if there are no ticket prizes. Each place from … to gets one ticket; the value comes off the prize pool before the cash split.').font = Font(color='666666', italic=True)
for col, w in zip('ABCD', [12, 12, 16, 34]): ws.column_dimensions[col].width = w

# ---------- Tables ----------
ws = wb.create_sheet('Tables')
header(ws, 1, ['Table', 'Seats', 'Open'])
for i, n in enumerate(['T1', 'T2', 'T3', 'T4'], 2):
    for j, v in enumerate([n, 9, 'Yes'], 1):
        c = ws.cell(row=i, column=j, value=v); c.fill = edit_fill; c.border = box
d = DataValidation(type='list', formula1='"Yes,No"', allow_blank=True); ws.add_data_validation(d); d.add('C2:C40')
ws.cell(row=1, column=5, value='Order = breaking order: the LAST open table breaks first.').font = Font(color='666666', italic=True)
for col, w in zip('ABC', [12, 10, 10]): ws.column_dimensions[col].width = w

wb.active = 1
out = os.path.join(ROOT, 'everest-tournament-template.xlsx')
wb.save(out); print('saved', out)
