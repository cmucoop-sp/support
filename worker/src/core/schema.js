const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)',
  'CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY, salt TEXT, hash TEXT, role TEXT, name TEXT, perms TEXT, lk_salt TEXT, lk_hash TEXT)',
  'CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, username TEXT, exp INTEGER)',
  'CREATE TABLE IF NOT EXISTS fails (k TEXT PRIMARY KEY, n INTEGER, until INTEGER)',
  'CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, who TEXT, sheet TEXT, cat TEXT, action TEXT, detail TEXT)',
  'CREATE INDEX IF NOT EXISTS log_ts ON log(ts)',
  'CREATE TABLE IF NOT EXISTS banners (id TEXT PRIMARY KEY, pos INTEGER, title TEXT, link TEXT, visible INTEGER, ts INTEGER, who TEXT, mime TEXT)',
  'CREATE TABLE IF NOT EXISTS sounds (rid INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, code TEXT, label TEXT, fid TEXT, fname TEXT, value TEXT, enabled INTEGER, ts INTEGER, who TEXT)',
  'CREATE TABLE IF NOT EXISTS files (fid TEXT, n INTEGER, mime TEXT, data TEXT, PRIMARY KEY (fid, n))',
  'CREATE TABLE IF NOT EXISTS barcode_items (id INTEGER PRIMARY KEY AUTOINCREMENT, pos INTEGER, sheet TEXT, partner TEXT, cat TEXT, name TEXT, packBar TEXT, unitBar TEXT, ts INTEGER, who TEXT, perPack TEXT)',
  'CREATE INDEX IF NOT EXISTS bc_cat ON barcode_items(cat, pos)',
  'CREATE TABLE IF NOT EXISTS barcode_stage (job TEXT, pos INTEGER, sheet TEXT, partner TEXT, cat TEXT, name TEXT, packBar TEXT, unitBar TEXT, perPack TEXT, ts INTEGER, who TEXT, PRIMARY KEY(job,pos))',
  'CREATE TABLE IF NOT EXISTS barcode_cats (cat TEXT PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS music_queue (id TEXT PRIMARY KEY, seq INTEGER, ts INTEGER, uname TEXT, who TEXT, kind TEXT, ref TEXT, url TEXT, title TEXT, thumb TEXT, status TEXT, t_start INTEGER, t_end INTEGER)',
  'CREATE INDEX IF NOT EXISTS mq_status ON music_queue(status, seq)',
  'CREATE TABLE IF NOT EXISTS backups (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, ts INTEGER, name TEXT, hash TEXT, data TEXT)',
  'CREATE TABLE IF NOT EXISTS stock_data (n INTEGER PRIMARY KEY, data TEXT)',   // สินค้าค้างสต็อก (ระบบเก่า: รวมทุกหมวด) — ใช้เฉพาะย้ายข้อมูลเข้า stock_grp
  'CREATE TABLE IF NOT EXISTS stock_grp (g TEXT, ver INTEGER, n INTEGER, data TEXT, PRIMARY KEY (g, ver, n))',   // สินค้าค้างสต็อก: แยกรายหมวด ver 0 = ปัจจุบัน, 1 = ฉบับก่อนหน้า
  'CREATE TABLE IF NOT EXISTS market_data (n INTEGER PRIMARY KEY, data TEXT)'   // แบ่งสถานะตลาดเป็นก้อน ไม่ให้เกินขนาดแถว D1
];

const SCHEMA_VERSION = 'branch-media-1';

SCHEMA.push(
  'CREATE TABLE IF NOT EXISTS write_revisions (scope TEXT PRIMARY KEY, revision INTEGER NOT NULL CONSTRAINT revision_conflict CHECK(revision>=0))',
  'CREATE TABLE IF NOT EXISTS kv_chunks (k TEXT, n INTEGER, data TEXT, PRIMARY KEY(k,n))',
  'CREATE TABLE IF NOT EXISTS barcode_backup_items (backup_id INTEGER, pos INTEGER, partner TEXT, cat TEXT, name TEXT, packBar TEXT, unitBar TEXT, perPack TEXT)',
  'CREATE INDEX IF NOT EXISTS bbi_backup ON barcode_backup_items(backup_id,pos)',
  'CREATE TABLE IF NOT EXISTS barcode_backup_cats (backup_id INTEGER, cat TEXT, PRIMARY KEY(backup_id,cat))',
  'CREATE INDEX IF NOT EXISTS bc_pos ON barcode_items(pos)',
  'CREATE INDEX IF NOT EXISTS bc_name ON barcode_items(cat,name)',
  'CREATE INDEX IF NOT EXISTS bc_pack ON barcode_items(packBar)',
  'CREATE INDEX IF NOT EXISTS bc_unit ON barcode_items(unitBar)',
  'CREATE INDEX IF NOT EXISTS bc_stage_ts ON barcode_stage(ts)',
  'CREATE INDEX IF NOT EXISTS sg_ver ON stock_grp(ver,g,n)',
  'CREATE INDEX IF NOT EXISTS log_sheet_id ON log(sheet,id DESC)',
  'CREATE INDEX IF NOT EXISTS sessions_exp ON sessions(exp)',
  'CREATE INDEX IF NOT EXISTS sessions_user ON sessions(username)',
  'CREATE INDEX IF NOT EXISTS fails_until ON fails(until)',
  'CREATE INDEX IF NOT EXISTS mq_user ON music_queue(uname,status)',
  'CREATE INDEX IF NOT EXISTS mq_ref ON music_queue(ref,status)',
  "CREATE TRIGGER IF NOT EXISTS keep_admin_delete BEFORE DELETE ON users WHEN OLD.role='admin' AND (SELECT COUNT(*) FROM users WHERE role='admin')<=1 BEGIN SELECT RAISE(ABORT,'ต้องมี Admin อย่างน้อย 1 คน'); END",
  "CREATE TRIGGER IF NOT EXISTS keep_admin_update BEFORE UPDATE OF role ON users WHEN OLD.role='admin' AND NEW.role<>'admin' AND (SELECT COUNT(*) FROM users WHERE role='admin')<=1 BEGIN SELECT RAISE(ABORT,'ต้องมี Admin อย่างน้อย 1 คน'); END"
);

