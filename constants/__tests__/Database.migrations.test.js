// เทสต์ migration ของฐานข้อมูลในเครื่อง (constants/Database.js setupDatabase) + insertCheckIn
//
// expo-sqlite เป็น native จึงรันใน jest ไม่ได้ — แทนด้วย node:sqlite (SQLite จริงที่มากับ Node 22)
// ผ่าน adapter ที่มี API เดียวกับที่ Database.js ใช้ ทุกคำสั่ง SQL ในการ migrate จึงถูกรันจริง
// แต่ละเทสต์ได้ฐานข้อมูลใหม่ในหน่วยความจำ (โหลด Database.js ใหม่ด้วย jest.isolateModules)
//
// npx jest constants/__tests__/Database.migrations.test.js

const LATEST_VERSION = 14;

jest.mock('expo-sqlite', () => {
  // process.getBuiltinModule ข้าม resolver ของ jest ซึ่งไม่รู้จัก node:sqlite
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
  const norm = (params) => {
    const list = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
    return list.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));
  };
  const plain = (row) => (row ? { ...row } : null);
  return {
    openDatabaseAsync: async () => {
      const sync = new DatabaseSync(':memory:');
      global.__testSqlite = sync; // ให้เทสต์เข้าไปจัดฐานข้อมูลตรงๆ ได้
      return {
        execAsync: async (sql) => { sync.exec(sql); },
        runAsync: async (sql, ...params) => {
          const r = sync.prepare(sql).run(...norm(params));
          return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
        },
        getFirstAsync: async (sql, ...params) => plain(sync.prepare(sql).get(...norm(params))),
        getAllAsync: async (sql, ...params) => sync.prepare(sql).all(...norm(params)).map(plain),
        withTransactionAsync: async (fn) => {
          sync.exec('BEGIN');
          try {
            await fn();
            sync.exec('COMMIT');
          } catch (e) {
            sync.exec('ROLLBACK');
            throw e;
          }
        },
      };
    },
  };
});

/** โหลด Database.js ใหม่ = ฐานข้อมูลใหม่ */
const freshDatabase = () => {
  let mod;
  jest.isolateModules(() => {
    mod = require('../Database');
  });
  return mod;
};

const raw = () => global.__testSqlite;
const version = () => raw().prepare('PRAGMA user_version').get().user_version;
const columns = (table) => raw().prepare(`PRAGMA table_info('${table}')`).all().map((c) => c.name);
const indexes = (table) => raw().prepare(`PRAGMA index_list('${table}')`).all().map((i) => i.name);
const setting = (key) => raw().prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value;

const checkIn = (extra = {}) => ({
  project_id: 12,
  activity_id: 34,
  register_id: 5678,
  seq_no: 0,
  detect_plate_no: 'นข2628',
  detect_plate_province: 'สิงห์บุรี',
  plate_no: 'นข2628',
  plate_province: 'สิงห์บุรี',
  is_plate_manual: 0,
  photo_path: 'file:///cache/a.jpg',
  bus_type: 'พัดลม',
  passenger: '40|2|1|0',
  comp_id: 3,
  printed: 1,
  ocr_connected: 1,
  created_by: 99,
  ...extra,
});

/** ถอยฐานข้อมูลที่อัปเดตแล้วกลับไปเป็นสภาพของเวอร์ชันเก่า โดยเก็บข้อมูลแถวไว้ */
const downgradeTo = (v) => {
  const db = raw();
  if (v < 14 && v >= 11) db.exec('ALTER TABLE location_points DROP COLUMN battery');
  if (v < 13) {
    db.exec('ALTER TABLE check_ins DROP COLUMN environment');
    if (v >= 11) db.exec('ALTER TABLE location_points DROP COLUMN environment');
  }
  if (v < 12) {
    for (const c of ['role', 'can_manage']) db.exec(`ALTER TABLE users DROP COLUMN ${c}`);
  }
  if (v < 11) db.exec('DROP TABLE location_points');
  if (v < 10) {
    for (const c of ['latitude', 'longitude', 'location_accuracy']) db.exec(`ALTER TABLE check_ins DROP COLUMN ${c}`);
  }
  if (v < 9) {
    db.exec('DROP INDEX ix_checkins_project_created; DROP INDEX ix_checkins_activity_created;');
  }
  if (v < 8) db.exec("DELETE FROM settings WHERE key = 'appMode'");
  if (v < 7) {
    for (const c of ['retry_count', 'next_retry_at']) db.exec(`ALTER TABLE check_ins DROP COLUMN ${c}`);
  }
  db.exec(`PRAGMA user_version = ${v}`);
};

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => { });
});
afterEach(() => {
  console.log.mockRestore();
});

