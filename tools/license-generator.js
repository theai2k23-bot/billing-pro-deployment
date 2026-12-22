const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const licenseCore = require("../license-core");

const defaultKeyDirectory = path.join(
    process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
    "BillingPro-LicenseAdmin",
    "keys"
);
const projectPublicKeyPath = path.join(__dirname, "..", "license-public-key.pem");

function readOptions(args) {
    const options = {};
    for (let index = 0; index < args.length; index += 1) {
        const argument = args[index];
        if (!argument.startsWith("--")) {
            throw new Error(`Unexpected argument: ${argument}`);
        }
        const value = args[index + 1];
        if (!value || value.startsWith("--")) {
            throw new Error(`A value is required after ${argument}.`);
        }
        options[argument.slice(2)] = value;
        index += 1;
    }
    return options;
}

function generateKeys(options) {
    const keyDirectory = path.resolve(options["key-dir"] || defaultKeyDirectory);
    const projectRoot = path.resolve(__dirname, "..");
    const relativeKeyDirectory = path.relative(projectRoot, keyDirectory);
    if (relativeKeyDirectory === "" ||
        (!relativeKeyDirectory.startsWith(`..${path.sep}`) &&
            relativeKeyDirectory !== ".." &&
            !path.isAbsolute(relativeKeyDirectory))) {
        throw new Error("Private signing keys must be stored outside the Billing Pro project folder.");
    }

    const privateKeyPath = path.join(keyDirectory, "billing-pro-ed25519-private.pem");
    const publicKeyPath = path.join(keyDirectory, "billing-pro-ed25519-public.pem");
    const appPublicKeyPath = path.resolve(options["app-public-key"] || projectPublicKeyPath);

    for (const filePath of [privateKeyPath, publicKeyPath, appPublicKeyPath]) {
        if (fs.existsSync(filePath)) {
            throw new Error(`Refusing to overwrite an existing key file: ${filePath}`);
        }
    }

    fs.mkdirSync(keyDirectory, { recursive: true });
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const privatePem = privateKey.export({ type: "pkcs8", format: "pem" });
    const publicPem = publicKey.export({ type: "spki", format: "pem" });

    fs.writeFileSync(privateKeyPath, privatePem, { encoding: "utf8", flag: "wx", mode: 0o600 });
    try {
        fs.writeFileSync(publicKeyPath, publicPem, { encoding: "utf8", flag: "wx" });
        fs.mkdirSync(path.dirname(appPublicKeyPath), { recursive: true });
        fs.writeFileSync(appPublicKeyPath, publicPem, { encoding: "utf8", flag: "wx" });
    }
    catch (error) {
        try {
            fs.rmSync(privateKeyPath, { force: true });
            fs.rmSync(publicKeyPath, { force: true });
        }
        catch {
            // Keep the original key-generation error visible.
        }
        throw error;
    }

    console.log("Created the Ed25519 key pair.");
    console.log(`Private key (keep secret): ${privateKeyPath}`);
    console.log(`Public key (admin copy): ${publicKeyPath}`);
    console.log(`Public key copied into the Billing Pro source: ${appPublicKeyPath}`);
    console.log("Never send, commit, or package the private key.");
}

function issueLicense(options) {
    const machineFingerprint = options["machine-id"];
    if (!/^[a-f0-9]{64}$/i.test(machineFingerprint || "")) {
        throw new Error("Machine ID must be the full 64-character ID shown in Billing Pro.");
    }

    const keyDirectory = path.resolve(options["key-dir"] || defaultKeyDirectory);
    const privateKeyPath = path.resolve(
        options["private-key"] ||
        path.join(keyDirectory, "billing-pro-ed25519-private.pem")
    );
    const privateKey = fs.readFileSync(privateKeyPath, "utf8");
    const customerReference = (options.customer || "").trim();
    if (customerReference.length > 120) {
        throw new Error("Customer/shop reference must be 120 characters or fewer.");
    }

    const payload = licenseCore.createLicensePayload({
        licenseId: crypto.randomUUID(),
        machineFingerprint: machineFingerprint.toLowerCase(),
        issuedAt: new Date().toISOString(),
        ...(customerReference ? { customerReference } : {})
    });
    const licenseKey = licenseCore.issueLicense(payload, privateKey);

    if (options.out) {
        const outputPath = path.resolve(options.out);
        fs.writeFileSync(outputPath, `${licenseKey}\n`, {
            encoding: "utf8",
            flag: "wx",
            mode: 0o600
        });
        console.log(`Lifetime license created: ${outputPath}`);
    }
    else {
        console.log(licenseKey);
    }

    console.log(`License ID: ${payload.licenseId}`);
    console.log(`Machine ID: ${payload.machineFingerprint}`);
    console.log(`Customer/shop reference: ${payload.customerReference || "(not supplied)"}`);
}

function printUsage() {
    console.log(`Billing Pro License Generator

Create your signing keys once:
  node tools\\license-generator.js keygen [--key-dir "C:\\path\\to\\private-keys"]

Issue a permanent license:
  node tools\\license-generator.js issue --machine-id <64-character-id> [--customer "Shop reference"]

Optional issue arguments:
  --key-dir "C:\\path\\to\\private-keys"
  --private-key "C:\\path\\to\\private.pem"
  --out "C:\\path\\to\\license.txt"
`);
}

try {
    const [command, ...args] = process.argv.slice(2);
    if (command === "keygen") {
        generateKeys(readOptions(args));
    }
    else if (command === "issue") {
        issueLicense(readOptions(args));
    }
    else {
        printUsage();
        process.exitCode = command ? 1 : 0;
    }
}
catch (error) {
    console.error(`License generator error: ${error.message}`);
    process.exitCode = 1;
}