const EXPIRY_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS expiry_lots (
    id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL UNIQUE, create_hash TEXT NOT NULL,
    barcode TEXT NOT NULL, name TEXT NOT NULL, branch TEXT NOT NULL, location TEXT NOT NULL,
    expires TEXT NOT NULL, quantity REAL CHECK(quantity IS NULL OR (quantity>=0 AND quantity<=1000000000)), unit TEXT NOT NULL,
    note TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','acknowledged','closed')),
    version INTEGER NOT NULL DEFAULT 1 CONSTRAINT expiry_revision_conflict CHECK(version>0),
    created_ts INTEGER NOT NULL, created_user TEXT NOT NULL, created_by TEXT NOT NULL,
    updated_ts INTEGER NOT NULL, updated_by TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS expiry_status_date ON expiry_lots(status,expires,id)',
  'CREATE INDEX IF NOT EXISTS expiry_branch_date ON expiry_lots(branch,status,expires,id)',
  'CREATE INDEX IF NOT EXISTS expiry_barcode ON expiry_lots(barcode)',
  'CREATE TABLE IF NOT EXISTS expiry_events (lot_id INTEGER NOT NULL, version INTEGER NOT NULL, ts INTEGER NOT NULL, who TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL, PRIMARY KEY(lot_id,version))'
];

SCHEMA.push(...EXPIRY_SCHEMA);

