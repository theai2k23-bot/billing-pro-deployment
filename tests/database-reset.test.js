const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");

const root = path.join(__dirname, "..");
const settingsRoutePath = path.join(root, "public", "routes", "settings.js");
const invoicesRoutePath = path.join(root, "public", "routes", "invoices.js");

function installTransactions(db){
    db.transaction = callback=>()=> {
        db.exec("BEGIN");
        try{
            const result = callback();
            db.exec("COMMIT");
            return result;
        }
        catch(error){
            db.exec("ROLLBACK");
            throw error;
        }
    };
    db.backup = async()=>{};
}

function createRouter(routes){
    const router = {
        get(route,...handlers){
            routes.set(`GET ${route}`,handlers[handlers.length - 1]);
            return router;
        },
        post(route,...handlers){
            routes.set(`POST ${route}`,handlers[handlers.length - 1]);
            return router;
        },
        put(route,...handlers){
            routes.set(`PUT ${route}`,handlers[handlers.length - 1]);
            return router;
        }
    };
    return router;
}

function createSettingsRoutes(db,dataDir){
    const routes = new Map();
    const router = createRouter(routes);
    const authSession = {
        requireAuth:(req,res,next)=>next(),
        requireAdmin:(req,res,next)=>next()
    };
    const multer = ()=>({single:()=>()=>{}});
    multer.diskStorage = options=>options;
    multer.MulterError = class MulterError extends Error {};
    const appPaths = {
        dataDir,
        backupsDir:path.join(dataDir,"backups"),
        uploadsDir:path.join(dataDir,"uploads")
    };
    const originalLoad = Module._load;

    Module._load = function(request,parent,isMain){
        if(request === "express"){
            return {Router:()=>router};
        }
        if(request === "bcrypt"){
            return {hash:async password=>`hashed:${password}`,compare:async()=>false};
        }
        if(request === "multer"){
            return multer;
        }
        if(request === "../../db" && parent.filename === settingsRoutePath){
            return db;
        }
        if(request === "../../app-paths" && parent.filename === settingsRoutePath){
            return appPaths;
        }
        if(request === "../../auth-session" && parent.filename === settingsRoutePath){
            return authSession;
        }
        return originalLoad.call(this,request,parent,isMain);
    };

    try{
        delete require.cache[settingsRoutePath];
        require(settingsRoutePath);
    }
    finally{
        Module._load = originalLoad;
        delete require.cache[settingsRoutePath];
    }

    return routes;
}

function createInvoiceRoutes(db){
    const routes = new Map();
    const router = createRouter(routes);
    const authSession = {
        requireAuth:(req,res,next)=>next(),
        requireAdmin:(req,res,next)=>next()
    };
    const originalLoad = Module._load;

    Module._load = function(request,parent,isMain){
        if(request === "express"){
            return {Router:()=>router};
        }
        if(request === "exceljs"){
            return {Workbook:class {}};
        }
        if(request === "pdfkit"){
            return class {};
        }
        if(request === "nodemailer"){
            return {createTransport:()=>({sendMail:async()=>{}})};
        }
        if(request === "../../db" && parent.filename === invoicesRoutePath){
            return db;
        }
        if(request === "../../auth-session" && parent.filename === invoicesRoutePath){
            return authSession;
        }
        return originalLoad.call(this,request,parent,isMain);
    };

    try{
        delete require.cache[invoicesRoutePath];
        require(invoicesRoutePath);
    }
    finally{
        Module._load = originalLoad;
        delete require.cache[invoicesRoutePath];
    }

    return routes;
}