describe('ติดตั้งใหม่ (ฐานข้อมูลว่าง)', () => {
  test(`สร้างทุกตารางและขึ้นเป็น v${LATEST_VERSION}`, async () => {
    const db = freshDatabase();
    await db.setupDatabase();

    expect(version()).toBe(LATEST_VERSION);
    const tables = raw().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
    expect(tables).toEqual(expect.arrayContaining(
      ['users', 'sessions', 'settings', 'projects', 'registers', 'check_ins', 'error_logs', 'location_points']
    ));
  });

  test('check_ins มีคอลัมน์ของทุก migration', async () => {
    const db = freshDatabase();
    await db.setupDatabase();

    expect(columns('check_ins')).toEqual(expect.arrayContaining([
      'uid', 'sync_status', 'ocr_connected', // v1
      'retry_count', 'next_retry_at', // v7
      'latitude', 'longitude', 'location_accuracy', // v10
    ]));
    expect(columns('projects')).toEqual(expect.arrayContaining(
      ['bus_types', 'not_show_child_qty', 'not_show_novice_qty', 'show_slip_section_2'] // v4–v6
    ));
    expect(indexes('check_ins')).toEqual(expect.arrayContaining(
      ['ix_checkins_sync_status', 'ix_checkins_project_created', 'ix_checkins_activity_created'] // v1, v9
    ));
  });

  test('v8 ใส่ appMode = true (โหมดหนึ่ง) ไว้เสมอ', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    expect(setting('appMode')).toBe('true');
  });

  test('รันซ้ำได้ ไม่พัง ไม่เปลี่ยนอะไร (setupDatabase ถูกเรียกทุกครั้งที่เปิดแอป)', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    const before = columns('check_ins');
    await db.setupDatabase();
    expect(version()).toBe(LATEST_VERSION);
    expect(columns('check_ins')).toEqual(before);
  });
});

describe('อัปเกรดเครื่องที่มีข้อมูลอยู่แล้ว — ข้อมูลต้องไม่หาย', () => {
  const seedOldRows = async (db) => {
    await db.insertCheckIn(checkIn({ plate_no: 'กข1111' }));
    await db.insertCheckIn(checkIn({ plate_no: 'กข2222', seq_no: 1 }));
  };

  test.each([13, 12, 11, 10, 9, 8, 7, 6])('v%i → v14', async (from) => {
    const db = freshDatabase();
    await db.setupDatabase();
    await seedOldRows(db);
    raw().exec("UPDATE settings SET value = 'false' WHERE key = 'appMode'"); // เครื่องนี้ตั้งโหมดสองไว้
    downgradeTo(from);
    if (from < 8) expect(setting('appMode')).toBeUndefined();

    await db.setupDatabase();

    expect(version()).toBe(LATEST_VERSION);
    expect(columns('check_ins')).toEqual(expect.arrayContaining(
      ['retry_count', 'next_retry_at', 'latitude', 'longitude', 'location_accuracy']
    ));
    expect(indexes('check_ins')).toEqual(expect.arrayContaining(
      ['ix_checkins_project_created', 'ix_checkins_activity_created']
    ));
    expect(indexes('location_points')).toContain('ix_location_points_sync');

    const rows = raw().prepare('SELECT * FROM check_ins ORDER BY id').all();
    expect(rows.map((r) => r.plate_no)).toEqual(['กข1111', 'กข2222']);
    expect(rows.map((r) => r.seq_no)).toEqual([0, 1]);
    expect(rows[0].latitude).toBeNull(); // แถวเก่าไม่มีพิกัด = NULL ไม่ใช่ 0
    expect(rows[0].retry_count).toBe(0);
    // v8 ใส่ appMode เฉพาะเมื่อยังไม่มี — ห้ามเขียนทับโหมดที่เครื่องตั้งไว้
    expect(setting('appMode')).toBe(from < 8 ? 'true' : 'false');
  });

  test('v7 ที่เคยสลับเป็นโหมดสองไว้แล้ว: v8 ต้องไม่เขียนทับเป็นโหมดหนึ่ง', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    downgradeTo(7);
    raw().exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('appMode', 'false')");

    await db.setupDatabase();

    expect(setting('appMode')).toBe('false');
  });

  test('v9 ที่มีคอลัมน์พิกัดอยู่แล้ว (migration ค้างครึ่งทาง): รันต่อได้ไม่ error', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    raw().exec('PRAGMA user_version = 9'); // คอลัมน์ v10 อยู่แล้ว แต่เวอร์ชันยังไม่ขยับ

    await expect(db.setupDatabase()).resolves.not.toThrow();
    expect(version()).toBe(LATEST_VERSION);
  });
});