const EXPIRY_ITEMS_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS expiry_item_links (
    lot_id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL, item_no INTEGER NOT NULL CHECK(item_no>0),
    deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)), UNIQUE(group_id,item_no)
  )`,
  `CREATE VIEW IF NOT EXISTS expiry_records AS SELECT l.*, COALESCE(i.group_id,l.id) AS group_id,
    COALESCE(i.item_no,1) AS item_no, COALESCE(i.deleted,0) AS deleted
    FROM expiry_lots l LEFT JOIN expiry_item_links i ON i.lot_id=l.id`
];
SCHEMA.push(...EXPIRY_ITEMS_SCHEMA);

const EXPIRY_OPTIONS_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS expiry_groups (group_id INTEGER PRIMARY KEY,lot_no INTEGER NOT NULL UNIQUE CHECK(lot_no>0))',
  // Preserve labels already issued. Only new groups consume the next lot number.
  `INSERT OR IGNORE INTO expiry_groups(group_id,lot_no)
    SELECT DISTINCT group_id,group_id FROM expiry_records WHERE group_id NOT IN (SELECT group_id FROM expiry_groups)`,
  'CREATE TABLE IF NOT EXISTS expiry_locations (branch TEXT NOT NULL,name TEXT NOT NULL,created_ts INTEGER NOT NULL,created_by TEXT NOT NULL,PRIMARY KEY(branch,name))',
  'DROP VIEW IF EXISTS expiry_records',
  `CREATE VIEW expiry_records AS SELECT l.*,COALESCE(i.group_id,l.id) AS group_id,
    COALESCE(i.item_no,1) AS item_no,COALESCE(i.deleted,0) AS deleted,
    COALESCE(g.lot_no,COALESCE(i.group_id,l.id)) AS group_no
    FROM expiry_lots l LEFT JOIN expiry_item_links i ON i.lot_id=l.id
    LEFT JOIN expiry_groups g ON g.group_id=COALESCE(i.group_id,l.id)`
];
SCHEMA.push(...EXPIRY_OPTIONS_SCHEMA);

const USER_LINK_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS user_login_links (username TEXT PRIMARY KEY,login_key TEXT NOT NULL,link_hash TEXT NOT NULL,saved_ts INTEGER NOT NULL)'
];
SCHEMA.push(...USER_LINK_SCHEMA);

const ASSETS_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS asset_items (
    id TEXT PRIMARY KEY, seq INTEGER NOT NULL UNIQUE CHECK(seq>0),
    name TEXT NOT NULL, code TEXT NOT NULL, code_key TEXT UNIQUE,
    received TEXT NOT NULL, location TEXT NOT NULL, image_url TEXT NOT NULL, note TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('normal','irreparable','repair','reduced')),
    amounts TEXT NOT NULL,
    version INTEGER NOT NULL CHECK(version>0), request_id TEXT NOT NULL UNIQUE, create_hash TEXT NOT NULL,
    created_user TEXT NOT NULL, created_ts INTEGER NOT NULL, updated_by TEXT NOT NULL, updated_ts INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS asset_location ON asset_items(location,seq)',
  'CREATE INDEX IF NOT EXISTS asset_status ON asset_items(status,seq)',
  'CREATE TABLE IF NOT EXISTS asset_events (asset_id TEXT NOT NULL,version INTEGER NOT NULL,ts INTEGER NOT NULL,who TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL,request_id TEXT UNIQUE,PRIMARY KEY(asset_id,version))'
];
SCHEMA.push(...ASSETS_SCHEMA);

const EXPIRY_PRODUCT_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS expiry_products (code_key TEXT NOT NULL,branch TEXT NOT NULL,code TEXT NOT NULL,name TEXT NOT NULL,group_code TEXT NOT NULL,PRIMARY KEY(code_key,branch,group_code,name))',
  'CREATE INDEX IF NOT EXISTS expiry_products_branch ON expiry_products(branch,code_key)'
];

const OBSOLETE_CATALOG_CLEANUP = [
  ...['barcode_items', 'stock_data', 'market_data', 'expiry_lots', 'stock_grp', 'kv', 'kv_chunks'].flatMap(
    table => ['insert', 'update', 'delete'].map(ev => `DROP TRIGGER IF EXISTS catalog_dirty_${table}_${ev}`)
  ),
  'DROP TABLE IF EXISTS product_catalog_records',
  'DROP TABLE IF EXISTS product_catalog',
  'DROP TABLE IF EXISTS product_catalog_state',
  'DROP TABLE IF EXISTS expiry_products'
];

SCHEMA.push(...EXPIRY_PRODUCT_SCHEMA, ...OBSOLETE_CATALOG_CLEANUP);

const schemaPromises = new WeakMap();

async function ensureSchema(db) {
  let ready = schemaPromises.get(db);
  const first = !ready;
  if (!ready) {
    ready = (async () => {
      try {
        const version = await db.prepare('SELECT v FROM kv WHERE k=?').bind('SCHEMA_VERSION').first();
        if (version && version.v === SCHEMA_VERSION) return false;
      } catch (e) { if (!/no such table/i.test(String(e))) throw e; }
      try {
        await db.batch(SCHEMA.map(sql => db.prepare(sql)));
        const cols = (await db.prepare('PRAGMA table_info(barcode_items)').all()).results || [];
        if (!cols.some(c => c.name === 'perPack')) {
          try { await db.prepare('ALTER TABLE barcode_items ADD COLUMN perPack TEXT').run(); }
          catch (e) {
            const after = (await db.prepare('PRAGMA table_info(barcode_items)').all()).results || [];
            if (!after.some(c => c.name === 'perPack')) throw e;
          }
        }
        for (const [tbl, idxSql] of [
          ['banners', 'CREATE INDEX IF NOT EXISTS banners_branch ON banners(branch, pos)'],
          ['sounds', 'CREATE INDEX IF NOT EXISTS sounds_branch ON sounds(branch, rid)'],
          ['music_queue', 'CREATE INDEX IF NOT EXISTS mq_branch_status ON music_queue(branch, status, seq)']
        ]) {
          const tcols = (await db.prepare('PRAGMA table_info(' + tbl + ')').all()).results || [];
          if (!tcols.some(c => c.name === 'branch')) {
            try { await db.prepare("ALTER TABLE " + tbl + " ADD COLUMN branch TEXT NOT NULL DEFAULT 'center'").run(); }
            catch (e) {
              const after = (await db.prepare('PRAGMA table_info(' + tbl + ')').all()).results || [];
              if (!after.some(c => c.name === 'branch')) throw e;
            }
          }
          await db.prepare(idxSql).run();
        }
        await db.prepare('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v WHERE kv.v<>excluded.v').bind('SCHEMA_VERSION', SCHEMA_VERSION).run();
        return true;
      } catch (e) {
        if (/exceeded.*write limit|daily row write limit/i.test(String(e))) return false;
        throw e;
      }
    })();
    schemaPromises.set(db, ready);
    ready.catch(() => schemaPromises.delete(db));
  }
  return (await ready) && first;
}

export { SCHEMA, SCHEMA_VERSION, USER_LINK_SCHEMA, EXPIRY_OPTIONS_SCHEMA, EXPIRY_ITEMS_SCHEMA, ASSETS_SCHEMA, EXPIRY_SCHEMA, EXPIRY_PRODUCT_SCHEMA, OBSOLETE_CATALOG_CLEANUP, schemaPromises, ensureSchema };
