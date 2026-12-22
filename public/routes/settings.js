const bcrypt = require("bcrypt");
const express = require("express");
const router = express.Router();
const db = require("../../db");
const multer = require("multer");
const path = require("path");
const appPaths = require("../../app-paths");
const authSession = require("../../auth-session");

function ensureBackupsDir(){
const fs = require("fs");

if(!fs.existsSync(appPaths.backupsDir)){
    fs.mkdirSync(appPaths.backupsDir, {
        recursive: true
    });
}

}

async function createDatabaseBackup(prefix){
const fs = require("fs");

ensureBackupsDir();

const backupFile =
path.join(appPaths.backupsDir, `${prefix}-${Date.now()}.db`);

await db.backup(backupFile);

return backupFile;

}

const storage = multer.diskStorage({

destination:(req,file,cb)=>{

cb(null,appPaths.uploadsDir);

},

filename:(req,file,cb)=>{
const safeName =
path.extname(file.originalname).toLowerCase();
cb(null, Date.now() + "-" + cryptoRandomName() + safeName);

}

});

function cryptoRandomName(){
    return require("crypto").randomBytes(12).toString("hex");
}

function imageFilter(req,file,cb){
    const allowed =
    ["image/jpeg","image/png","image/gif","image/webp"];
    if(!allowed.includes(file.mimetype)){
        return cb(new multer.MulterError("LIMIT_UNEXPECTED_FILE","logo"));
    }
    cb(null,true);
}

const imageUpload = multer({
    storage,
    limits:{ fileSize:5 * 1024 * 1024, files:1 },
    fileFilter:imageFilter
});

const restoreUpload = multer({
    storage,
    limits:{ fileSize:50 * 1024 * 1024, files:1 },
    fileFilter:(req,file,cb)=>{
        const allowed =
        file.mimetype === "application/octet-stream" ||
        file.mimetype === "application/vnd.sqlite3";
        if(!allowed && path.extname(file.originalname).toLowerCase() !== ".db"){
            return cb(new Error("Only SQLite database files are allowed"));
        }
        cb(null,true);
    }
});

// Get Settings
router.get("/", authSession.requireAuth, (req,res)=>{

try{

const settings =
db.prepare(
"SELECT * FROM settings LIMIT 1"
).get();

res.json(settings);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Settings Fetch Failed"
});

}

});

// Save Settings
router.post("/", authSession.requireAdmin, (req,res)=>{

const {
company_name,
phone,
email,
address,
gst_number,
invoice_prefix,
recovery_email,
auto_backup,
backup_destination,
backup_time
} = req.body;

try{

db.prepare(

`
UPDATE settings
SET company_name=?,
phone=?,
email=?,
address=?,
gst_number=?,
invoice_prefix=?,
recovery_email=?,
auto_backup=?,
backup_destination=?,
backup_time=?
WHERE id=1
`

).run(

company_name,
phone,
email,
address,
gst_number,
invoice_prefix,
recovery_email,
auto_backup,
backup_destination,
backup_time

);

res.json({
message:"Settings Saved"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Settings Save Failed"
});

}

});

router.post(
"/upload-logo",
authSession.requireAdmin,
imageUpload.single("logo"),
(req,res)=>{

try{

db.prepare(
`
UPDATE settings
SET logo=?
WHERE id=1
`
).run(
req.file.filename
);

res.json({
message:"Logo Uploaded"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Logo Upload Failed"
});

}

});

router.post(
"/upload-background",
authSession.requireAdmin,
imageUpload.single("background"),
(req,res)=>{

try{

db.prepare(
"UPDATE settings SET invoice_background=? WHERE id=1"
).run(
req.file.filename
);

res.json({
message:"Background Uploaded"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Background Upload Failed"
});

}

});

router.post(
"/upload-banner",
authSession.requireAdmin,
imageUpload.single("background"),
(req,res)=>{

try{

db.prepare(
"UPDATE settings SET banner=? WHERE id=1"
).run(
req.file.filename
);

res.json({
message:"Banner Uploaded"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Banner Upload Failed"
});

}

});

router.post(
"/change-password",
authSession.requireAuth,
async (req,res)=>{

const {
currentPassword,
newPassword
} = req.body;

if(typeof newPassword !== "string" || newPassword.length < 8){
    return res.status(400).json({
        message:"Password must be at least 8 characters"
    });
}

try{

const user =
db.prepare(
"SELECT password FROM users WHERE id=?"
).get(req.session.userId);
if(!user){
    return res.status(401).json({message:"User not found"});
}

const match =
await bcrypt.compare(
currentPassword,
user.password
);

if(!match){

return res.json({
message:"Current Password Incorrect"
});

}

const hashedPassword =
await bcrypt.hash(
newPassword,
10
);

db.prepare(
"UPDATE users SET password=? WHERE id=?"
).run(hashedPassword, req.session.userId);

res.json({
message:"Password Changed Successfully"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Password Change Failed"
});

}

});