describe('insertCheckIn — ค่าที่บันทึกลงเครื่อง', () => {
  const lastRow = () => raw().prepare('SELECT * FROM check_ins ORDER BY id DESC LIMIT 1').get();

  test('พิกัดตัวเลข (โหมดสอง) เก็บเป็นตัวเลข', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    await db.insertCheckIn(checkIn({ latitude: 14.0712345, longitude: 100.6012345, location_accuracy: 12.5 }));
    expect(lastRow()).toMatchObject({ latitude: 14.0712345, longitude: 100.6012345, location_accuracy: 12.5 });
  });

  test('พิกัดจาก route params โหมดหนึ่ง (สตริง) แปลงเป็นตัวเลข', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    await db.insertCheckIn(checkIn({ latitude: '14.07', longitude: '100.6', location_accuracy: '8' }));
    expect(lastRow()).toMatchObject({ latitude: 14.07, longitude: 100.6, location_accuracy: 8 });
  });

  test.each([[null], [undefined], [''], ['null'], ['undefined'], ['abc']])(
    'ไม่มีพิกัด (%p) → NULL ห้ามเป็น 0',
    async (value) => {
      const db = freshDatabase();
      await db.setupDatabase();
      await db.insertCheckIn(checkIn({ latitude: value, longitude: value, location_accuracy: value }));
      expect(lastRow()).toMatchObject({ latitude: null, longitude: null, location_accuracy: null });
    }
  );

  test('seq_no = 0 เก็บเป็น 0 ไม่ใช่ NULL, uid เป็น ULID, เริ่มที่ sync_status 0', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    const result = await db.insertCheckIn(checkIn({ seq_no: 0 }));
    expect(result.changes).toBe(1);
    const row = lastRow();
    expect(row.seq_no).toBe(0);
    expect(row.uid).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(row.sync_status).toBe(0);
  });

  test('mileage รับได้ทั้ง chk_mile (scan.js) และ mileage', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    await db.insertCheckIn(checkIn({ chk_mile: '12345' }));
    expect(lastRow().mileage).toBe('12345');
    await db.insertCheckIn(checkIn({ mileage: '678' }));
    expect(lastRow().mileage).toBe('678');
  });
});