function createDatabase(filePath){
    const db = new DatabaseSync(filePath);
    installTransactions(db);
    db.exec(`
        CREATE TABLE customers(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT,phone TEXT,email TEXT,address TEXT
        );
        CREATE TABLE products(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_name TEXT,category TEXT,price REAL,gst REAL,stock INTEGER
        );
        CREATE TABLE users(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT,password TEXT,email TEXT,role TEXT
        );
        CREATE TABLE invoices(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            invoice_no TEXT,customer_name TEXT,phone TEXT,email TEXT,address TEXT,
            staff TEXT,paid_amount REAL,balance_amount REAL,gst REAL,discount REAL,
            total REAL,created_at TEXT
        );
        CREATE TABLE invoice_items(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            invoice_no TEXT,product_id INTEGER,product_name TEXT,quantity INTEGER,
            price REAL,gst REAL,discount REAL,total REAL
        );
        CREATE TABLE settings(
            id INTEGER PRIMARY KEY AUTOINCREMENT,company_name TEXT,password TEXT
        );
        CREATE TABLE invoice_payment_transactions(
            id INTEGER PRIMARY KEY AUTOINCREMENT,invoice_no TEXT,amount REAL,
            method TEXT,paid_at TEXT,source TEXT,created_at TEXT,created_by TEXT
        );
        CREATE TABLE invoice_payment_history(
            id INTEGER PRIMARY KEY AUTOINCREMENT,payment_id INTEGER,invoice_no TEXT,
            old_amount REAL,new_amount REAL,old_method TEXT,new_method TEXT,
            old_paid_at TEXT,new_paid_at TEXT,modified_by TEXT,modified_at TEXT
        );
        CREATE TABLE invoice_edit_history(
            id INTEGER PRIMARY KEY AUTOINCREMENT,invoice_no TEXT,old_values TEXT,
            new_values TEXT,modified_by TEXT,modified_at TEXT
        );
        CREATE TABLE invoice_return_receipts(
            id INTEGER PRIMARY KEY AUTOINCREMENT,return_no TEXT,invoice_no TEXT,
            customer_name TEXT,reason TEXT,refund_method TEXT,return_amount REAL,
            refund_amount REAL,credit_amount REAL,returned_at TEXT,created_by TEXT
        );
        CREATE TABLE invoice_return_items(
            id INTEGER PRIMARY KEY AUTOINCREMENT,return_id INTEGER,
            invoice_item_id INTEGER,product_id INTEGER,product_name TEXT,
            quantity INTEGER,unit_price REAL,gst REAL,discount REAL,return_amount REAL
        );
        CREATE TABLE customer_credit_transactions(
            id INTEGER PRIMARY KEY AUTOINCREMENT,customer_name TEXT,amount REAL,
            applied_to_invoice_no TEXT,return_id INTEGER,source TEXT,created_at TEXT
        );
    `);
    return db;
}

function response(){
    return {
        statusCode:200,
        body:null,
        headers:{},
        status(code){
            this.statusCode = code;
            return this;
        },
        setHeader(name,value){
            this.headers[name] = value;
        },
        json(body){
            this.body = body;
            return this;
        }
    };
}

function countRows(db,table){
    return db.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get().count;
}

function insertBillingRecords(db){
    const today = db.prepare("SELECT date('now','localtime') AS date").get().date;
    const monthStart = `${today.slice(0,7)}-01 09:00:00`;
    const todayAt = `${today} 10:00:00`;

    db.prepare("INSERT INTO customers(name) VALUES('Customer One')").run();
    db.prepare("INSERT INTO products(product_name,stock) VALUES('Retained Product',12)").run();
    db.prepare("INSERT INTO users(username,password,role) VALUES('admin','safe-hash','admin')").run();
    db.prepare("INSERT INTO settings(id,company_name,password) VALUES(1,'Retained Company','safe-secret')").run();
    db.prepare(`
        INSERT INTO invoices(invoice_no,customer_name,paid_amount,balance_amount,total,created_at)
        VALUES('INV-RESET','Customer One',30.8,69.2,100,?)
    `).run(todayAt);
    db.prepare(`
        INSERT INTO invoice_items(invoice_no,product_name,quantity,total)
        VALUES('INV-RESET','Retained Product',1,100)
    `).run();
    db.prepare(`
        INSERT INTO invoice_payment_transactions(invoice_no,amount,method,paid_at,source)
        VALUES('INV-RESET',4.8,'Cash',?,'invoice'),
              ('INV-RESET',26,'Cash',?,'additional')
    `).run(todayAt,monthStart);
    db.prepare(`
        INSERT INTO invoice_payment_history(payment_id,invoice_no,old_amount,new_amount,old_method,new_method)
        VALUES(1,'INV-RESET',0,4.8,'Cash','Cash')
    `).run();
    db.prepare(`
        INSERT INTO invoice_edit_history(invoice_no,old_values,new_values)
        VALUES('INV-RESET','{}','{}')
    `).run();
    db.prepare(`
        INSERT INTO invoice_return_receipts(return_no,invoice_no,refund_method,return_amount)
        VALUES('RET-RESET','INV-RESET','Cash',2)
    `).run();
    db.prepare(`
        INSERT INTO invoice_return_items(return_id,invoice_item_id,product_name,quantity,return_amount)
        VALUES(1,1,'Retained Product',1,2)
    `).run();
    db.prepare(`
        INSERT INTO customer_credit_transactions(customer_name,amount,applied_to_invoice_no,return_id)
        VALUES('Customer One',1,'INV-RESET',1)
    `).run();
}

function billingTableCounts(db){
    return [
        "customers",
        "invoice_items",
        "invoices",
        "invoice_payment_transactions",
        "invoice_payment_history",
        "invoice_edit_history",
        "invoice_return_receipts",
        "invoice_return_items",
        "customer_credit_transactions"
    ].map(table=>[table,countRows(db,table)]);
}

