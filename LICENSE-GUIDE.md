# Billing Pro licensing and recovery guide

## What changed

Billing Pro now checks a signed Trial or Permanent license in Electron's main process before it starts the existing local billing server. A Trial lasts exactly 24 hours from first successful activation; a Permanent license lasts for the lifetime of the product. Both are signed, offline, and bound to one Machine ID. License data is stored outside SQLite, so database backup and restore do not activate another computer or overwrite the license.

The existing root `billing.db` is a development/business database. It is not included in the customer installer, and this work does not edit or delete it. A first installation creates an empty database and asks the shop owner to create the first administrator account.

The application still works without an internet connection after installation and activation for local billing, customer/product management, dashboard, invoice history, printing, and PDF generation. Invoice email and password-reset email need internet and configured email credentials, as they did before.

If you use email features, place your own `security.env` in Billing Pro's Electron user-data folder. It is intentionally not shipped in the installer. Never copy credentials into the source package or send them with a customer installer.

## Important files

- `main.js`: reads the computer identifier, checks the saved license at startup, and opens either activation or the existing app.
- `preload.js`: exposes only the small activation IPC bridge; page JavaScript does not receive Node.js access.
- `license-core.js`: hashes identifiers, validates Ed25519 signatures, and stores the protected Trial activation/expiry state.
- `license-file.js`: safely reads a size-limited `.lic` text file selected through the native file picker.
- `license-public-key.pem`: public verification key included with Billing Pro. It is safe to distribute.
- `public/activation.html` and `public/activation.js`: the activation screen.
- `tools/license-generator.js`: administrator-only command-line license generator. It is excluded from customer builds.
- `public/vendor/`: local copies of Bootstrap, Boxicons, and PDF assets, so the renderer does not need CDN access.
- `db.js`: creates the normal table schema for a new empty database; existing database tables and business records are not replaced.
- `public/routes/auth.js` and `public/login.html`: provide first-administrator setup only when a new database has no users. Existing login behavior remains in place for existing users.

## Protecting the signing key

The Ed25519 key pair has already been created for this Billing Pro build:

- **Private signing key:** `C:\Users\lonek\AppData\Local\BillingPro-LicenseAdmin\keys\billing-pro-ed25519-private.pem`
- Public admin copy: `C:\Users\lonek\AppData\Local\BillingPro-LicenseAdmin\keys\billing-pro-ed25519-public.pem`
- Public key used by the app: `license-public-key.pem` in the project

Never send, commit, or put the private key in the installer, customer computer, email, or an ordinary cloud folder. Keep a second copy only in encrypted offline storage. Anyone who obtains the private key can create licenses. If it is lost, you cannot issue more licenses for this public key; if it is stolen, offline licenses cannot be remotely revoked. Do not run `keygen` again for this product unless you intentionally plan a key-rotation migration and a new app build.

For reference, the one-time key-generation command is:

```powershell
node tools\license-generator.js keygen --key-dir "C:\Users\lonek\AppData\Local\BillingPro-LicenseAdmin\keys" --app-public-key "C:\Users\lonek\OneDrive\Desktop\BillingSoftware\license-public-key.pem"
```

The command refuses to overwrite an existing key. It is included for a future, deliberately planned key migration; do not run it now because this product's key pair already exists.

## Create a customer's license

For Trial and Permanent options, use the separate Billing Pro License Manager. Choose **Trial License** for 24 hours from the customer's first successful activation, or **Permanent License** for Lifetime access. The manager prevents issuing another Trial for a Machine ID already recorded in its local history. Trial duration is fixed in Billing Pro and cannot be changed by editing the signed license.

The command-line generator below remains available for issuing Permanent (Lifetime) licenses only.

1. Ask the customer to install Billing Pro and open it.
2. The activation window shows a Machine ID and a **Copy ID** button. Ask them to send that ID to you. It is a hash; the raw firmware identifier is not displayed.
3. On the administrator computer, open PowerShell in the Billing Pro project folder.
4. Run this command, replacing the example ID and shop name:

   ```powershell
   node tools\license-generator.js issue --machine-id "PASTE_CUSTOMER_MACHINE_ID_HERE" --customer "Shop name" --key-dir "C:\Users\lonek\AppData\Local\BillingPro-LicenseAdmin\keys"
   ```