describe('คิวส่งขึ้น server (getUnsyncedCheckIns / markCheckInAsSyncedError)', () => {
  const setRow = (id, sql) => raw().prepare(`UPDATE check_ins SET ${sql} WHERE id = ?`).run(id);

  test('แถวที่ยังไม่เคยส่ง (0) มาก่อนแถวที่ล้ม แล้วเรียงตามเวลาสร้าง', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    for (let i = 1; i <= 4; i++) await db.insertCheckIn(checkIn());
    setRow(1, "sync_status = 4, created_at = '2026-11-24 08:00:00'");
    setRow(2, "sync_status = 0, created_at = '2026-11-24 09:00:00'");
    setRow(3, "sync_status = 3, created_at = '2026-11-24 07:00:00'");
    setRow(4, "sync_status = 0, created_at = '2026-11-24 08:30:00'");

    const queue = await db.getUnsyncedCheckIns();
    expect(queue.map((r) => r.id)).toEqual([4, 2, 3, 1]);
  });

  test('ไม่หยิบแถวที่ส่งสำเร็จแล้ว (2) หรือยังไม่ถึงเวลาลองใหม่', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    for (let i = 1; i <= 3; i++) await db.insertCheckIn(checkIn());
    setRow(1, 'sync_status = 2');
    setRow(2, "sync_status = 4, next_retry_at = datetime('now', 'localtime', '+1 hour')");
    setRow(3, "sync_status = 4, next_retry_at = datetime('now', 'localtime', '-1 minute')");

    const queue = await db.getUnsyncedCheckIns();
    expect(queue.map((r) => r.id)).toEqual([3]);
  });

  test('จำกัดครั้งละ 50 แถว', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    for (let i = 0; i < 55; i++) await db.insertCheckIn(checkIn());
    expect(await db.getUnsyncedCheckIns()).toHaveLength(50);
  });

  test('server ปฏิเสธ (4): retry_count เพิ่ม และถอยเวลา 1 → 5 นาที', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    await db.insertCheckIn(checkIn());
    const minutesAhead = () => raw().prepare(
      "SELECT ROUND((julianday(next_retry_at) - julianday('now', 'localtime')) * 1440) AS m FROM check_ins WHERE id = 1"
    ).get().m;

    await db.markCheckInAsSyncedError(1, 'invalid', 4);
    expect(raw().prepare('SELECT sync_status, retry_count, error_msg FROM check_ins WHERE id = 1').get())
      .toEqual(expect.objectContaining({ sync_status: 4, retry_count: 1, error_msg: 'invalid' }));
    expect(minutesAhead()).toBe(1);

    await db.markCheckInAsSyncedError(1, 'invalid', 4);
    expect(raw().prepare('SELECT retry_count FROM check_ins WHERE id = 1').get().retry_count).toBe(2);
    expect(minutesAhead()).toBe(5);
  });

  test('เน็ต/server ล่ม (3): ไม่ถอยเวลา ส่งใหม่รอบหน้าทันที', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    await db.insertCheckIn(checkIn());
    setRow(1, "next_retry_at = datetime('now', 'localtime', '+1 hour')");

    await db.markCheckInAsSyncedError(1, 'Network Error', 3);

    const row = raw().prepare('SELECT sync_status, next_retry_at, retry_count FROM check_ins WHERE id = 1').get();
    expect(row).toEqual(expect.objectContaining({ sync_status: 3, next_retry_at: null, retry_count: 0 }));
    expect((await db.getUnsyncedCheckIns()).map((r) => r.id)).toEqual([1]);
  });
});

describe('getScanHistory — คันที่ (vehicle_no) บนการ์ดหน้าหลัก', () => {
  const seed = async (db) => {
    for (const plate of ['กข1', 'กข2', 'ขค3', 'กข4']) await db.insertCheckIn(checkIn({ plate_no: plate }));
    await db.insertCheckIn(checkIn({ plate_no: 'อื่น1', project_id: 99 })); // กิจกรรมอื่น — ไม่นับ
  };

  test('ใหม่สุดอยู่บน คันแรกของกิจกรรม = 1 และไม่นับกิจกรรมอื่น', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    await seed(db);

    const rows = await db.getScanHistory(12);
    expect(rows.map((r) => [r.plate_no, r.vehicle_no])).toEqual([['กข4', 4], ['ขค3', 3], ['กข2', 2], ['กข1', 1]]);
    expect((await db.getScanHistory(99)).map((r) => r.vehicle_no)).toEqual([1]);
  });

  test('ค้นทะเบียนหรือโหลดทีละหน้า เลขของแต่ละคันไม่เปลี่ยน', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    await seed(db);

    expect((await db.getScanHistory(12, 'กข')).map((r) => [r.plate_no, r.vehicle_no])).toEqual([['กข4', 4], ['กข2', 2], ['กข1', 1]]);
    expect((await db.getScanHistory(12, '', 2)).map((r) => r.vehicle_no)).toEqual([4, 3]);
  });
});

