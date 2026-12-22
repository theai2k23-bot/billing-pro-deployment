


console.log("Node Version:", process.version);
console.log("Module Version:", process.versions.modules);

const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");
const appPaths = require("./app-paths");
const { applyMigrations } = require("./billing-migrations");

const REQUIRED_TABLES = [
    "customers",
    "invoice_items",
    "invoices",
    "products",
    "settings",
    "users"
];

const restoreStatePath = path.join(appPaths.dataDir, "restore-state.json");

appPaths.ensureAppFolders();
finishPendingRestore();
appPaths.ensureDatabase();

console.log("DB FILE =", appPaths.dbPath);

let db = openDatabase();

function openDatabase() {
    return new Database(appPaths.dbPath);
}

function ensureSchema() {
    db.exec(`
        CREATE TABLE IF NOT EXISTS products (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_name TEXT,
            category TEXT,
            price REAL,
            gst REAL,
            stock INTEGER
        );

        CREATE TABLE IF NOT EXISTS customers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT,
            phone TEXT,
            email TEXT,
            address TEXT
        );

        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT,
            password TEXT,
            email TEXT,
            role TEXT
        );

        CREATE TABLE IF NOT EXISTS invoices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            invoice_no TEXT,
            customer_name TEXT,
            phone TEXT,
            email TEXT,
            address TEXT,
            staff TEXT,
            paid_amount REAL,
            balance_amount REAL,
            gst REAL,
            discount REAL,
            total REAL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS invoice_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            invoice_no TEXT,
            product_id INTEGER,
            product_name TEXT,
            quantity INTEGER,
            price REAL,
            gst REAL,
            discount REAL,
            total REAL
        );

        CREATE TABLE IF NOT EXISTS settings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            company_name TEXT,
            phone TEXT,
            email TEXT,
            address TEXT,
            gst_number TEXT,
            invoice_prefix TEXT,
            logo TEXT,
            invoice_background TEXT,
            banner TEXT,
            password TEXT,
            recovery_email TEXT,
            staff_names TEXT,
            auto_backup TEXT,
            backup_destination TEXT,
            backup_time TEXT,
            last_backup_date TEXT
        );

        INSERT OR IGNORE INTO settings (
            id, company_name, invoice_prefix, auto_backup,
            backup_destination, backup_time, last_backup_date
        )
        VALUES (
            1, 'Billing Pro', 'INV', 'OFF', 'LOCAL', '23:00', ''
        );

        CREATE INDEX IF NOT EXISTS idx_invoices_invoice_no
        ON invoices(invoice_no);
        CREATE INDEX IF NOT EXISTS idx_invoices_created_at
        ON invoices(created_at);
        CREATE INDEX IF NOT EXISTS idx_invoices_customer_name
        ON invoices(customer_name);
        CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice_no
        ON invoice_items(invoice_no);
        CREATE INDEX IF NOT EXISTS idx_invoice_items_product_id
        ON invoice_items(product_id);
        CREATE INDEX IF NOT EXISTS idx_products_stock
        ON products(stock);
    `);

    const productColumns = db.prepare("PRAGMA table_info(products)").all();
    if(!productColumns.some(column=>column.name==="price_includes_gst")){
        db.exec(`
            ALTER TABLE products
            ADD COLUMN price_includes_gst INTEGER NOT NULL DEFAULT 0
        `);
    }

    const invoiceItemColumns = db.prepare("PRAGMA table_info(invoice_items)").all();
    if(!invoiceItemColumns.some(column=>column.name==="price_includes_gst")){
        db.exec(`
            ALTER TABLE invoice_items
            ADD COLUMN price_includes_gst INTEGER NOT NULL DEFAULT 0
        `);
    }

    const duplicateUsers =
    db.prepare(`
        SELECT username
        FROM users
        WHERE username IS NOT NULL
        GROUP BY lower(username)
        HAVING count(*) > 1
        LIMIT 1
    `).get();
    if(!duplicateUsers){
        db.exec(`
            CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_unique
            ON users(lower(username));
        `);
    }

    const duplicateInvoices =
    db.prepare(`
        SELECT invoice_no
        FROM invoices
        WHERE invoice_no IS NOT NULL
        GROUP BY invoice_no
        HAVING count(*) > 1
        LIMIT 1
    `).get();
    if(!duplicateInvoices){
        db.exec(`
            CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_invoice_no_unique
            ON invoices(invoice_no);
        `);
    }

    db.pragma("foreign_keys = ON");
    applyMigrations(db);
}