router.get("/database-backup",authSession.requireAdmin,async (req,res)=>{

try{

const backupFile =
await createDatabaseBackup("backup");

res.download(backupFile);

}
catch(err){

console.log(err);

res.status(500).json({
message:"Backup Failed"
});

}

});

router.post(
"/database-restore",
authSession.requireAdmin,
restoreUpload.single("backup"),
async (req,res)=>{

const fs = require("fs");

try{

if(!req.file){
    return res.status(400).json({
        message:"Please Select Backup File"
    });
}

const safetyBackup =
db.restoreDatabaseFromFile(req.file.path);

try{
    fs.unlinkSync(req.file.path);
}
catch(cleanupErr){
    console.log("Uploaded restore file cleanup failed:", cleanupErr);
}

res.json({
message:"Database Restored Successfully. Safety Backup Created."
});

}
catch(err){

console.log("Database Restore Failed:", err);

if(req.file && req.file.path){
    try{
        fs.unlinkSync(req.file.path);
    }
    catch(cleanupErr){
        console.log("Uploaded restore file cleanup failed:", cleanupErr);
    }
}

const invalidRestore =
err.message &&
(err.message.includes("Backup") ||
 err.message.includes("database") ||
 err.message.includes("SQLITE") ||
 err.message.includes("Damaged"));

res.status(invalidRestore ? 400 : 500).json({
message: invalidRestore
?"Invalid SQLite database backup."
: "Restore Failed. Current database was kept safe."
});

}

});

router.post(
"/reset-database",
authSession.requireAdmin,
async (req,res)=>{

try{

await createDatabaseBackup("business-reset");

const resetBusinessData =
db.transaction(()=>{

    db.prepare(
    "DELETE FROM invoice_payment_history"
    ).run();

    db.prepare(
    "DELETE FROM invoice_edit_history"
    ).run();

    db.prepare(
    "DELETE FROM invoice_return_items"
    ).run();

    db.prepare(
    "DELETE FROM invoice_return_receipts"
    ).run();

    db.prepare(
    "DELETE FROM customer_credit_transactions"
    ).run();

    db.prepare(
    "DELETE FROM invoice_payment_transactions"
    ).run();

    db.prepare(
    "DELETE FROM invoice_items"
    ).run();

    db.prepare(
    "DELETE FROM invoices"
    ).run();

    db.prepare(
    "DELETE FROM customers"
    ).run();

    db.prepare(
    `DELETE FROM sqlite_sequence
    WHERE name IN (
        'invoice_items',
        'invoices',
        'customers',
        'invoice_payment_transactions',
        'invoice_payment_history',
        'invoice_edit_history',
        'invoice_return_receipts',
        'invoice_return_items',
        'customer_credit_transactions'
    )`
    ).run();

});

resetBusinessData();

res.json({
message:"Business Data Reset Successfully"
});

}

catch(err){

console.log(err);

res.status(500).json({
message:"Reset Failed"
});

}

});

router.post(
"/factory-reset",
authSession.requireAdmin,
async (req,res)=>{

try{

await createDatabaseBackup("factory-reset");

const hashedPassword =
await bcrypt.hash(
"admin123",
10
);

const factoryResetData =
db.transaction(()=>{

    db.prepare(
    "DELETE FROM invoice_items"
    ).run();

    db.prepare(
    "DELETE FROM invoices"
    ).run();

    db.prepare(
    "DELETE FROM customers"
    ).run();

    db.prepare(
    "DELETE FROM products"
    ).run();

    db.prepare(
    "DELETE FROM users"
    ).run();

    db.prepare(
    "DELETE FROM sqlite_sequence WHERE name IN ('invoice_items','invoices','customers','products','users')"
    ).run();

// Reset Settings
    db.prepare(`
    UPDATE settings
    SET
    company_name='Billing Pro',
    phone='',
    email='',
    address='',
    gst_number='',
    invoice_prefix='INV',
    recovery_email='',
    logo='',
    invoice_background='',
    banner='',
    password=?,
    staff_names='',
    auto_backup='OFF',
    backup_destination='LOCAL',
    backup_time='23:00',
    last_backup_date=''
    WHERE id=1
    `).run(hashedPassword);

    db.prepare(
    `
    INSERT INTO users
    (id,username,password,email,role)
    VALUES(?,?,?,?,?)
    `
    ).run(
    1,
    "admin",
    hashedPassword,
    "",
    "admin"
    );

});

factoryResetData();

res.json({
message:"Factory Reset Complete"
});

}
catch(err){

console.log(err);

res.status(500).json({
message:"Factory Reset Failed"
});

}

});

module.exports = router;
