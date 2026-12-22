const fs = require("fs");
const path = require("path");

function getElectronApp() {
    try {
        return require("electron").app;
    }
    catch (err) {
        return null;
    }
}

function getDataDir() {
    const electronApp = getElectronApp();

    if (electronApp && electronApp.isPackaged) {
        return electronApp.getPath("userData");
    }

    return __dirname;
}

const dataDir = getDataDir();
const backupsDir = path.join(dataDir, "backups");
const uploadsDir = path.join(dataDir, "uploads");
const dbPath = path.join(dataDir, "billing.db");

function ensureDir(dir) {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, {
            recursive: true
        });
    }
}

function ensureAppFolders() {
    ensureDir(dataDir);
    ensureDir(backupsDir);
    ensureDir(uploadsDir);
}

function ensureDatabase() {
    if (fs.existsSync(dbPath)) {
        return;
    }

    const packagedSeed = path.join(process.resourcesPath || __dirname, "billing.db");
    const localSeed = path.join(__dirname, "billing.db");
    const seedPath = fs.existsSync(packagedSeed) ? packagedSeed : localSeed;

    if (fs.existsSync(seedPath)) {
        fs.copyFileSync(seedPath, dbPath);
    }
}

module.exports = {
    dataDir,
    backupsDir,
    uploadsDir,
    dbPath,
    ensureAppFolders,
    ensureDatabase
};