test("business reset clears billing transactions atomically and preserves products, settings, and users", async t=>{
    const directory = fs.mkdtempSync(path.join(os.tmpdir(),"billing-reset-"));
    const filePath = path.join(directory,"billing.db");
    let db = createDatabase(filePath);
    t.after(()=>{
        try{ db.close(); } catch(error){}
        fs.rmSync(directory,{recursive:true,force:true});
    });
    insertBillingRecords(db);

    let invoiceRoutes = createInvoiceRoutes(db);
    let dashboard = response();
    invoiceRoutes.get("GET /dashboard-stats")({},dashboard);
    assert.equal(dashboard.headers["Cache-Control"],"no-store");
    assert.equal(dashboard.body.dailyCashCollected,4.8);
    assert.equal(dashboard.body.monthlyCashCollected,30.8);
    assert.equal(dashboard.body.dailySales,100);
    assert.ok(dashboard.body.dailyOutstanding > 0);

    let stats = response();
    invoiceRoutes.get("GET /stats")({},stats);
    assert.equal(stats.body.totalSales,100);
    assert.equal(stats.body.totalInvoices,1);

    const resetRoute = createSettingsRoutes(db,directory).get("POST /reset-database");
    const reset = response();
    await resetRoute({},reset);
    assert.equal(reset.statusCode,200);
    assert.equal(reset.body.message,"Business Data Reset Successfully");
    assert.deepEqual(billingTableCounts(db).map(([,count])=>count),[
        0,0,0,0,0,0,0,0,0
    ]);
    assert.equal(countRows(db,"products"),1);
    assert.equal(countRows(db,"users"),1);
    assert.equal(db.prepare("SELECT company_name,password FROM settings WHERE id=1").get().company_name,"Retained Company");
    assert.equal(db.prepare("SELECT password FROM users WHERE username='admin'").get().password,"safe-hash");

    db.close();
    db = new DatabaseSync(filePath);
    installTransactions(db);
    invoiceRoutes = createInvoiceRoutes(db);
    dashboard = response();
    invoiceRoutes.get("GET /dashboard-stats")({},dashboard);
    assert.equal(dashboard.body.dailySales,0);
    assert.equal(dashboard.body.monthlySales,0);
    assert.equal(dashboard.body.dailyOutstanding,0);
    assert.equal(dashboard.body.monthlyOutstanding,0);
    assert.equal(dashboard.body.dailyCashCollected,0);
    assert.equal(dashboard.body.monthlyCashCollected,0);
    stats = response();
    invoiceRoutes.get("GET /stats")({},stats);
    assert.equal(stats.body.totalSales,0);
    assert.equal(stats.body.totalInvoices,0);

    const today = db.prepare("SELECT date('now','localtime') AS date").get().date;
    const newDate = `${today}T12:30:00.000Z`;
    const localDate = `${today} 12:30:00`;
    db.prepare(`
        INSERT INTO invoices(invoice_no,customer_name,paid_amount,total,created_at)
        VALUES('INV-AFTER-RESET','Customer Two',7,7,?)
    `).run(localDate);
    db.prepare(`
        INSERT INTO invoice_payment_transactions(invoice_no,amount,method,paid_at,source)
        VALUES('INV-AFTER-RESET',7,'Cash',?,'invoice')
    `).run(newDate);
    dashboard = response();
    invoiceRoutes.get("GET /dashboard-stats")({},dashboard);
    assert.equal(dashboard.body.dailyCashCollected,7);
    assert.equal(dashboard.body.dailySales,7);
});

test("business reset rolls back all billing deletions if any cleanup step fails", async t=>{
    const directory = fs.mkdtempSync(path.join(os.tmpdir(),"billing-reset-rollback-"));
    const db = createDatabase(path.join(directory,"billing.db"));
    t.after(()=>{
        try{ db.close(); } catch(error){}
        fs.rmSync(directory,{recursive:true,force:true});
    });
    insertBillingRecords(db);
    db.exec(`
        CREATE TRIGGER reject_invoice_item_reset
        BEFORE DELETE ON invoice_items
        BEGIN
            SELECT RAISE(ABORT,'simulated reset failure');
        END;
    `);

    const resetRoute = createSettingsRoutes(db,directory).get("POST /reset-database");
    const reset = response();
    await resetRoute({},reset);
    assert.equal(reset.statusCode,500);
    assert.deepEqual(billingTableCounts(db).map(([,count])=>count),[
        1,1,1,2,1,1,1,1,1
    ]);
    assert.equal(countRows(db,"products"),1);
    assert.equal(countRows(db,"users"),1);
});