describe('environment ของแถว (v13) — สลับ prod/test แล้วข้อมูลไม่ปนกัน', () => {
  const setEnv = (env) => raw().exec(`INSERT OR REPLACE INTO settings (key, value) VALUES ('environment', '${env}')`);
  const point = (extra = {}) => ({
    recorded_at: '2026-11-28 09:00:00', latitude: 14.07, longitude: 100.6, comp_id: '8012', project_id: 12, ...extra,
  });

  test('แต่ละฝั่งเห็นแต่ของตัวเอง: รายการ คันที่ ตัวนับ คิวส่งเช็กอิน และคิวส่งเส้นทาง', async () => {
    const db = freshDatabase();
    await db.setupDatabase();

    setEnv('test');
    await db.insertCheckIn(checkIn({ plate_no: 'ท1' }));
    await db.insertCheckIn(checkIn({ plate_no: 'ท2' }));
    await db.insertLocationPoint(point());
    setEnv('prod');
    await db.insertCheckIn(checkIn({ plate_no: 'พ1' })); // project_id 12 เหมือนกัน — แบบที่ prod/test ชนกันจริง
    await db.insertLocationPoint(point({ recorded_at: '2026-11-28 09:00:10' }));

    expect((await db.getScanHistory(12)).map((r) => [r.plate_no, r.vehicle_no])).toEqual([['พ1', 1]]);
    expect(await db.getCheckInsCountForId(12)).toBe(1);
    expect(await db.getPendingSyncCheckInsCountForId(12)).toBe(1);
    expect((await db.getUnsyncedCheckIns()).map((r) => r.plate_no)).toEqual(['พ1']);
    expect(await db.getTotalUnsyncedCheckInsCount()).toBe(1);
    expect((await db.getUnsyncedLocationPoints()).map((r) => r.environment)).toEqual(['prod']);
    expect(await db.getUnsyncedLocationPointsCount()).toBe(1);

    setEnv('test'); // สลับกลับ — ของเดิมอยู่ครบ
    expect((await db.getScanHistory(12)).map((r) => [r.plate_no, r.vehicle_no])).toEqual([['ท2', 2], ['ท1', 1]]);
    expect((await db.getUnsyncedCheckIns()).map((r) => r.plate_no)).toEqual(['ท1', 'ท2']);
    expect(await db.getUnsyncedLocationPointsCount()).toBe(1);
  });

  test('ไม่เคยตั้ง environment = prod (ค่าเริ่มต้นเดียวกับ EnvironmentContext)', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    raw().exec("DELETE FROM settings WHERE key = 'environment'");

    expect(await db.getCurrentEnvironment()).toBe('prod');
    await db.insertCheckIn(checkIn());
    expect(raw().prepare('SELECT environment FROM check_ins').get().environment).toBe('prod');
  });

  test('v12 → v13: แถวเก่าได้ป้ายของ environment ที่เครื่องตั้งอยู่ตอนอัปเกรด', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    await db.insertCheckIn(checkIn({ plate_no: 'เก่า' }));
    await db.insertLocationPoint(point());
    downgradeTo(12);
    setEnv('test');

    await db.setupDatabase();

    expect(version()).toBe(LATEST_VERSION);
    expect(raw().prepare('SELECT environment FROM check_ins').get().environment).toBe('test');
    expect(raw().prepare('SELECT environment FROM location_points').get().environment).toBe('test');
    expect((await db.getScanHistory(12)).map((r) => r.plate_no)).toEqual(['เก่า']);
  });
});

describe('ระดับแบตของจุดเส้นทาง (location_points.battery, v14)', () => {
  const point = (extra = {}) => ({
    recorded_at: '2026-12-20 09:00:00', latitude: 14.07, longitude: 100.6, comp_id: '8012', project_id: 12, ...extra,
  });

  test('v13 → v14: จุดที่ยังไม่ได้ส่งไม่หาย และแบตของแถวเก่าเป็น NULL ไม่ใช่ 0', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    await db.insertLocationPoint(point());
    downgradeTo(13);
    expect(columns('location_points')).not.toContain('battery');

    await db.setupDatabase();

    expect(version()).toBe(LATEST_VERSION);
    const rows = await db.getUnsyncedLocationPoints();
    expect(rows).toHaveLength(1);
    expect(rows[0].battery).toBeNull();
  });

  test('insertLocationPoint เก็บแบต ; ไม่ส่งมา = NULL ; 0 (แบตหมด) ยังเป็น 0', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    await db.insertLocationPoint(point({ battery: 76 }));
    await db.insertLocationPoint(point({ recorded_at: '2026-12-20 09:00:10' }));
    await db.insertLocationPoint(point({ recorded_at: '2026-12-20 09:00:20', battery: 0 }));

    expect((await db.getUnsyncedLocationPoints()).map((r) => r.battery)).toEqual([76, null, 0]);
  });
});

