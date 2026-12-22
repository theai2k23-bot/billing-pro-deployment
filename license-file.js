const fs = require("fs");
const path = require("path");

const MAX_LICENSE_FILE_BYTES = 32768;
const MAX_LICENSE_KEY_LENGTH = 16384;

function readLicenseFile(filePath) {
    if (typeof filePath !== "string" || path.extname(filePath).toLowerCase() !== ".lic") {
        throw new Error("Select a Billing Pro license file with a .lic extension.");
    }

    let file;
    try {
        file = fs.lstatSync(filePath);
    }
    catch {
        throw new Error("The selected license file could not be read.");
    }

    if (!file.isFile() || file.isSymbolicLink() || file.size === 0 || file.size > MAX_LICENSE_FILE_BYTES) {
        throw new Error("The selected license file is empty, corrupted, or too large.");
    }

    let contents;
    try {
        const bytes = fs.readFileSync(filePath);
        contents = bytes.toString("utf8");
        if (!Buffer.from(contents, "utf8").equals(bytes)) {
            throw new Error("Invalid UTF-8");
        }
    }
    catch {
        throw new Error("The selected license file could not be read as text.");
    }

    const licenseKey = contents.replace(/^\uFEFF/, "").replace(/\s/g, "");
    if (!licenseKey || licenseKey.length > MAX_LICENSE_KEY_LENGTH) {
        throw new Error("The selected license file is empty, corrupted, or too large.");
    }

    return licenseKey;
}

module.exports = { readLicenseFile };
