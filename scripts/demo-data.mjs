// Made-up buyers, prices and codes for trying the studio out on your own computer.
// Every name says "Demo", every address is at example.com, and none of it is ever deployed.
export function fillDemo(db, now = Date.now()) {
  const run = (sql, ...args) => db.raw.prepare(sql).run(...args);
  const at = (hours) => new Date(now - hours * 3600e3).toISOString();
  run("UPDATE settings SET value = json_set(value, '$.hours', json(?)) WHERE key = 'site'", JSON.stringify({
    tz: 'Asia/Kolkata', minutes: 30, notice: 24, ahead: 21, closed: [],
    week: { sun: [], mon: [['11:00', '13:00'], ['16:00', '18:00']], tue: [['11:00', '13:00']], wed: [['11:00', '13:00'], ['16:00', '18:00']], thu: [['11:00', '13:00']], fri: [['16:00', '18:00']], sat: [] },
  }));
  run("UPDATE works SET title='Demo title one', medium='Demo medium', w_cm=50, h_cm=75, year=2024, price=40000, show_price=1, discount=10, suggested=NULL WHERE id='w06'");
  run("UPDATE works SET title='Demo title two', medium='Demo medium', w_cm=40, h_cm=52, year=2023, price=25000, show_price=1, status='reserved', suggested=NULL WHERE id='w07'");
  run("UPDATE works SET title='Demo title three', w_cm=45, h_cm=55, price=30000, status='sold', suggested=NULL WHERE id='w08'");
  run("UPDATE works SET published=0 WHERE id='w17'");
  const coupon = (id, code, kind, val, work, until, uses, active) => run('INSERT INTO coupons(id, code, kind, val, work_id, starts, until, max_uses, active, created_at) VALUES(?,?,?,?,?,NULL,?,?,?,?)', id, code, kind, val, work, until, uses, active, at(300));
  const day = (n) => new Date(now + n * 864e5).toISOString().slice(0, 10);
  coupon('k1', 'DEMO10', 'pct', 10, null, day(40), 5, 1); coupon('k2', 'DEMO-ONE', 'amt', 2000, 'w06', null, 1, 1); coupon('k3', 'DEMO-OLD', 'pct', 15, null, day(-20), 0, 1);
  const enquiry = (id, hours, work, n, message, reply, slot, state, code = null) => run('INSERT INTO enquiries(id, created_at, work_id, work_title, name, phone, email, message, reply, slot, coupon_id, files, state) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, at(hours), work, work ? 'Untitled' : '', `Demo Buyer ${n}`, '+91 00000 00000', `buyer${n}@example.com`, message, reply, slot, code, '[]', state);
  const slot = new Date(Date.parse(`${day(3)}T05:30:00Z`)).toISOString();
  enquiry('e1', 3, 'w06', 1, 'This is a demo message. Is this piece framed, and could it be sent to another city?', 'slot', slot, 'new', 'k1');
  run('INSERT INTO bookings(slot, enquiry_id) VALUES(?, ?)', slot, 'e1');
  enquiry('e2', 27, null, 2, 'This is a demo message. We would like a portrait of our two dogs, about two feet wide, for a wall opposite a window.', 'call', null, 'new');
  enquiry('e3', 90, 'w01', 1, 'This is a demo message. What size is this one?', 'call', null, 'answered');
  enquiry('e4', 200, 'w08', 3, 'This is a demo message. Is there another like it?', 'call', null, 'archived');
  [['w06', 1], ['w06', 3], ['w01', 1], ['w12', 4]].forEach(([w, n], i) => run('INSERT INTO watches(id, work_id, email, created_at, token) VALUES(?,?,?,?,?)', `i${i}`, w, `buyer${n}@example.com`, at(30 + i * 40), `demo-${i}`));
  [['manager', 'Demo Manager'], ['assistant', 'Demo Assistant']].forEach(([r, n]) => run('INSERT INTO people(id, email, name, role, created_at) VALUES(?,?,?,?,?)', r, `${r}@example.com`, n, r, at(500)));
  run("INSERT INTO log(at, who, action, target, detail) VALUES(?, 'owner@example.com', 'edited', 'Demo title one', 'price – → 40000')", at(26));
}
