const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const outputDirectory = path.join(projectRoot, "dist-license");

fs.mkdirSync(outputDirectory, { recursive: true });

const removableRootFiles = [
    "Billing Pro Setup v1.exe",
    "Billing Pro Setup v1.exe.blockmap",
    "Billing Pro v1.exe",
    "builder-debug.yml",
    "builder-effective-config.yaml"
];

removableRootFiles.forEach(fileName=>{
    const filePath = path.join(outputDirectory, fileName);
    try{
        fs.rmSync(filePath, { force: true });
    }
    catch(error){
        process.stderr.write(`Could not remove ${fileName}: ${error.message}\n`);
    }
});

for(const entry of fs.readdirSync(outputDirectory, { withFileTypes: true })){
    if(entry.isDirectory() && entry.name.endsWith(".tmp")){
        const temporaryDirectory = path.join(outputDirectory, entry.name);
        try{
            fs.rmSync(temporaryDirectory, { recursive: true, force: true });
        }
        catch(error){
            process.stderr.write(`Could not remove ${entry.name}: ${error.message}\n`);
        }
    }
}

process.stdout.write(`Prepared permanent output directory: ${outputDirectory}\n`);