describe('getDeviceStatusSnapshot — ตัวเลขของ heartbeat (POST /lpr/device-status)', () => {
  const setEnv = (env) => raw().exec(`INSERT OR REPLACE INTO settings (key, value) VALUES ('environment', '${env}')`);
  const addProject = (id, startOffset, endOffset) => raw().exec(
    `INSERT INTO projects (project_id, activity_id, name, start_time, end_time, seq_no)
     VALUES (${id}, NULL, 'p${id}', datetime('now','localtime','${startOffset}'), datetime('now','localtime','${endOffset}'), 0)`
  );

  test('ว่างเปล่า → 0 ทุกตัว (ไม่ใช่ null)', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    expect(await db.getDeviceStatusSnapshot()).toEqual({
      projects_stored: 0, projects_active_now: 0, pending_checkins: 0, rejected_checkins: 0, pending_points: 0,
    });
  });

  test('กิจกรรมเวลาซ้อนกันนับได้ ; คิวแยกค้าง (0,3) กับถูกปฏิเสธ (4) ; นับเฉพาะ environment ปัจจุบัน', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    addProject(1, '-1 hours', '+1 hours');
    addProject(2, '-10 minutes', '+3 hours'); // ซ้อนกับ 1
    addProject(3, '+1 days', '+2 days'); // ยังไม่ถึง

    setEnv('test');
    await db.insertCheckIn(checkIn({ plate_no: 'ก1' }));
    await db.insertCheckIn(checkIn({ plate_no: 'ก2' }));
    await db.insertCheckIn(checkIn({ plate_no: 'ก3' }));
    raw().exec("UPDATE check_ins SET sync_status = 3 WHERE plate_no = 'ก2'");
    raw().exec("UPDATE check_ins SET sync_status = 4 WHERE plate_no = 'ก3'");
    await db.insertLocationPoint({ recorded_at: '2026-12-21 09:00:00', latitude: 14, longitude: 100, comp_id: '8012' });
    setEnv('prod');
    await db.insertCheckIn(checkIn({ plate_no: 'ป1' })); // คนละฝั่ง ไม่นับ
    setEnv('test');

    expect(await db.getDeviceStatusSnapshot()).toEqual({
      projects_stored: 3, projects_active_now: 2, pending_checkins: 2, rejected_checkins: 1, pending_points: 1,
    });
  });
});

describe('role ของผู้ใช้ (users.role / can_manage, v12)', () => {
  const login = (over = {}) => ({
    id: 77, username: 'u77', first_name: 'ก', last_name: 'ข', note: '', lpr_token: 'T', ...over,
  });

  test('v11 → v12: session ที่มีอยู่ไม่หาย และยังไม่มีสิทธิ์จัดการจนกว่าจะ login ใหม่', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    downgradeTo(11);
    raw().exec("INSERT INTO users (id, username) VALUES (5, 'old'); INSERT INTO sessions (user_id, lpr_token) VALUES (5, 'OLD')");

    await db.setupDatabase();

    expect(version()).toBe(LATEST_VERSION);
    const s = await db.getActiveSession();
    expect(s.lpr_token).toBe('OLD');
    expect(s.role).toBeNull();
    expect(s.can_manage).toBe(0);
  });

  test('เช็ก session ก่อน migration v12 เสร็จ (setupDatabase ไม่มีใครรอ): ยังได้ session ไม่ใช่ null', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    downgradeTo(11);
    raw().exec("INSERT INTO users (id, username) VALUES (5, 'old'); INSERT INTO sessions (user_id, lpr_token) VALUES (5, 'OLD')");

    const s = await db.getActiveSession(); // ไม่เรียก setupDatabase — แบบที่ login.js เจอบนเครื่องจริง
    expect(s).toEqual(expect.objectContaining({ lpr_token: 'OLD', username: 'old', role: null, can_manage: 0 }));
  });

  test('saveSession เก็บ role และ can_manage ; getActiveSession อ่านกลับมา', async () => {
    const db = freshDatabase();
    await db.setupDatabase();

    await db.saveSession(login({ role: 'officer2', can_manage: true }));
    expect(await db.getActiveSession()).toEqual(expect.objectContaining({ role: 'officer2', can_manage: 1 }));

    await db.saveSession(login({ role: 'area', can_manage: false }));
    expect(await db.getActiveSession()).toEqual(expect.objectContaining({ role: 'area', can_manage: 0 }));
  });

  test('server เก่าที่ไม่ส่ง role → ไม่มีสิทธิ์จัดการ (ไม่ใช่ error)', async () => {
    const db = freshDatabase();
    await db.setupDatabase();

    await db.saveSession(login());
    expect(await db.getActiveSession()).toEqual(expect.objectContaining({ role: null, can_manage: 0 }));
  });
});

