const fs = require("fs");
const cron = require("node-cron");
const path = require("path");
const publicDir = path.join(__dirname, "public");
const authSession = require("./auth-session");
const appPaths = require("./app-paths");
require("dotenv").config({
    path: path.join(appPaths.dataDir, "security.env")
});
const db = require("./db");
const express = require("express");
const app = express();
const DEFAULT_PORT = 3000;

app.get("/",(req,res)=>{

res.sendFile(
path.join(publicDir, "login.html")
);

});

const invoiceRoutes = require("./public/routes/invoices");

const productRoutes = require("./public/routes/products");

app.use(express.json());
app.use(authSession.sessionMiddleware);
app.get("/security.env", (req, res) => {
    res.status(404).send("Not Found");
});
app.use(express.static(publicDir));

app.use("/uploads", express.static(appPaths.uploadsDir));

app.use("/products", productRoutes);

app.use("/invoices", invoiceRoutes);

const authRoutes =
require("./public/routes/auth");

app.use("/login",authRoutes);

const customerRoutes =
require("./public/routes/customers");

app.use("/customers", customerRoutes);

const settingsRoute =
require("./public/routes/settings");

app.use("/settings", settingsRoute);

const purchaseRoutes =
require("./public/routes/purchases");

app.use("/purchases", purchaseRoutes);

const quotationRoutes =
require("./public/routes/quotations");

app.use("/quotations", quotationRoutes);

console.log("DB_USER =", process.env.DB_USER);
console.log("DB_NAME =", process.env.DB_NAME);

if(!fs.existsSync(appPaths.backupsDir)){

fs.mkdirSync(appPaths.backupsDir, {
    recursive: true
});

}

cron.schedule("* * * * *", ()=>{

try{

const settings =
db.prepare(`
SELECT backup_time, auto_backup
FROM settings
WHERE id=1
`).get();

if(!settings || !settings.backup_time || settings.auto_backup === "OFF"){
    return;
}

const now = new Date();

const currentTime =
String(now.getHours()).padStart(2,"0")
+
":"
+
String(now.getMinutes()).padStart(2,"0");

if(currentTime === settings.backup_time){
    backupDatabase().then(success=>{
        if(!success) return;
        db.prepare(`
        UPDATE settings
        SET last_backup_date=?
        WHERE id=1
        `).run(
            new Date().toISOString().split("T")[0]
        );
    });

}

}
catch(err){

console.log(
"Scheduled Backup Check Failed:",
err
);

}

});

const MAX_BACKUPS = 30;

function cleanupOldBackups(){

const backupFolder =
appPaths.backupsDir;

const files =
fs.readdirSync(backupFolder)
.filter(file => file.endsWith(".db"))
.map(file => ({
    name: file,
    time: fs.statSync(
        path.join(backupFolder, file)
    ).mtime.getTime()
}))
.sort((a,b) => b.time - a.time);

if(files.length <= MAX_BACKUPS){
    return;
}

const oldFiles =
files.slice(MAX_BACKUPS);

oldFiles.forEach(file => {

fs.unlinkSync(
path.join(
backupFolder,
file.name
)
);

console.log(
"Deleted old backup:",
file.name
);

});

}

function checkMissedBackup(){

try{

const settings =
db.prepare(`
SELECT backup_time,last_backup_date,auto_backup
FROM settings
WHERE id=1
`).get();

if(!settings || !settings.backup_time || settings.auto_backup === "OFF"){
    return;
}

const today =
new Date().toISOString().split("T")[0];

if(settings.last_backup_date !== today){
    backupDatabase().then(success=>{
        if(!success) return;
        db.prepare(`
        UPDATE settings
        SET last_backup_date=?
        WHERE id=1
        `).run(today);
    });

}

}
catch(err){

console.log(
"Missed Backup Check Failed:",
err
);

}

}

checkMissedBackup();

async function backupDatabase(){
try{
    const backupFile =
    path.join(appPaths.backupsDir, `backup-${Date.now()}.db`);

    await db.backup(backupFile);
    cleanupOldBackups();

    console.log("Backup Created:", backupFile);
    return true;
}
catch(err){
    console.log("Backup Failed:", err);
    return false;
}
}

app.use((err, req, res, next)=>{

console.log(
"Unhandled Server Error:",
err
);

if(res.headersSent){
    return next(err);
}

const uploadError =
err && (
err.name === "MulterError" ||
String(err.message || "").includes("SQLite database")
);

res.status(uploadError ? 400 : 500).json({
message: uploadError
?"Invalid upload."
: "Server Error"
});

});

function startServer(options, port = 0){

if(!options || options.licenseValidated !== true){
    return Promise.reject(
        new Error("Billing Pro server can only start after Electron license validation.")
    );
}

return new Promise((resolve, reject)=>{
let settled=false;

const server =
app.listen(port, "127.0.0.1", ()=>{
    if(settled){
        return;
    }

    const address=server.address();
    if(!address || typeof address==="string"){
        const error=new Error("Billing Pro server started but no TCP port was available.");
        settled=true;
        reject(error);
        server.close();
        return;
    }

    settled=true;
    const activePort=address.port;
    const url=`http://127.0.0.1:${activePort}`;

    console.log("Server Running:",url);

    resolve({
        server,
        port: activePort,
        url
    });
});

server.on("error", err=>{
    if(settled){
        return;
    }

settled=true;
reject(err);

});

});

}

module.exports = startServer;