5. The first output line is the complete Permanent license key. Copy that entire line and send it to the customer. The remaining lines show the license ID and customer reference for your records.
6. To save the license key directly to a new text file instead of copying it from the terminal, add an output path:

   ```powershell
   node tools\license-generator.js issue --machine-id "PASTE_CUSTOMER_MACHINE_ID_HERE" --customer "Shop name" --key-dir "C:\Users\lonek\AppData\Local\BillingPro-LicenseAdmin\keys" --out "C:\path\you\choose\shop-license.txt"
   ```

   The command refuses to overwrite an existing output file.

No network connection is needed to generate or verify a license. The tool signs a license containing a unique License ID, the Machine ID, `Billing Pro`, `Lifetime`, issue date, and optional shop reference.

## Customer activation

1. Install the supplied `Billing Pro Setup v1.exe`.
2. Open Billing Pro. On a first installation, the activation screen appears.
3. Use **Copy ID** and send the Machine ID to the seller.
4. To activate with a license file, choose **Import License File** and select the `.lic` file supplied by the seller. Alternatively, paste the license key into **License key** and choose **Activate Billing Pro**. Both methods work offline and use the same signature and Machine ID checks.
5. On the next screen, create the first administrator username and a password of at least 12 characters. Existing installations with user accounts continue to show the normal sign-in screen.
6. Sign in. Later launches verify the saved license and open the existing application directly.

For a Trial, Billing Pro records the first successful activation and sets expiry to exactly 24 hours later. The application window title displays the remaining time. Once expired, Billing Pro closes the billing view and shows a **Trial Expired** activation screen; a Permanent license can still be entered. Re-importing the same Trial does not reset its timer.

The signed license is kept in Electron's user-data folder as `license.dat`, protected with Electron's Windows OS-backed secure storage. Do not manually move this file as a recovery method. It is not in SQLite and it does not contain the private signing key.

Trial activation details are stored separately as encrypted `trial-state.dat`. Restoring a database backup does not reset the Trial. The `.lic` file contains the signed license key as text. Importing it does not trust or use a Machine ID from the file as the current computer's identity: Billing Pro calculates its own fingerprint and verifies the Ed25519 signature, product, license type, and machine binding before saving anything.

## Billing Pro window controls

Billing Pro now opens maximized by default, using the normal Windows title bar. The window remains resizable; use the title-bar Restore button to return to its 1280 x 800 starting size, then resize or minimize/close as usual. The activation and billing screens use the same resizable window so activating does not leave the dashboard trapped in the smaller activation layout. At narrower widths, the navigation links wrap onto another row.

## Reinstall, backups, and recovery

- **Normal app reinstall on the same Windows account/computer:** Electron's user-data folder is separate from the installation directory and normally remains after an app reinstall. A Trial's original expiry is preserved when its local Trial state remains. A Permanent license has no expiry. Neither type can be transferred to another computer.
- **Trial expiry:** a Trial cannot be restarted by re-importing its file. Billing Pro remembers its activation on this Windows profile. Removing/restoring all local application state can defeat offline trial tracking; this is not tamper-proof DRM.
- **Database backups:** Use Billing Pro's existing Settings > Full Database Backup workflow. It backs up business tables, not the license. Restoring a database on another computer does not activate that computer.
- **Computer replacement or motherboard replacement:** the license is not transferable. The new computer needs a newly purchased license for its own Machine ID. Restore the business database separately if appropriate.
- **Windows reinstall:** the protected activation file may no longer be decryptable. If the firmware Machine ID is unchanged, re-entering the same license should activate again. Restore business records from the normal database backup if Windows reinstall also removed the app's user-data folder.
- **Corrupt/missing license data:** Billing Pro displays an activation error; it does not delete or reset the business database. Re-enter the valid license on the licensed computer.
- **Lost private key:** keep the encrypted offline backup. Reinstalling Billing Pro does not recover this administrator key.

## Machine ID and hardware limitations

Billing Pro prefers the Windows SMBIOS/system-product UUID. If unavailable, it tries the motherboard serial number. If firmware identifiers are unavailable, it falls back to Windows `MachineGuid`; the activation screen warns that this weaker fallback can change after Windows is reinstalled. The value used for the Machine ID is hashed, and the raw hardware identifiers are not sent to the seller.

