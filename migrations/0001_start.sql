-- Everything the studio stores. Pictures themselves are in R2.
CREATE TABLE works (
  id TEXT PRIMARY KEY,
  pos REAL NOT NULL,
  title TEXT NOT NULL DEFAULT '',          -- empty shows as "Untitled"
  medium TEXT NOT NULL DEFAULT '',
  w_cm REAL, h_cm REAL, year INTEGER,      -- NULL until the artist has confirmed them
  note TEXT NOT NULL DEFAULT '',
  alt TEXT NOT NULL DEFAULT '',            -- what is in the picture, for people who can't see it
  price INTEGER, discount INTEGER NOT NULL DEFAULT 0, show_price INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'sold')),
  published INTEGER NOT NULL DEFAULT 0,
  img_l TEXT NOT NULL, img_s TEXT NOT NULL, px INTEGER NOT NULL, py INTEGER NOT NULL, tone TEXT NOT NULL,
  suggested TEXT,                          -- unconfirmed guesses, shown only in the studio
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('pct', 'amt')), val INTEGER NOT NULL CHECK (val > 0),
  work_id TEXT, starts TEXT, until TEXT,
  max_uses INTEGER NOT NULL DEFAULT 0,     -- 0 means no limit
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);
CREATE TABLE enquiries (
  id TEXT PRIMARY KEY, created_at TEXT NOT NULL,
  work_id TEXT, work_title TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL, message TEXT NOT NULL,
  reply TEXT NOT NULL CHECK (reply IN ('call', 'slot')), slot TEXT,
  coupon_id TEXT, files TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'read', 'answered', 'archived'))
);
CREATE INDEX enquiries_by_time ON enquiries(created_at);
CREATE INDEX enquiries_by_work ON enquiries(work_id);
CREATE TABLE bookings (slot TEXT PRIMARY KEY, enquiry_id TEXT NOT NULL UNIQUE);
CREATE TABLE redemptions (enquiry_id TEXT PRIMARY KEY, coupon_id TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX redemptions_by_coupon ON redemptions(coupon_id);
CREATE TABLE watches (
  id TEXT PRIMARY KEY, work_id TEXT NOT NULL, email TEXT NOT NULL, created_at TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,              -- hash of the token that lets the same browser take it back
  UNIQUE (work_id, email)
);
CREATE TABLE people (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'assistant')), created_at TEXT NOT NULL
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE hits (key TEXT NOT NULL, hour INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (key, hour)) WITHOUT ROWID;
CREATE TABLE log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
