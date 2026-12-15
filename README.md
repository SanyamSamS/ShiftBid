# ShiftBid

Seniority-based shift bidding for unionized workplaces. Phone first: every screen works on a phone.

- **Employees** sign in with workplace code, Emp# and password, see their slot, browse and search every line (open, taken, by area, only the ones they qualify for), star favourites in order, and pick when their slot opens. A late pick still works, from what's left. A proxy can pick for the people they stand in for.
- **Admins** create a bid, import the bid sheet and seniority list as CSV (checked before saving), set the slot length and daily window, publish, start, and run it live: pause, resume, extend, skip, correct, roll back and close. Each of these asks for a reason, which is saved.
- **Union reps** see everything read-only, check the tamper-proof record, and download exports.
- **Public viewer** (`/view/<link>`, no sign-in): lines, seniority order with full names, who is choosing now and who is next, updating live.

English and French throughout.

## How a bid runs

1. Ranks come from seniority date; the same date is ordered by last name A to Z, then first name, then Emp#.
2. Publishing gives each person a fixed slot (for example one minute, 08:00 to 18:00 on the listed days). Slots are stored in the database, so a restart loses nothing.
3. The person whose slot is open can pick. After their slot ends they can still pick from what's left; that pick is marked late.
4. Closing the bid gives everyone still without a line their highest open favourite they qualify for, then the lowest-numbered open line they qualify for. Anyone left is listed as an exception for an admin.

Rules: a line's L-SPQ must be one of the person's qualifications (`L3/ST SCTR` means L3 or SCTR; ST marks trainers, who bid the same lines). "Can Not Bid HBS Line" in the notes keeps the person off any line with an HBS day. "P - 123456" in the notes makes 123456 their proxy.

Safety: every pick locks the bid row, so picks run one at a time, and the database allows one line per person and one person per line. A repeated request (double tap, retry) returns the first answer. The record is add-only (the database refuses edits and deletes) and each entry carries a hash of the one before it.

## Run it

Needs Node 22 and PostgreSQL 14+.

```sh
npm install
cp .env.example .env.local        # set DATABASE_URL
npm run migrate
npm run seed                      # demo workplace DEMO, made-up people, a live bid; prints logins
                                  # master login: Emp# 1, password master-pass-1 (Switch button = become anyone)
npm run dev                       # http://localhost:3000
```

Real setup: `npm run create-user -- WORKPLACE "Workplace name" 900001 admin First Last` prints a one-time activation code. Sign in at `/activate`, create a bid, import the CSVs, then download activation codes for everyone from Setup.

Tests (use a separate database, `shiftbid_test` by default, or set `TEST_DATABASE_URL`):

```sh
npm test
```

They include 25 people picking the same line at the same moment (exactly one gets it), pause and resume, extend, skip, proxy, late picks, qualification rules, closing with auto-assign and the record's hash chain.

## Layout

- `db/migrations` schema
- `src/lib/engine.ts` the bidding rules and admin controls; `importer.ts` CSV reading; `importdb.ts` saving imports; `views.ts` what screens read; `audit.ts` the record
- `src/app/api` HTTP endpoints; `src/components` screens
- `scripts/seed.ts`, `scripts/fixtures.ts` demo data with made-up names