ensureSchema();

function validateDatabase(filePath) {
    const restoreDb = new Database(filePath, {
        readonly: true,
        fileMustExist: true
    });

    try {
        const integrity =
        restoreDb.pragma("integrity_check");

        if (
            !integrity.length ||
            integrity[0].integrity_check !== "ok"
        ) {
            throw new Error("Backup file is damaged");
        }

        const tables =
        restoreDb.prepare(
            "SELECT name FROM sqlite_master WHERE type='table'"
        ).all()
        .map(row => row.name);

        const missingTable =
        REQUIRED_TABLES.find(table => !tables.includes(table));

        if (missingTable) {
            throw new Error(`Backup is missing ${missingTable} table`);
        }
    }
    finally {
        restoreDb.close();
    }
}

function readRestoreState() {
    if (!fs.existsSync(restoreStatePath)) {
        return null;
    }

    try {
        return JSON.parse(
            fs.readFileSync(restoreStatePath, "utf8")
        );
    }
    catch (err) {
        console.log("Restore state read failed:", err);
        return null;
    }
}

function clearRestoreState() {
    if (fs.existsSync(restoreStatePath)) {
        fs.unlinkSync(restoreStatePath);
    }
}

function safeUnlink(filePath) {
    try {
        if (filePath && fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
    }
    catch (err) {
        console.log("File cleanup failed:", err);
    }
}

function finishPendingRestore() {
    const state = readRestoreState();

    if (!state || !state.restoreFile) {
        clearRestoreState();
        return;
    }

    try {
        validateDatabase(state.restoreFile);
        fs.copyFileSync(state.restoreFile, appPaths.dbPath);
        validateDatabase(appPaths.dbPath);
        safeUnlink(state.restoreFile);
        clearRestoreState();

        console.log("Pending database restore completed after restart");
    }
    catch (err) {
        console.log("Pending restore recovery failed:", err);

        try {
            if (state.safetyBackup) {
                validateDatabase(state.safetyBackup);
                fs.copyFileSync(state.safetyBackup, appPaths.dbPath);
                console.log("Database restored from safety backup");
            }
        }
        catch (rollbackErr) {
            console.log("Safety backup recovery failed:", rollbackErr);
        }
        finally {
            safeUnlink(state.restoreFile);
            clearRestoreState();
        }
    }
}

function restoreDatabaseFromFile(sourceFile) {
    appPaths.ensureAppFolders();
    validateDatabase(sourceFile);

    const timestamp = Date.now();
    const safetyBackup =
    path.join(appPaths.backupsDir, `pre-restore-${timestamp}.db`);

    const restoreFile =
    path.join(appPaths.backupsDir, `restore-source-${timestamp}.db`);

    fs.copyFileSync(appPaths.dbPath, safetyBackup);
    validateDatabase(safetyBackup);

    fs.copyFileSync(sourceFile, restoreFile);
    validateDatabase(restoreFile);

    fs.writeFileSync(
        restoreStatePath,
        JSON.stringify({
            restoreFile,
            safetyBackup,
            startedAt: new Date().toISOString()
        }, null, 2)
    );

    try {
        db.close();
        fs.copyFileSync(restoreFile, appPaths.dbPath);
        validateDatabase(appPaths.dbPath);
        db = openDatabase();
        safeUnlink(restoreFile);
        clearRestoreState();

        return safetyBackup;
    }
    catch (err) {
        try {
            fs.copyFileSync(safetyBackup, appPaths.dbPath);
            db = openDatabase();
        }
        catch (rollbackErr) {
            console.log("Restore rollback failed:", rollbackErr);
        }

        throw err;
    }
}

module.exports = {
    prepare(...args) {
        return db.prepare(...args);
    },

    exec(...args) {
        return db.exec(...args);
    },

    pragma(...args) {
        return db.pragma(...args);
    },

    transaction(...args) {
        return db.transaction(...args);
    },

    backup(...args) {
        return db.backup(...args);
    },

    close() {
        return db.close();
    },

    restoreDatabaseFromFile
};

