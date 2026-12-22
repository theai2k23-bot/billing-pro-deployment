const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const projectRoot = path.resolve(__dirname, "..");
const outputDirectory = path.join(projectRoot, "dist-license");
const temporaryDirectory = path.join(os.tmpdir(), "billingpro-installer-build");

fs.mkdirSync(outputDirectory, { recursive: true });
fs.rmSync(temporaryDirectory, { recursive: true, force: true });
fs.mkdirSync(temporaryDirectory, { recursive: true });

const cleaner = spawnSync(
    process.execPath,
    [path.join(projectRoot, "tools", "clean-dist-license.js")],
    { cwd: projectRoot, stdio: "inherit", windowsHide: false }
);
if(cleaner.status !== 0){
    process.exit(cleaner.status || 1);
}

const electronBuilderCli = path.join(
    projectRoot,
    "node_modules",
    "electron-builder",
    "cli.js"
);

const build = spawnSync(
    process.execPath,
    [electronBuilderCli, "--config.directories.output=" + temporaryDirectory],
    {
        cwd: projectRoot,
        stdio: "inherit",
        windowsHide: false
    }
);

if(build.status !== 0){
    process.exit(build.status || 1);
}

for(const entry of fs.readdirSync(temporaryDirectory, { withFileTypes: true })){
    const source = path.join(temporaryDirectory, entry.name);
    const destination = path.join(outputDirectory, entry.name);

    if(entry.isDirectory()){
        try{
            fs.rmSync(destination, { recursive: true, force: true });
        }
        catch(error){
            process.stderr.write(`Could not replace ${entry.name}: ${error.message}\n`);
        }
    }
    else{
        fs.rmSync(destination, { force: true });
    }

    fs.cpSync(source, destination, {
        recursive: entry.isDirectory(),
        force: true,
        dereference: true
    });
}

fs.rmSync(temporaryDirectory, { recursive: true, force: true });
process.stdout.write(`Installer output published to: ${outputDirectory}\n`);
