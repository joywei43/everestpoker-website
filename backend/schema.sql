CREATE TABLE IF NOT EXISTS room(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL,data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS attempts(ip TEXT PRIMARY KEY,started INTEGER NOT NULL,count INTEGER NOT NULL);
INSERT OR IGNORE INTO room(id,version,data) VALUES(1,0,'{"queue":[],"counters":{"25 / 50 NLH":1,"50 / 50 NLH":1,"50 / 100 NLH":1,"100 / 100 NLH":1,"100 / 200 NLH":1,"25 / 50 PLO":1,"50 / 50 PLO":1,"50 / 100 PLO":1,"100 / 100 PLO":1,"100 / 200 PLO":1,"25 / 50 Others":1,"50 / 50 Others":1,"50 / 100 Others":1,"100 / 100 Others":1,"100 / 200 Others":1},"occupied":[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,0,0,0,0]],"games":["50 / 100","50 / 100","100 / 200","25 / 50"],"tableTypes":["NLH","NLH","NLH","NLH"],"calls":{},"count":"4"}');


CREATE TABLE IF NOT EXISTS ppm(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL,data TEXT NOT NULL);
INSERT OR IGNORE INTO ppm VALUES(1,0,'[]');

-- ===== Member system (phase 1: staff console) =====
-- Safe to run again on the live database: every statement is CREATE IF NOT EXISTS / INSERT OR IGNORE.

-- Player groups: one per host, plus In-House owned by Marketing.
CREATE TABLE IF NOT EXISTS member_groups(
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('host','inhouse')),
 owner TEXT NOT NULL,
 sort INTEGER NOT NULL DEFAULT 0,
 active INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO member_groups(id,name,kind,owner,sort) VALUES
 ('hee','Hee','host','Hee',1),
 ('dee','Dee','host','Dee',2),
 ('sk','SK','host','SK',3),
 ('patrick','Patrick','host','Patrick',4),
 ('joy','JOY','host','JOY',5),
 ('inhouse','In-House','inhouse','Marketing',6);

CREATE TABLE IF NOT EXISTS members(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 member_no TEXT NOT NULL UNIQUE COLLATE NOCASE,
 surname TEXT NOT NULL DEFAULT '',
 middle_name TEXT NOT NULL DEFAULT '',
 family_name TEXT NOT NULL DEFAULT '',
 nickname TEXT NOT NULL DEFAULT '',
 nationality TEXT NOT NULL DEFAULT '',
 birthday TEXT NOT NULL DEFAULT '',
 passport_id TEXT NOT NULL DEFAULT '',
 email TEXT NOT NULL DEFAULT '',
 phone TEXT NOT NULL DEFAULT '',
 whatsapp TEXT NOT NULL DEFAULT '',
 telegram TEXT NOT NULL DEFAULT '',
 line TEXT NOT NULL DEFAULT '',
 referral_id TEXT NOT NULL DEFAULT '',
 language TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','banned')),
 staff_notes TEXT NOT NULL DEFAULT '',
 group_id TEXT REFERENCES member_groups(id),
 source TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS members_nickname ON members(nickname COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS members_group ON members(group_id);

-- Every group change. Hours and rewards are credited to the group in force at the time.
CREATE TABLE IF NOT EXISTS member_group_history(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 member_id INTEGER NOT NULL REFERENCES members(id),
 group_id TEXT REFERENCES member_groups(id),
 effective_from INTEGER NOT NULL,
 changed_by TEXT NOT NULL DEFAULT '',
 note TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS group_history_member ON member_group_history(member_id,effective_from);

-- One row per finished PPM seat session. group_id is the player's group at seat-in time.
CREATE TABLE IF NOT EXISTS play_sessions(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 session_key TEXT NOT NULL UNIQUE,
 member_id INTEGER REFERENCES members(id),
 member_ref TEXT NOT NULL,
 group_id TEXT,
 play_date TEXT NOT NULL,
 table_name TEXT NOT NULL DEFAULT '',
 seat INTEGER NOT NULL DEFAULT 0,
 game_type TEXT NOT NULL DEFAULT '',
 blinds TEXT NOT NULL DEFAULT '',
 start_at INTEGER NOT NULL,
 end_at INTEGER NOT NULL,
 active_seconds INTEGER NOT NULL DEFAULT 0,
 rest_seconds INTEGER NOT NULL DEFAULT 0,
 buy_in INTEGER,
 transfer_note TEXT,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_member ON play_sessions(member_id,start_at);
CREATE INDEX IF NOT EXISTS sessions_group ON play_sessions(group_id,start_at);

-- Everything given to a player, in pesos. Voided instead of deleted.
-- free_chip = Free Chip (PromoChip), promo_cash = Promotion-Cash, promo_chip = Promotion-Chip,
-- hotel = Hotel Stay, transportation = Transportation, tournament_ticket = Tournament Tickets.
CREATE TABLE IF NOT EXISTS rewards(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 member_id INTEGER NOT NULL REFERENCES members(id),
 group_id TEXT,
 type TEXT NOT NULL, -- checked by the API (REWARD_TYPES in members.mjs); free_chip, transportation: old records only
 detail TEXT NOT NULL DEFAULT '',
 amount INTEGER NOT NULL CHECK(amount>=0),
 given_at INTEGER NOT NULL,
 recorded_by TEXT NOT NULL,
 approved_by TEXT NOT NULL DEFAULT '',
 approved_at INTEGER, -- NULL = waiting for a manager; only approved rewards count in cost totals
 voided INTEGER NOT NULL DEFAULT 0,
 void_reason TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rewards_member ON rewards(member_id,given_at);
CREATE INDEX IF NOT EXISTS rewards_group ON rewards(group_id,given_at);

CREATE TABLE IF NOT EXISTS audit_log(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 at INTEGER NOT NULL,
 actor TEXT NOT NULL DEFAULT '',
 action TEXT NOT NULL,
 member_id INTEGER,
 detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS audit_member ON audit_log(member_id,at);

CREATE TABLE IF NOT EXISTS register_attempts(ip TEXT PRIMARY KEY,started INTEGER NOT NULL,count INTEGER NOT NULL);

-- Staff accounts. Passwords are stored as salted PBKDF2-SHA256 hashes, never in plain text.
-- Create or reset accounts with: node create-staff.mjs "Name:password" ... > staff-accounts.sql  (do not commit that file)
CREATE TABLE IF NOT EXISTS staff(
 username TEXT PRIMARY KEY COLLATE NOCASE,
 display_name TEXT NOT NULL,
 pw_hash TEXT NOT NULL,
 salt TEXT NOT NULL,
 iterations INTEGER NOT NULL,
 role TEXT NOT NULL DEFAULT 'admin' CHECK(role IN ('admin','staff','senior','dealer')), -- admin = manager, staff = floor/counter, senior = Senior Dealer (read only + insurance), dealer = insurance only
 active INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL
);
-- Which staff member owns each login session (token is the same hash stored in sessions).
CREATE TABLE IF NOT EXISTS session_users(token TEXT PRIMARY KEY, username TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'admin');

-- ===== Member app (phase 2) =====
-- Members sign in with member number + birthday. Sessions last 30 days.
CREATE TABLE IF NOT EXISTS member_sessions(token TEXT PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS member_login_attempts(ip TEXT PRIMARY KEY, started INTEGER NOT NULL, count INTEGER NOT NULL);
-- Promotions shown in the member app, edited by managers in the console.
CREATE TABLE IF NOT EXISTS promotions(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 title TEXT NOT NULL,
 body TEXT NOT NULL DEFAULT '',
 starts TEXT NOT NULL DEFAULT '',
 ends TEXT NOT NULL DEFAULT '',
 active INTEGER NOT NULL DEFAULT 1,
 sort INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);

-- Member photos (small JPEG, resized in the browser before upload). Taken by staff at the counter.
CREATE TABLE IF NOT EXISTS member_photos(member_id INTEGER PRIMARY KEY REFERENCES members(id), data TEXT NOT NULL, updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT '');

-- Old member numbers after a master renumbers a member. PPM seats typed with an old number still match.
CREATE TABLE IF NOT EXISTS member_number_history(old_no TEXT PRIMARY KEY COLLATE NOCASE, member_id INTEGER NOT NULL REFERENCES members(id), changed_at INTEGER NOT NULL, changed_by TEXT NOT NULL DEFAULT '');

-- A name typed on a PPM seat that staff linked to a member while the player was still at the table.
-- seat_key = table|seat|typed name|seat-in time, so it only applies to that one sitting.
CREATE TABLE IF NOT EXISTS ppm_seat_links(seat_key TEXT PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id), created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '');

-- Unify nationality spellings (Taiwanese / TW / 台灣 → Taiwan, …). Safe to run again.
UPDATE members SET nationality='Taiwan' WHERE nationality<>'Taiwan' AND lower(trim(nationality)) IN ('taiwan','taiwanese','tw','twn','roc','republic of china','taiwan roc','台灣','臺灣','中華民國','台湾');
UPDATE members SET nationality='Philippines' WHERE nationality<>'Philippines' AND lower(trim(nationality)) IN ('philippines','philippine','filipino','filipina','ph','phl','pilipinas','菲律賓','菲律宾');
UPDATE members SET nationality='South Korea' WHERE nationality<>'South Korea' AND lower(trim(nationality)) IN ('south korea','korea','korean','republic of korea','rok','kr','kor','韓國','韩国','대한민국','한국');
UPDATE members SET nationality='Japan' WHERE nationality<>'Japan' AND lower(trim(nationality)) IN ('japan','japanese','jp','jpn','日本');
UPDATE members SET nationality='Hong Kong' WHERE nationality<>'Hong Kong' AND lower(trim(nationality)) IN ('hong kong','hongkong','hk','hkg','hong kong sar','香港');
UPDATE members SET nationality='Macau' WHERE nationality<>'Macau' AND lower(trim(nationality)) IN ('macau','macao','mo','mac','澳門','澳门');
UPDATE members SET nationality='China' WHERE nationality<>'China' AND lower(trim(nationality)) IN ('china','chinese','prc','cn','chn','people''s republic of china','mainland china','中國','中国','大陸','大陆');
UPDATE members SET nationality='Singapore' WHERE nationality<>'Singapore' AND lower(trim(nationality)) IN ('singapore','singaporean','sg','sgp','新加坡');
UPDATE members SET nationality='Thailand' WHERE nationality<>'Thailand' AND lower(trim(nationality)) IN ('thailand','thai','th','tha','泰國','泰国');
UPDATE members SET nationality='Indonesia' WHERE nationality<>'Indonesia' AND lower(trim(nationality)) IN ('indonesia','indonesian','id','idn','印尼','印度尼西亞','印度尼西亚');
UPDATE members SET nationality='Malaysia' WHERE nationality<>'Malaysia' AND lower(trim(nationality)) IN ('malaysia','malaysian','my','mys','馬來西亞','马来西亚');
UPDATE members SET nationality='Vietnam' WHERE nationality<>'Vietnam' AND lower(trim(nationality)) IN ('vietnam','viet nam','vietnamese','vn','vnm','越南');
UPDATE members SET nationality='India' WHERE nationality<>'India' AND lower(trim(nationality)) IN ('india','indian','in','ind','印度');
UPDATE members SET nationality='United States' WHERE nationality<>'United States' AND lower(trim(nationality)) IN ('united states','united states of america','usa','us','u.s.','u.s.a.','america','american','美國','美国');
UPDATE members SET nationality='Canada' WHERE nationality<>'Canada' AND lower(trim(nationality)) IN ('canada','canadian','ca','can','加拿大');
UPDATE members SET nationality='Australia' WHERE nationality<>'Australia' AND lower(trim(nationality)) IN ('australia','australian','au','aus','澳洲','澳大利亞','澳大利亚');
UPDATE members SET nationality='United Kingdom' WHERE nationality<>'United Kingdom' AND lower(trim(nationality)) IN ('united kingdom','uk','u.k.','gb','gbr','great britain','britain','british','england','english','英國','英国');

-- Cash-out recorded when a player leaves the seat in PPM (or entered later by a manager). busted=1: lost the whole buy-in.
-- Kept beside play_sessions so the existing table is never altered.
CREATE TABLE IF NOT EXISTS session_results(session_id INTEGER PRIMARY KEY REFERENCES play_sessions(id), cash_out INTEGER NOT NULL CHECK(cash_out>=0), busted INTEGER NOT NULL DEFAULT 0, entered_by TEXT NOT NULL DEFAULT 'PPM', updated_at INTEGER NOT NULL);

-- When each PPM table was running (opened or resumed → stopped or paused), for operating hours.
CREATE TABLE IF NOT EXISTS table_runs(run_key TEXT PRIMARY KEY, table_name TEXT NOT NULL, opened_at INTEGER NOT NULL, closed_at INTEGER, game_type TEXT NOT NULL DEFAULT '', blinds TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS table_runs_open ON table_runs(opened_at);

-- Operation Report: per business day, entered by managers. Amounts in pesos; NULL = not entered yet.
CREATE TABLE IF NOT EXISTS daily_reports(day TEXT PRIMARY KEY, revenue INTEGER, bbj_in INTEGER, bbj_out INTEGER, note TEXT NOT NULL DEFAULT '', updated_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);

-- Bad Beat Jackpot board per business day, in centavos: Main, 1st Reserved, and any amount paid out that day.
CREATE TABLE IF NOT EXISTS bbj_daily(day TEXT PRIMARY KEY, main_cents INTEGER, reserve_cents INTEGER, paid_cents INTEGER, updated_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);

-- Operation Report: revenue per table per business day (the day's revenue is their sum).
CREATE TABLE IF NOT EXISTS table_revenue(day TEXT NOT NULL, table_name TEXT NOT NULL, revenue INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL, PRIMARY KEY(day, table_name));

-- PPM sessions the master deleted (e.g. a table opened by mistake). Kept so the next PPM save does not bring them back.
CREATE TABLE IF NOT EXISTS deleted_sessions(session_key TEXT PRIMARY KEY, summary TEXT NOT NULL DEFAULT '', deleted_by TEXT NOT NULL DEFAULT '', deleted_at INTEGER NOT NULL);

-- Changes a manager asks for (edit / move / unlink / delete a game session). The master approves or rejects.
CREATE TABLE IF NOT EXISTS change_requests(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, target_id INTEGER NOT NULL, payload TEXT NOT NULL, reason TEXT NOT NULL,
 summary TEXT NOT NULL DEFAULT '', member_id INTEGER, requested_by TEXT NOT NULL, requested_at INTEGER NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')), decided_by TEXT, decided_at INTEGER, decision_note TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS change_requests_status ON change_requests(status, requested_at);

-- More host groups. A group can carry a label shown next to its name (e.g. a junket operator and their game).
CREATE TABLE IF NOT EXISTS group_labels(group_id TEXT PRIMARY KEY REFERENCES member_groups(id), label TEXT NOT NULL);
INSERT OR IGNORE INTO member_groups(id,name,kind,owner,sort) VALUES ('jin','JIN pogi','host','JIN pogi',7), ('aa','A.A','host','A.A',8);
INSERT OR IGNORE INTO group_labels(group_id,label) VALUES ('aa','Junket Operator · 100-200');
UPDATE member_groups SET sort=99 WHERE id='inhouse' AND sort<99; -- In-House (Marketing) listed after the hosts

-- Indexes so frequent lookups don't scan whole tables (D1 free plan counts every row read).
CREATE INDEX IF NOT EXISTS audit_action ON audit_log(action,id);
CREATE INDEX IF NOT EXISTS sessions_start ON play_sessions(start_at);
CREATE INDEX IF NOT EXISTS sessions_table_start ON play_sessions(table_name,start_at);
CREATE INDEX IF NOT EXISTS members_created ON members(created_at);
CREATE INDEX IF NOT EXISTS table_runs_close ON table_runs(closed_at);

-- Bad Beat Jackpot ledger: one collected total per business day, payouts, and the balance before the ledger started.
CREATE TABLE IF NOT EXISTS bbj_collect(day TEXT PRIMARY KEY, amount_cents INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS bbj_payouts(id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, paid_cents INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS bbj_opening(id INTEGER PRIMARY KEY CHECK(id=1), day TEXT NOT NULL, main_cents INTEGER NOT NULL, reserve_cents INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);

-- Table insurance sold by the supervisor: one row per ticket. result: pending / hit (house paid payout) / miss (house kept amount) / void.
CREATE TABLE IF NOT EXISTS insurance_tickets(id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '',
  table_name TEXT NOT NULL DEFAULT '', blinds TEXT NOT NULL DEFAULT '', street TEXT NOT NULL, pot TEXT NOT NULL DEFAULT 'Main', players INTEGER NOT NULL, outs INTEGER NOT NULL,
  odds REAL NOT NULL, pot_amount INTEGER NOT NULL, max_buy INTEGER NOT NULL, amount INTEGER NOT NULL, payout INTEGER NOT NULL, result TEXT NOT NULL DEFAULT 'pending',
  result_card TEXT, settled_at INTEGER, settled_by TEXT, void_reason TEXT, detail TEXT);
CREATE INDEX IF NOT EXISTS insurance_day ON insurance_tickets(day,id);
-- Correction requests for insurance tickets: a supervisor asks, the owner (master) approves or rejects with a reason. before/after: JSON {result, amount, payout}.
CREATE TABLE IF NOT EXISTS insurance_corrections(id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL, day TEXT NOT NULL, requested_at INTEGER NOT NULL, requested_by TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL, before TEXT NOT NULL, after TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', decided_at INTEGER, decided_by TEXT, decision_note TEXT);
CREATE INDEX IF NOT EXISTS insurance_corrections_status ON insurance_corrections(status,id);
CREATE INDEX IF NOT EXISTS insurance_corrections_ticket ON insurance_corrections(ticket_id);
CREATE TABLE IF NOT EXISTS insurance_float(id INTEGER PRIMARY KEY CHECK(id=1), day TEXT NOT NULL, balance INTEGER NOT NULL, capital INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);

-- Cage (finance): the cage page's records as JSON documents (entries, counts, players, settings…). rev orders every change so the page can fetch only what changed.
CREATE TABLE IF NOT EXISTS cage_docs(coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL, rev INTEGER NOT NULL, updated INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT '', PRIMARY KEY(coll,id));
CREATE INDEX IF NOT EXISTS cage_docs_rev ON cage_docs(rev);
CREATE TABLE IF NOT EXISTS cage_meta(id INTEGER PRIMARY KEY CHECK(id=1), rev INTEGER NOT NULL);
INSERT OR IGNORE INTO cage_meta(id,rev) VALUES(1,0);

-- Member cards (NFC). The card holds nothing but its own number (uid); it points to one member. Replaced or lost cards stay with active=0.
CREATE TABLE IF NOT EXISTS member_cards(uid TEXT PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id), active INTEGER NOT NULL DEFAULT 1, linked_at INTEGER NOT NULL, linked_by TEXT NOT NULL DEFAULT '', approved_by TEXT NOT NULL DEFAULT '', replaced_at INTEGER, replaced_by TEXT);
CREATE INDEX IF NOT EXISTS member_cards_member ON member_cards(member_id,active);

-- Cage ↔ PPM. Players who bought in at the cage and are not seated yet (PPM shows a pop-up; the cage desk can seat them too).
CREATE TABLE IF NOT EXISTS ppm_waiting(id INTEGER PRIMARY KEY AUTOINCREMENT, member_id INTEGER NOT NULL REFERENCES members(id), member_no TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'waiting', created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '', seated_at INTEGER, seated_by TEXT, table_name TEXT, seat INTEGER);
CREATE INDEX IF NOT EXISTS ppm_waiting_status ON ppm_waiting(status,created_at);
-- Chips on hold: a player (Patrick, Hee) stands up; his chips wait at the cage and he waits on ppm_waiting for a seat.
-- Seating him gives the chips back (the cage gets a chip_release); release_entry is set once released or settled at the cage.
CREATE TABLE IF NOT EXISTS ppm_holds(waiting_id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL, member_no TEXT NOT NULL, cage_player TEXT NOT NULL, amount INTEGER NOT NULL,
  hold_entry TEXT NOT NULL, release_entry TEXT, created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ppm_holds_member ON ppm_holds(member_id,release_entry);
-- "Not playing": a waiting player (bought in, or chips on hold) who goes home. PPM asks the cage to cash him out; the row goes when he sits or buys in again.
CREATE TABLE IF NOT EXISTS ppm_waiting_out(waiting_id INTEGER PRIMARY KEY, asked_at INTEGER NOT NULL, asked_by TEXT NOT NULL DEFAULT '');
-- Cage buy-ins / cash-outs already applied to PPM (so a retried request is not applied twice). Kept 7 days.
CREATE TABLE IF NOT EXISTS ppm_events(key TEXT PRIMARY KEY, at INTEGER NOT NULL, result TEXT NOT NULL DEFAULT '');

-- Staffing (manpower): staff directory, shift templates, day plans, attendance, leave and settings, as JSON documents by kind.
CREATE TABLE IF NOT EXISTS staffing_docs(kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL, updated INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT '', PRIMARY KEY(kind,id));

-- Tournaments (tournament.mjs). A tourney row holds its settings (config JSON: buy-in parts, structure, tables, ITM) and the clock.
-- Each entry is one seat life (a buy-in, or a rebuy after busting); tourney_tx is the money (buy-in, rebuy, add-on, prize paid).
CREATE TABLE IF NOT EXISTS tourney_series(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, from_day TEXT NOT NULL DEFAULT '', to_day TEXT NOT NULL DEFAULT '', points TEXT NOT NULL DEFAULT '{}', active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS tourneys(id INTEGER PRIMARY KEY AUTOINCREMENT, series_id INTEGER, name TEXT NOT NULL, day TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'setup', config TEXT NOT NULL, clock TEXT NOT NULL DEFAULT '{}', version INTEGER NOT NULL DEFAULT 1,
 overlay_cage TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL, finished_at INTEGER);
CREATE INDEX IF NOT EXISTS tourneys_status ON tourneys(status,day);
CREATE INDEX IF NOT EXISTS tourneys_series ON tourneys(series_id,day);
CREATE TABLE IF NOT EXISTS tourney_entries(id INTEGER PRIMARY KEY AUTOINCREMENT, tourney_id INTEGER NOT NULL, member_id INTEGER, member_no TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, nick TEXT NOT NULL DEFAULT '', nationality TEXT NOT NULL DEFAULT '',
 status TEXT NOT NULL DEFAULT 'active', tbl TEXT NOT NULL DEFAULT '', seat INTEGER NOT NULL DEFAULT 0, place INTEGER, place_to INTEGER, busted_at INTEGER, busted_level TEXT NOT NULL DEFAULT '',
 prize INTEGER NOT NULL DEFAULT 0, paid_at INTEGER, paid_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '',
 elim_by INTEGER, bounty INTEGER NOT NULL DEFAULT 0, bounty_paid_at INTEGER, bounty_tx INTEGER);
CREATE INDEX IF NOT EXISTS tourney_entries_t ON tourney_entries(tourney_id,status);
CREATE INDEX IF NOT EXISTS tourney_entries_member ON tourney_entries(member_id);
CREATE TABLE IF NOT EXISTS tourney_tx(id INTEGER PRIMARY KEY AUTOINCREMENT, tourney_id INTEGER NOT NULL, entry_id INTEGER, member_id INTEGER, kind TEXT NOT NULL, method TEXT NOT NULL DEFAULT 'cash',
 amount INTEGER NOT NULL DEFAULT 0, contrib INTEGER NOT NULL DEFAULT 0, fee INTEGER NOT NULL DEFAULT 0, chips INTEGER NOT NULL DEFAULT 0, voided INTEGER NOT NULL DEFAULT 0, void_reason TEXT NOT NULL DEFAULT '',
 at INTEGER NOT NULL, actor TEXT NOT NULL DEFAULT '', cage_id TEXT NOT NULL DEFAULT '',
 list_price INTEGER NOT NULL DEFAULT 0, discount INTEGER NOT NULL DEFAULT 0, ticket_value INTEGER NOT NULL DEFAULT 0, promo TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', approved_by TEXT NOT NULL DEFAULT '', card_uid TEXT NOT NULL DEFAULT '', bounty INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS tourney_tx_t ON tourney_tx(tourney_id,id);
CREATE TABLE IF NOT EXISTS tourney_events(id INTEGER PRIMARY KEY AUTOINCREMENT, tourney_id INTEGER NOT NULL, at INTEGER NOT NULL, actor TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS tourney_events_t ON tourney_events(tourney_id,id);
-- Quarterly tournament leaderboard: the guaranteed prize pool for each quarter (e.g. 2026-Q4); collected = leaderboard share of each tournament.
CREATE TABLE IF NOT EXISTS tourney_lb(quarter TEXT PRIMARY KEY, guarantee INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0, updated_by TEXT NOT NULL DEFAULT '');

-- ===== Cash-game point promotions (Admin → Promo Points) =====
-- Points are worked out from play_sessions each time; only redemptions and manual adjustments are stored.
-- rules: [{blinds:'25 / 50', min_buy_in:5000, rate:1}], options: [{key, name, points, value, reward_type}]. rounding: minute | hour (full hours per day only).
CREATE TABLE IF NOT EXISTS promo_campaigns(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, from_day TEXT NOT NULL, to_day TEXT NOT NULL, rules TEXT NOT NULL DEFAULT '[]', options TEXT NOT NULL DEFAULT '[]',
 rounding TEXT NOT NULL DEFAULT 'minute', active INTEGER NOT NULL DEFAULT 1, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT '');
-- points_c = points × 100 (redeem is negative). reward_id = the Tournament Tickets reward written to the member's Rewards.
CREATE TABLE IF NOT EXISTS promo_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER NOT NULL, member_id INTEGER NOT NULL REFERENCES members(id), kind TEXT NOT NULL, points_c INTEGER NOT NULL,
 option_key TEXT NOT NULL DEFAULT '', option_name TEXT NOT NULL DEFAULT '', value INTEGER NOT NULL DEFAULT 0, reward_id INTEGER, note TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '', approved_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
 voided INTEGER NOT NULL DEFAULT 0, void_reason TEXT NOT NULL DEFAULT '', voided_by TEXT NOT NULL DEFAULT '', voided_at INTEGER, used_at INTEGER, used_by TEXT NOT NULL DEFAULT '', used_note TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS promo_ledger_member ON promo_ledger(campaign_id,member_id);
-- The Christmas 2026 promotion, set up once (managers can change it in Admin afterwards).
INSERT INTO promo_campaigns(name,from_day,to_day,rules,options,rounding,active,note,created_at,created_by,updated_at,updated_by)
 SELECT 'Christmas Cash Game Rewards','2026-12-07','2026-12-24',
 '[{"blinds":"25 / 50","min_buy_in":5000,"rate":1},{"blinds":"50 / 100","min_buy_in":10000,"rate":2.5}]',
 '[{"key":"kob","name":"Knock Out Bounty Ticket","points":15,"value":600,"reward_type":"tournament_ticket"},{"key":"xmas","name":"Christmas Gift Special Ticket","points":25,"value":1200,"reward_type":"tournament_ticket"}]',
 'hour',1,'Points from different qualifying stakes may be combined. Tickets are non-transferable and cannot be exchanged for cash. Unredeemed points expire after the promotion.',1796572800,'setup',1796572800,'setup'
 WHERE NOT EXISTS (SELECT 1 FROM promo_campaigns WHERE name='Christmas Cash Game Rewards' AND from_day='2026-12-07');
-- Dec 9, 2026: the Christmas promotion counts full hours only, per business day (once; a manager can still change it later in Admin).
UPDATE promo_campaigns SET rounding='hour' WHERE name='Christmas Cash Game Rewards' AND from_day='2026-12-07' AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='promo.migrate.full-hours');
INSERT INTO audit_log(at,actor,action,member_id,detail) SELECT 1796745600,'setup','promo.migrate.full-hours',NULL,'Christmas Cash Game Rewards: only full hours each day count' WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='promo.migrate.full-hours');

-- Dec 13, 2026: SuperSunday ₱100,000 GTD (template supersunday), first one Sunday 3 Jan 2027 at 13:00 (the next Sundays are made from the template later) — created once, only in the live database (one that has run tournaments); change them in the tournament pages.
INSERT INTO tourneys(series_id,name,day,status,config,clock,version,created_at,created_by,updated_at) SELECT NULL,'SuperSunday 100K GTD','2027-01-03','setup','{"subtitle":"₱100,000 Guaranteed · Champion ₱50,000","test":false,"startTime":"13:00","minPlayers":0,"buyin":{"contrib":800,"fee":200,"stack":20000},"rebuy":{"enabled":true,"label":"Re-Entry","contrib":800,"fee":200,"stack":20000,"max":0,"whileActive":false,"sameSeat":false,"mode":"reentry","double":false,"promoPct":0,"promoLabel":"","doubleFee":200},"addon":{"enabled":true,"contrib":600,"fee":0,"stack":20000,"max":1,"double":true,"doubleContrib":1000,"doubleFee":0},"lateRegIdx":12,"regClosed":false,"prize":{"mode":"guaranteed","guarantee":100000,"manual":0,"unit":100,"servicePct":5,"leaderboardPct":0,"addMin":1300,"gtdTable":[{"amount":50000,"note":""},{"amount":12800,"note":""},{"amount":8600,"note":""},{"amount":6800,"note":""},{"amount":5300,"note":""},{"amount":4300,"note":""},{"amount":3600,"note":""},{"amount":3200,"note":""},{"amount":2900,"note":""},{"amount":2500,"note":""}],"tickets":[]},"regFee":{"pagcorPct":25,"cdcPct":5},"bounty":{"amount":0},"itm":{"template":"p12","places":0,"min":1},"payoutOverride":null,"payoutOverrideBy":null,"levels":[{"type":"level","sb":100,"bb":100,"ante":100,"minutes":20},{"type":"level","sb":100,"bb":200,"ante":200,"minutes":20},{"type":"level","sb":200,"bb":300,"ante":300,"minutes":20},{"type":"level","sb":200,"bb":400,"ante":400,"minutes":20},{"type":"level","sb":300,"bb":500,"ante":500,"minutes":20},{"type":"level","sb":300,"bb":600,"ante":600,"minutes":20},{"type":"break","sb":0,"bb":0,"ante":0,"minutes":10},{"type":"level","sb":400,"bb":800,"ante":800,"minutes":20},{"type":"level","sb":500,"bb":1000,"ante":1000,"minutes":20},{"type":"level","sb":600,"bb":1200,"ante":1200,"minutes":20},{"type":"level","sb":800,"bb":1600,"ante":1600,"minutes":20},{"type":"level","sb":1000,"bb":2000,"ante":2000,"minutes":20},{"type":"break","sb":0,"bb":0,"ante":0,"minutes":10,"chipRace":"100"},{"type":"level","sb":1500,"bb":3000,"ante":3000,"minutes":20},{"type":"level","sb":2000,"bb":4000,"ante":4000,"minutes":20},{"type":"level","sb":2500,"bb":5000,"ante":5000,"minutes":20},{"type":"level","sb":3000,"bb":6000,"ante":6000,"minutes":20},{"type":"level","sb":4000,"bb":8000,"ante":8000,"minutes":20},{"type":"level","sb":5000,"bb":10000,"ante":10000,"minutes":20},{"type":"break","sb":0,"bb":0,"ante":0,"minutes":10,"chipRace":"500"},{"type":"level","sb":6000,"bb":12000,"ante":12000,"minutes":15},{"type":"level","sb":8000,"bb":16000,"ante":16000,"minutes":15},{"type":"level","sb":10000,"bb":20000,"ante":20000,"minutes":15},{"type":"level","sb":15000,"bb":30000,"ante":30000,"minutes":15},{"type":"break","sb":0,"bb":0,"ante":0,"minutes":10,"chipRace":"1,000"},{"type":"level","sb":20000,"bb":40000,"ante":40000,"minutes":15},{"type":"level","sb":30000,"bb":60000,"ante":60000,"minutes":15},{"type":"level","sb":40000,"bb":80000,"ante":80000,"minutes":15},{"type":"level","sb":50000,"bb":100000,"ante":100000,"minutes":15},{"type":"level","sb":60000,"bb":120000,"ante":120000,"minutes":15},{"type":"level","sb":80000,"bb":160000,"ante":160000,"minutes":15},{"type":"level","sb":100000,"bb":200000,"ante":200000,"minutes":15},{"type":"level","sb":150000,"bb":300000,"ante":300000,"minutes":15},{"type":"break","sb":0,"bb":0,"ante":0,"minutes":10,"chipRace":"5,000"},{"type":"level","sb":200000,"bb":400000,"ante":400000,"minutes":15},{"type":"level","sb":300000,"bb":600000,"ante":600000,"minutes":15},{"type":"level","sb":400000,"bb":800000,"ante":800000,"minutes":15},{"type":"level","sb":500000,"bb":1000000,"ante":1000000,"minutes":15},{"type":"level","sb":1000000,"bb":2000000,"ante":2000000,"minutes":15}],"tables":[{"name":"T5","seats":9,"open":true},{"name":"T3","seats":9,"open":true},{"name":"T2","seats":9,"open":true},{"name":"T1","seats":9,"open":true}],"anteMode":"bb","preMinutes":0,"balance":{"threshold":2,"finalSize":9,"finalTable":""},"display":{"footer":""},"announcement":"","h4h":false,"h4hMinutes":2}','{"idx":0,"running":false,"remaining":1200000,"endsAt":null,"startedAt":null}',1,1797120000,'setup',1797120000 WHERE EXISTS (SELECT 1 FROM tourneys WHERE status='finished') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='tourney.seed.supersunday-jan27');
INSERT INTO audit_log(at,actor,action,member_id,detail) SELECT 1797120000,'setup','tourney.seed.supersunday-jan27',NULL,'SuperSunday 100K GTD created for 3 Jan 2027' WHERE EXISTS (SELECT 1 FROM tourneys WHERE status='finished') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='tourney.seed.supersunday-jan27');
-- Dec 13, 2026: SuperSunday cash-game points, same rules as the Christmas promotion (25/50 1 point an hour, 50/100 2.5; full hours; 25 points = ₱1,000 ticket).
INSERT INTO promo_campaigns(name,from_day,to_day,rules,options,rounding,active,note,created_at,created_by,updated_at,updated_by)
 SELECT 'SuperSunday Cash Game Rewards','2026-12-25','2027-01-24',
 '[{"blinds":"25 / 50","min_buy_in":5000,"rate":1},{"blinds":"50 / 100","min_buy_in":10000,"rate":2.5}]',
 '[{"key":"ss","name":"SuperSunday Ticket","points":25,"value":1000,"reward_type":"tournament_ticket"}]',
 'hour',1,'Points from different qualifying stakes may be combined. A SuperSunday Ticket (₱1,000) pays a Buy-in, Re-Entry or Add-on at SuperSunday 100K GTD. Tickets are non-transferable and cannot be exchanged for cash. Unredeemed points expire after the promotion.',1797120000,'setup',1797120000,'setup'
 WHERE NOT EXISTS (SELECT 1 FROM promo_campaigns WHERE name='SuperSunday Cash Game Rewards');

-- Prize paid to a member without their card: the Cage asks, a supervisor (admin / master) approves from their own login.
CREATE TABLE IF NOT EXISTS tourney_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tourney_id INTEGER NOT NULL,
  entry_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'pay',
  amount INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'cash',
  reason TEXT NOT NULL DEFAULT '',
  requested_by TEXT NOT NULL DEFAULT '',
  requested_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  decided_by TEXT NOT NULL DEFAULT '',
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS tourney_requests_t ON tourney_requests(tourney_id, status);

-- Dec 15, 2026: Player groups become Agents. Hee = Primary Junket Operator; Patrick, Marco, CHO and Leo (Pablo group renamed) are Agents,
-- run jointly by the house / operator (not under Hee). Marco's and CHO's players move to their agent from business day 1 Dec 2026
-- (sessions and rewards before then stay where they were). Done once; later changes are made in Admin.
INSERT OR IGNORE INTO member_groups(id,name,kind,owner,sort) SELECT 'marco','Marco','host','Marco',5 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12');
INSERT OR IGNORE INTO member_groups(id,name,kind,owner,sort) SELECT 'cho','CHO','host','CHO CAP',5 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12');
UPDATE member_groups SET name='Leo', owner='Leo Pablo' WHERE id='pablo' AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12');
INSERT OR REPLACE INTO group_labels(group_id,label) SELECT id, CASE id WHEN 'hee' THEN 'Primary Junket Operator' ELSE 'Agent' END FROM member_groups
 WHERE id IN ('hee','patrick','marco','cho','pablo') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12');
CREATE TABLE IF NOT EXISTS agent_moves(member_no TEXT PRIMARY KEY, group_id TEXT NOT NULL);
INSERT OR IGNORE INTO agent_moves(member_no,group_id) VALUES
 ('EV-000167','marco'),('EV-000168','marco'),('EV-000165','marco'),('EV-000205','marco'),('EV-000166','marco'),
 ('EV-000076','cho'),('EV-000217','cho'),('EV-000222','cho');
UPDATE play_sessions SET group_id=(SELECT a.group_id FROM agent_moves a JOIN members m ON m.member_no=a.member_no WHERE m.id=play_sessions.member_id)
 WHERE start_at>=1796083200 AND member_id IN (SELECT m.id FROM members m JOIN agent_moves a ON a.member_no=m.member_no) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12');
UPDATE rewards SET group_id=(SELECT a.group_id FROM agent_moves a JOIN members m ON m.member_no=a.member_no WHERE m.id=rewards.member_id)
 WHERE given_at>=1796083200 AND member_id IN (SELECT m.id FROM members m JOIN agent_moves a ON a.member_no=m.member_no) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12');
DELETE FROM member_group_history WHERE effective_from>=1796083200 AND member_id IN (SELECT m.id FROM members m JOIN agent_moves a ON a.member_no=m.member_no) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12');
INSERT INTO member_group_history(member_id,group_id,effective_from,changed_by,note,created_at)
 SELECT m.id, a.group_id, 1796083200, 'setup', 'Agent from business day 1 Dec 2026', 1797345000 FROM members m JOIN agent_moves a ON a.member_no=m.member_no
 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12');
INSERT INTO audit_log(at,actor,action,member_id,detail)
 SELECT 1797345000, 'setup', 'member.group', m.id, COALESCE(m.group_id,'none') || ' → ' || a.group_id || ' · from 1 Dec 2026 (earlier hours stay)' FROM members m JOIN agent_moves a ON a.member_no=m.member_no
 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12');
UPDATE members SET group_id=(SELECT a.group_id FROM agent_moves a WHERE a.member_no=members.member_no), updated_at=1797345000
 WHERE member_no IN (SELECT member_no FROM agent_moves) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12');
INSERT INTO audit_log(at,actor,action,member_id,detail) SELECT 1797345000,'setup','agents.setup-2026-12',NULL,'Agents: Hee Primary Junket Operator; Patrick, Marco, CHO, Leo agents; Marco/CHO players from 1 Dec 2026'
 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12');
DROP TABLE IF EXISTS agent_moves;

-- Dec 16, 2026: JOY = Junket Operator; MASARAP moves to SK (SK group active again) from business day 1 Dec 2026, earlier hours stay. Done once.
UPDATE member_groups SET active=1 WHERE id='sk' AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-16');
INSERT OR REPLACE INTO group_labels(group_id,label) SELECT 'joy','Junket Operator' WHERE EXISTS (SELECT 1 FROM member_groups WHERE id='joy') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-16');
UPDATE play_sessions SET group_id='sk' WHERE start_at>=1796083200 AND member_id=(SELECT id FROM members WHERE member_no='EV-000011') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-16');
UPDATE rewards SET group_id='sk' WHERE given_at>=1796083200 AND member_id=(SELECT id FROM members WHERE member_no='EV-000011') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-16');
DELETE FROM member_group_history WHERE effective_from>=1796083200 AND member_id=(SELECT id FROM members WHERE member_no='EV-000011') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-16');
INSERT INTO member_group_history(member_id,group_id,effective_from,changed_by,note,created_at)
 SELECT id,'sk',1796083200,'setup','Under SK from business day 1 Dec 2026',1797356400 FROM members WHERE member_no='EV-000011' AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-16');
INSERT INTO audit_log(at,actor,action,member_id,detail)
 SELECT 1797356400,'setup','member.group',id,COALESCE(group_id,'none') || ' → sk · from 1 Dec 2026 (earlier hours stay)' FROM members WHERE member_no='EV-000011' AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-16');
UPDATE members SET group_id='sk', updated_at=1797356400 WHERE member_no='EV-000011' AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-16');
INSERT INTO audit_log(at,actor,action,member_id,detail) SELECT 1797356400,'setup','agents.setup-2026-12-16',NULL,'JOY Junket Operator; MASARAP under SK from 1 Dec 2026'
 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-16');

-- Dec 16, 2026: SK himself (EV-222222) moves Hee → SK from business day 1 Dec 2026, earlier hours stay. Done once.
UPDATE play_sessions SET group_id='sk' WHERE start_at>=1796083200 AND member_id=(SELECT id FROM members WHERE member_no='EV-222222') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-sk-self');
UPDATE rewards SET group_id='sk' WHERE given_at>=1796083200 AND member_id=(SELECT id FROM members WHERE member_no='EV-222222') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-sk-self');
DELETE FROM member_group_history WHERE effective_from>=1796083200 AND member_id=(SELECT id FROM members WHERE member_no='EV-222222') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-sk-self');
INSERT INTO member_group_history(member_id,group_id,effective_from,changed_by,note,created_at)
 SELECT id,'sk',1796083200,'setup','SK group from business day 1 Dec 2026',1797357000 FROM members WHERE member_no='EV-222222' AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-sk-self');
INSERT INTO audit_log(at,actor,action,member_id,detail)
 SELECT 1797357000,'setup','member.group',id,COALESCE(group_id,'none') || ' → sk · from 1 Dec 2026 (earlier hours stay)' FROM members WHERE member_no='EV-222222' AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-sk-self');
UPDATE members SET group_id='sk', updated_at=1797357000 WHERE member_no='EV-222222' AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-sk-self');
INSERT INTO audit_log(at,actor,action,member_id,detail) SELECT 1797357000,'setup','agents.setup-sk-self',NULL,'SK (EV-222222) to SK group from 1 Dec 2026'
 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-sk-self');

-- Dec 20, 2026 (user): SK and everyone in his group (SK, MASARAP) move under Hee; the Leo (old Pablo) group is closed and
-- everyone in it (Alcon B., Leo Pablo, TOLENS, KOJI) moves to In-House. Both from business day 1 Dec 2026 (earlier hours stay).
-- Done once, on the live data only (EV-222222 = SK exists there).
CREATE TABLE IF NOT EXISTS agent_moves_1220(member_id INTEGER PRIMARY KEY, from_group TEXT, group_id TEXT NOT NULL);
INSERT OR IGNORE INTO agent_moves_1220(member_id,from_group,group_id)
 SELECT id, group_id, CASE group_id WHEN 'sk' THEN 'hee' ELSE 'inhouse' END FROM members WHERE group_id IN ('sk','pablo') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-20') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
UPDATE play_sessions SET group_id=(SELECT a.group_id FROM agent_moves_1220 a WHERE a.member_id=play_sessions.member_id)
 WHERE start_at>=1796083200 AND member_id IN (SELECT member_id FROM agent_moves_1220) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-20') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
UPDATE rewards SET group_id=(SELECT a.group_id FROM agent_moves_1220 a WHERE a.member_id=rewards.member_id)
 WHERE given_at>=1796083200 AND member_id IN (SELECT member_id FROM agent_moves_1220) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-20') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
DELETE FROM member_group_history WHERE effective_from>=1796083200 AND member_id IN (SELECT member_id FROM agent_moves_1220) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-20') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
INSERT INTO member_group_history(member_id,group_id,effective_from,changed_by,note,created_at)
 SELECT member_id, group_id, 1796083200, 'setup', CASE group_id WHEN 'hee' THEN 'SK group under Hee from business day 1 Dec 2026' ELSE 'Leo group closed: In-House from business day 1 Dec 2026' END, 1797754800
 FROM agent_moves_1220 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-20') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
INSERT INTO audit_log(at,actor,action,member_id,detail)
 SELECT 1797754800, 'setup', 'member.group', member_id, COALESCE(from_group,'none') || ' → ' || group_id || ' · from 1 Dec 2026 (earlier hours stay)' FROM agent_moves_1220 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-20') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
UPDATE members SET group_id=(SELECT a.group_id FROM agent_moves_1220 a WHERE a.member_id=members.id), updated_at=1797754800
 WHERE id IN (SELECT member_id FROM agent_moves_1220) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-20') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
UPDATE member_groups SET active=0 WHERE id IN ('sk','pablo') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-20') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
INSERT INTO audit_log(at,actor,action,member_id,detail) SELECT 1797754800,'setup','agents.setup-2026-12-20',NULL,
 'SK group (' || (SELECT COUNT(*) FROM agent_moves_1220 WHERE group_id='hee') || ') under Hee, Leo group (' || (SELECT COUNT(*) FROM agent_moves_1220 WHERE group_id='inhouse') || ') to In-House, from 1 Dec 2026; SK and Leo groups retired'
 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.setup-2026-12-20') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
DROP TABLE IF EXISTS agent_moves_1220;

-- Dec 21, 2026 (user): Patrick is a Junket Operator again (label only; his players and hours stay with him). Done once.
INSERT OR REPLACE INTO group_labels(group_id,label) SELECT 'patrick','Junket Operator' WHERE EXISTS (SELECT 1 FROM member_groups WHERE id='patrick') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.patrick-operator');
INSERT INTO audit_log(at,actor,action,member_id,detail) SELECT 1797823500,'setup','agents.patrick-operator',NULL,'Patrick label: Agent → Junket Operator'
 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.patrick-operator');

-- Dec 21, 2026 (user): A.A and SK groups closed. Nov and earlier stay as they were; from business day 1 Dec 2026 anyone
-- still in A.A goes to Patrick (anyone still in SK to Hee, as on 20 Dec). Both groups retired: not shown from December on.
-- Done once, on the live data only (EV-222222 = SK exists there).
CREATE TABLE IF NOT EXISTS agent_moves_1221(member_id INTEGER PRIMARY KEY, from_group TEXT, group_id TEXT NOT NULL);
INSERT OR IGNORE INTO agent_moves_1221(member_id,from_group,group_id)
 SELECT id, group_id, CASE group_id WHEN 'aa' THEN 'patrick' ELSE 'hee' END FROM members WHERE group_id IN ('aa','sk') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.close-aa-2026-12-21') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
UPDATE play_sessions SET group_id=(SELECT a.group_id FROM agent_moves_1221 a WHERE a.member_id=play_sessions.member_id)
 WHERE start_at>=1796083200 AND member_id IN (SELECT member_id FROM agent_moves_1221) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.close-aa-2026-12-21') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
UPDATE rewards SET group_id=(SELECT a.group_id FROM agent_moves_1221 a WHERE a.member_id=rewards.member_id)
 WHERE given_at>=1796083200 AND member_id IN (SELECT member_id FROM agent_moves_1221) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.close-aa-2026-12-21') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
UPDATE play_sessions SET group_id=CASE group_id WHEN 'aa' THEN 'patrick' ELSE 'hee' END WHERE start_at>=1796083200 AND group_id IN ('aa','sk') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.close-aa-2026-12-21') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
UPDATE rewards SET group_id=CASE group_id WHEN 'aa' THEN 'patrick' ELSE 'hee' END WHERE given_at>=1796083200 AND group_id IN ('aa','sk') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.close-aa-2026-12-21') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
DELETE FROM member_group_history WHERE effective_from>=1796083200 AND member_id IN (SELECT member_id FROM agent_moves_1221) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.close-aa-2026-12-21') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
INSERT INTO member_group_history(member_id,group_id,effective_from,changed_by,note,created_at)
 SELECT member_id, group_id, 1796083200, 'setup', CASE from_group WHEN 'aa' THEN 'A.A group closed: Patrick from business day 1 Dec 2026' ELSE 'SK group closed: Hee from business day 1 Dec 2026' END, 1797824400
 FROM agent_moves_1221 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.close-aa-2026-12-21') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
INSERT INTO audit_log(at,actor,action,member_id,detail)
 SELECT 1797824400, 'setup', 'member.group', member_id, COALESCE(from_group,'none') || ' → ' || group_id || ' · from 1 Dec 2026 (earlier hours stay)' FROM agent_moves_1221 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.close-aa-2026-12-21') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
UPDATE members SET group_id=(SELECT a.group_id FROM agent_moves_1221 a WHERE a.member_id=members.id), updated_at=1797824400
 WHERE id IN (SELECT member_id FROM agent_moves_1221) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.close-aa-2026-12-21') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
UPDATE member_groups SET active=0 WHERE id IN ('aa','sk') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.close-aa-2026-12-21') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
INSERT INTO audit_log(at,actor,action,member_id,detail) SELECT 1797824400,'setup','agents.close-aa-2026-12-21',NULL,
 'A.A (' || (SELECT COUNT(*) FROM agent_moves_1221 WHERE from_group='aa') || ' to Patrick) and SK (' || (SELECT COUNT(*) FROM agent_moves_1221 WHERE from_group='sk') || ' to Hee) closed from 1 Dec 2026; earlier data kept'
 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.close-aa-2026-12-21') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-222222');
DROP TABLE IF EXISTS agent_moves_1221;

-- Keep D1 rows-read low (the free plan allows 5 million a day): the operation report reads these on every refresh.
CREATE INDEX IF NOT EXISTS cage_entries_date ON cage_docs(json_extract(data,'$.date')) WHERE coll='entries';
CREATE INDEX IF NOT EXISTS table_runs_end ON table_runs(ifnull(closed_at,9223372036854775807));

-- ===== Tournament tickets with a serial number (Cage → Tickets) =====
-- Bearer tickets (whoever hands it in may use it); member_id / holder = who it was first given to, for tracking.
-- reason: presale | prize | promo | leaderboard | compensation | marketing | other. status: issued | used | void | expired.
-- reward_id: the Rewards cost record of a free ticket (voided again if the ticket expires unused).
-- cage_id: the presale cash record; expire_cage_id: the "expired (kept)" record of a presale or prize ticket.
-- for_tourney_id: the one tournament it is for (chosen when issued; empty = any, or only_for by name).
-- prize_tx_id: the tournament prize payment that gave it; used_tx_id: the tournament buy-in / re-entry / add-on that used it.
CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY AUTOINCREMENT, serial TEXT NOT NULL UNIQUE, year TEXT NOT NULL, seq INTEGER NOT NULL,
 value INTEGER NOT NULL CHECK(value>0), only_for TEXT NOT NULL DEFAULT '', valid_to TEXT NOT NULL, reason TEXT NOT NULL, source TEXT NOT NULL DEFAULT '',
 member_id INTEGER, holder TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
 issued_at INTEGER NOT NULL, issued_day TEXT NOT NULL, issued_by TEXT NOT NULL DEFAULT '', approved_by TEXT NOT NULL DEFAULT '',
 for_tourney_id INTEGER, paid_amount INTEGER NOT NULL DEFAULT 0, cage_id TEXT NOT NULL DEFAULT '', reward_id INTEGER, promo_ledger_id INTEGER, tourney_id INTEGER, entry_id INTEGER, prize_tx_id INTEGER,
 status TEXT NOT NULL DEFAULT 'issued', used_at INTEGER, used_by TEXT NOT NULL DEFAULT '', used_member_id INTEGER, used_tourney_id INTEGER, used_kind TEXT NOT NULL DEFAULT '', used_tx_id INTEGER,
 voided_at INTEGER, voided_by TEXT NOT NULL DEFAULT '', void_reason TEXT NOT NULL DEFAULT '', expired_at INTEGER, expire_cage_id TEXT NOT NULL DEFAULT '');
CREATE UNIQUE INDEX IF NOT EXISTS tickets_year_seq ON tickets(year,seq);
CREATE INDEX IF NOT EXISTS tickets_status ON tickets(status,valid_to);
CREATE INDEX IF NOT EXISTS tickets_used_tx ON tickets(used_tx_id);
CREATE INDEX IF NOT EXISTS tickets_prize_tx ON tickets(prize_tx_id);
CREATE INDEX IF NOT EXISTS tickets_member ON tickets(member_id);

-- Event posters shown as a pop-up over the public waiting list (Admin → Promotions). data = image data URL.
CREATE TABLE IF NOT EXISTS wait_posters(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL DEFAULT '', data TEXT NOT NULL, starts TEXT NOT NULL DEFAULT '', ends TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, created_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL DEFAULT '');

-- 22 Dec 2026 (owner): the two sessions of the duplicate JIN card EV-000238 (20 and 21 Dec) count for In-House, not Hee,
-- whether or not the card is already merged into EV-000044. The duplicate card itself goes to In-House while it still exists. Done once.
UPDATE play_sessions SET group_id='inhouse'
 WHERE group_id='hee' AND table_name='T2' AND buy_in=20000 AND ((play_date='2026-12-20' AND seat=5) OR (play_date='2026-12-21' AND seat=6))
 AND member_id IN (SELECT id FROM members WHERE member_no IN ('EV-000238','EV-000044')) AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.jin-inhouse-2026-12-22');
UPDATE member_group_history SET group_id='inhouse',note='In-House, not Hee (owner)' WHERE group_id='hee' AND member_id=(SELECT id FROM members WHERE member_no='EV-000238') AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.jin-inhouse-2026-12-22');
UPDATE members SET group_id='inhouse' WHERE member_no='EV-000238' AND group_id='hee' AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.jin-inhouse-2026-12-22');
INSERT INTO audit_log(at,actor,action,member_id,detail)
 SELECT unixepoch(),'setup','agents.jin-inhouse-2026-12-22',m.id,'JIN sessions 20 Dec T2 S5 and 21 Dec T2 S6: Hee → In-House' FROM members m WHERE m.member_no='EV-000044' AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='agents.jin-inhouse-2026-12-22');

-- 23 Dec 2026 (owner): JIN EV-000238 was merged into EV-000044 before Merge moved the cage's records, so his buy-ins stayed on the
-- old number. Same rules as cageFollow in members.mjs; amounts do not change. Done once, only after the member merge.
CREATE TABLE IF NOT EXISTS cage_move_jin(src TEXT PRIMARY KEY, dst TEXT);
INSERT OR IGNORE INTO cage_move_jin(src,dst)
 SELECT o.id, (SELECT k.id FROM cage_docs k WHERE k.coll='players' AND k.deleted=0 AND upper(json_extract(k.data,'$.no')) IN ('EV-000044','000044','44') ORDER BY k.id LIMIT 1)
 FROM cage_docs o WHERE o.coll='players' AND o.deleted=0 AND upper(json_extract(o.data,'$.no')) IN ('EV-000238','000238','238')
 AND NOT EXISTS (SELECT 1 FROM members WHERE member_no='EV-000238') AND EXISTS (SELECT 1 FROM members WHERE member_no='EV-000044')
 AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='cage.jin-merge-2026-12-23');
UPDATE cage_meta SET rev=rev+1 WHERE id=1 AND EXISTS (SELECT 1 FROM cage_move_jin);
-- No cage record for EV-000044 yet: the old one simply takes that number.
UPDATE cage_docs SET data=json_set(data,'$.no','EV-000044'),version=version+1,rev=(SELECT rev FROM cage_meta WHERE id=1),updated=unixepoch() WHERE coll='players' AND id IN (SELECT src FROM cage_move_jin WHERE dst IS NULL);
UPDATE cage_docs SET data=json_set(data,'$.openDep',COALESCE(json_extract(data,'$.openDep'),0)+(SELECT COALESCE(SUM(json_extract(o.data,'$.openDep')),0) FROM cage_docs o JOIN cage_move_jin j ON j.src=o.id WHERE o.coll='players' AND o.deleted=0),
 '$.openLoan',COALESCE(json_extract(data,'$.openLoan'),0)+(SELECT COALESCE(SUM(json_extract(o.data,'$.openLoan')),0) FROM cage_docs o JOIN cage_move_jin j ON j.src=o.id WHERE o.coll='players' AND o.deleted=0)),
 version=version+1,rev=(SELECT rev FROM cage_meta WHERE id=1),updated=unixepoch() WHERE coll='players' AND id IN (SELECT dst FROM cage_move_jin);
UPDATE cage_docs SET data=replace(data,(SELECT ':"'||src||'"' FROM cage_move_jin WHERE dst IS NOT NULL AND instr(cage_docs.data,':"'||src||'"')>0 LIMIT 1),(SELECT ':"'||dst||'"' FROM cage_move_jin WHERE dst IS NOT NULL LIMIT 1)),
 version=version+1,rev=(SELECT rev FROM cage_meta WHERE id=1),updated=unixepoch()
 WHERE coll IN ('entries','players','corrections') AND deleted=0 AND EXISTS (SELECT 1 FROM cage_move_jin WHERE dst IS NOT NULL AND instr(cage_docs.data,':"'||src||'"')>0);
UPDATE ppm_holds SET cage_player=(SELECT dst FROM cage_move_jin WHERE src=cage_player) WHERE cage_player IN (SELECT src FROM cage_move_jin WHERE dst IS NOT NULL);
UPDATE cage_docs SET data='null',deleted=1,version=version+1,rev=(SELECT rev FROM cage_meta WHERE id=1),updated=unixepoch(),updated_by='setup' WHERE coll='players' AND id IN (SELECT src FROM cage_move_jin WHERE dst IS NOT NULL);
INSERT INTO audit_log(at,actor,action,member_id,detail)
 SELECT unixepoch(),'setup','cage.jin-merge-2026-12-23',(SELECT id FROM members WHERE member_no='EV-000044'),'Cage records of JIN EV-000238 moved to EV-000044 (after the member merge); amounts unchanged' WHERE EXISTS (SELECT 1 FROM cage_move_jin);
DROP TABLE cage_move_jin;

-- 27 Dec 2026 (owner): two Christmas Gift Special Tickets were given without choosing the tournament, so they got the default 90 days.
-- They ended with the Christmas Gift Tournament (25 Dec). The normal expiry then marks them expired and takes their Rewards cost back.
-- Runs once: only while the ticket is unused and still has the wrong date.
INSERT INTO audit_log(at,actor,action,member_id,detail)
 SELECT unixepoch(),'setup','ticket.edit',member_id,serial||': valid until 2027-03-24 → 2026-12-25 (ended with the Christmas Gift Tournament; owner, 27 Dec 2026)'
 FROM tickets WHERE serial IN ('26-12-021-A','26-12-022-N') AND status='issued' AND valid_to='2027-03-24';
UPDATE tickets SET valid_to='2026-12-25' WHERE serial IN ('26-12-021-A','26-12-022-N') AND status='issued' AND valid_to='2027-03-24';

-- 30 Dec 2026 (owner): the schedule for 1–15 Jan 2027 was uploaded with 2026 dates. Take those 15 days (plan, attendance and the
-- cage tip schedule copied from them) off again. Rows are only marked deleted; their data stays. Runs once, and only for rows saved since 29 Dec 2026.
UPDATE cage_meta SET rev=rev+1 WHERE id=1 AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='staffing.wrong-year-2026-12-30')
 AND EXISTS (SELECT 1 FROM cage_docs WHERE coll='shifts' AND id BETWEEN '2026-01-01' AND '2026-01-15' AND deleted=0 AND updated>=1798473600);
UPDATE cage_docs SET deleted=1,version=version+1,rev=(SELECT rev FROM cage_meta WHERE id=1),updated=unixepoch(),updated_by='setup'
 WHERE coll='shifts' AND id BETWEEN '2026-01-01' AND '2026-01-15' AND deleted=0 AND updated>=1798473600 AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='staffing.wrong-year-2026-12-30');
UPDATE staffing_docs SET deleted=1,version=version+1,updated=unixepoch(),updated_by='setup'
 WHERE kind IN ('day','attend') AND id BETWEEN '2026-01-01' AND '2026-01-15' AND deleted=0 AND updated>=1798473600 AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='staffing.wrong-year-2026-12-30');
INSERT INTO audit_log(at,actor,action,member_id,detail)
 SELECT unixepoch(),'setup','staffing.wrong-year-2026-12-30',NULL,(SELECT COUNT(*) FROM staffing_docs WHERE kind='day' AND id BETWEEN '2026-01-01' AND '2026-01-15' AND deleted=1)||' day plans of 1–15 Jan 2026 removed (uploaded with the wrong year)'
 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='staffing.wrong-year-2026-12-30');

-- 30 Dec 2026 (owner): the cage shows each player's nationality after the name. Copy it once from the member profiles to the cage players
-- (names, accounts and money unchanged); from now on Admin keeps it in step. Runs once.
UPDATE cage_meta SET rev=rev+1 WHERE id=1 AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='cage.nationality-2026-12-30')
 AND EXISTS (SELECT 1 FROM cage_docs WHERE coll='players' AND deleted=0);
UPDATE cage_docs SET data=json_set(data,'$.nat',(SELECT m.nationality FROM members m WHERE m.member_no='EV-'||printf('%06d',CAST(replace(replace(upper(trim(json_extract(cage_docs.data,'$.no'))),'#',''),'EV-','') AS INTEGER)))),
 version=version+1,rev=(SELECT rev FROM cage_meta WHERE id=1),updated=unixepoch(),updated_by='setup'
 WHERE coll='players' AND deleted=0 AND json_valid(data) AND json_extract(data,'$.no') IS NOT NULL
 AND EXISTS (SELECT 1 FROM members m WHERE m.member_no='EV-'||printf('%06d',CAST(replace(replace(upper(trim(json_extract(cage_docs.data,'$.no'))),'#',''),'EV-','') AS INTEGER)) AND trim(m.nationality)<>'' AND m.nationality IS NOT json_extract(cage_docs.data,'$.nat'))
 AND NOT EXISTS (SELECT 1 FROM audit_log WHERE action='cage.nationality-2026-12-30');
INSERT INTO audit_log(at,actor,action,member_id,detail)
 SELECT unixepoch(),'setup','cage.nationality-2026-12-30',NULL,'Nationality copied from the member profiles to the cage players'
 WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action='cage.nationality-2026-12-30');