describe('เส้นทางเดิน (location_points, v11)', () => {
  const point = (extra = {}) => ({
    recorded_at: '2026-11-26 09:00:00', latitude: 14.07, longitude: 100.6, accuracy: 6,
    comp_id: '8012', user_id: 99, project_id: 12, activity_id: 34, ...extra,
  });

  test('บันทึก → อ่านคิวเก่าสุดก่อน → ทำเครื่องหมายส่งแล้ว → ไม่อยู่ในคิว', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    const a = await db.insertLocationPoint(point({ recorded_at: '2026-11-26 09:00:00' }));
    const b = await db.insertLocationPoint(point({ recorded_at: '2026-11-26 09:00:10' }));
    await db.insertLocationPoint(point({ recorded_at: '2026-11-26 09:00:20' }));

    expect((await db.getUnsyncedLocationPoints(2)).map((r) => r.id)).toEqual([a, b]);
    expect(await db.getUnsyncedLocationPointsCount()).toBe(3);

    expect(await db.markLocationPointsSynced([a, b])).toBe(2);
    expect(await db.getUnsyncedLocationPointsCount()).toBe(1);
    expect(await db.markLocationPointsSynced([])).toBe(0);
  });

  test('รหัสเครื่องเก็บเป็นข้อความ ว่าง = NULL, ค่าที่ไม่มี = NULL ไม่ใช่ 0', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    await db.insertLocationPoint(point({ comp_id: 8012, speed: undefined }));
    await db.insertLocationPoint(point({ comp_id: '  ', activity_id: undefined }));
    const rows = raw().prepare('SELECT * FROM location_points ORDER BY id').all();
    expect(rows[0].comp_id).toBe('8012');
    expect(rows[0].speed).toBeNull();
    expect(rows[1].comp_id).toBeNull();
    expect(rows[1].activity_id).toBeNull();
    expect(rows[0].sync_status).toBe(0);
  });

  test('ลบจุดเก่า: ส่งแล้วเกิน 2 วัน และทุกจุดที่เกิน 14 วัน — จุดที่ยังไม่ส่งภายใน 14 วันต้องอยู่', async () => {
    const db = freshDatabase();
    await db.setupDatabase();
    const ins = (status, daysAgo) => raw().prepare(
      `INSERT INTO location_points (recorded_at, latitude, longitude, sync_status, created_at)
       VALUES ('x', 14, 100, ?, datetime('now', 'localtime', ?))`
    ).run(status, `-${daysAgo} days`);
    ins(2, 1);   // ส่งแล้ว 1 วัน → อยู่
    ins(2, 3);   // ส่งแล้ว 3 วัน → ลบ
    ins(0, 3);   // ยังไม่ส่ง 3 วัน → อยู่ (รอ server)
    ins(0, 15);  // ยังไม่ส่ง 15 วัน → ลบ

    expect(await db.pruneLocationPoints()).toBe(2);
    const left = raw().prepare('SELECT sync_status FROM location_points ORDER BY id').all().map((r) => r.sync_status);
    expect(left).toEqual([2, 0]);
  });
});