Ordinary RAM, disk, graphics-card, or monitor changes usually do not affect a firmware UUID. Replacing the motherboard or changing firmware that changes its SMBIOS UUID may invalidate the license. The motherboard-serial fallback also changes with a motherboard replacement. A Windows reinstall can change the fallback Windows installation ID.

This is a practical barrier to casual copying, not unbreakable DRM. A determined person with local administrator access can patch local software or spoof machine identifiers. The license file's local encryption alone is not treated as anti-piracy protection; the signed machine-bound license is checked independently.

Trial time uses the local Windows clock. Billing Pro stores the latest observed time and blocks Trial access after a clock rollback greater than five minutes; smaller rollbacks do not add time because the stored last-seen time is used. Offline software cannot reliably detect clock changes made while it is closed, restoring an old copy of all application data, or manually deleting Trial state. Trial protection is a deterrent, not a guarantee against circumvention.

## Build the Windows installer

From the project directory, run:

```powershell
npm test
npm run build
```

The build produces:

- `dist-license\Billing Pro Setup v1.exe` — NSIS installer
- `dist-license\Billing Pro v1.exe` — portable build

This build directory is separate from the existing `dist` folder. The installer package excludes the existing root `billing.db`, backups, uploads, generated invoices, `security.env`, cookies, and the administrator tools/private key. On a new computer, the app creates a fresh empty database. Existing installations keep their user-data database.

## Verification report

| Requested test | Result in this environment |
|---|---|
| 1. Fresh install and activation | Not run through the Windows installer. A production-key lifetime-license round trip passed in an isolated test. |
| 2. Restart after activation | Not run in the full app. Automated storage/reverification test passed. |
| 3. Restart Windows | Not run; requires a real Windows restart. |
| 4. Close/reopen multiple times | Not run in the full app. |
| 5. Copy app folder to another PC | Not run on a second physical PC. The unit test rejects a different Machine ID. |
| 6. Copy SQLite database to another PC | Not run on another PC. License storage and database paths are separate. |
| 7. Copy license data to another PC | Not run on another PC; Windows DPAPI behavior requires real-machine validation. |
| 8. Invalid license | Passed in automated tests for malformed and wrong-signature licenses. |
| 9. Modify license data manually | Passed in the automated tampering test; signature verification rejects it. |
| 10. Reinstall on original PC | Not run; installer/uninstaller behavior must be confirmed on the target Windows setup. |
| 11. Existing invoices/customers remain intact | The original root DB's SHA-256 remained unchanged. It contained 2 invoices, 2 invoice items, 0 customers, 1 product, 1 settings row, and 1 user before this work. It is excluded from the installer. |
| 12. PDF download and printing | Not run in the installed GUI. PDF libraries are now bundled locally; verify output and printer behavior on the target PC. |
| 13. Dashboard/sales calculations | Not run in the installed GUI. Existing calculation code was not changed. |
| 14. Offline operation | CDN references were replaced with local assets and the build includes those assets. Full GUI/offline operation was not exercised in the installed app. Email still requires internet. |

Trial-specific automated checks passed: Trial tokens verify only for their signed Machine ID; first activation sets an exact 24-hour expiry; the same or a newly issued Trial cannot restart the saved Trial; significant clock rollback is detected; and Permanent tokens retain the original Lifetime payload. These are unit tests, not a physical-PC clock or reinstall test. The timer and UI status were not manually exercised in the installed application.

Additional checks: license-core tests **6 passed**; production-key generator round trip **passed**; the key generator refused an in-project private-key directory; JavaScript syntax and package manifest checks **passed**; Windows portable and NSIS installer build **completed**. The built ASAR contains the activation UI, public key, and local UI/PDF assets, and contains none of the checked-for database, credentials, admin tools, private keys, backups, or uploads. The build directory is separate from the previous `dist` output.

The asset-package installation reported **35 npm audit advisories** across the dependency tree (17 moderate, 13 high, 5 critical). They were not auto-fixed because broad dependency upgrades could break this existing application; review and remediate them separately before a public release.

Before selling, run the not-tested rows on a spare test computer and verify database restore, invoice print, and PDF output. Do not treat the physical-PC, reboot, reinstall, or printer cases as passed until you do so.
