# Billing Pro Trial and Permanent License Update — Test Report

## Build outputs

- Billing Pro installer: `dist-license\Billing Pro Setup v1.exe`
- Billing Pro portable build: `dist-license\Billing Pro v1.exe`
- License Manager installer: `release\BillingPro-License-Manager-Setup.exe`

Both applications were rebuilt successfully. The three previous installer files were copied to `BillingSoftware-backup-before-trial-20261218-1210\installer-artifacts-before-trial-rebuild` and `BillingPro-License-Manager-backup-before-trial-20261218-1210\installer-artifacts-before-trial-rebuild` before the builds. `Get-AuthenticodeSignature` reports all three new EXE files as **NotSigned**; configure a Windows code-signing certificate before customer distribution.

## Automated and package checks

| Check | Result |
|---|---|
| Billing Pro `npm test` | Passed: 13 tests |
| License Manager `npm test` | Passed: 13 tests |
| JavaScript syntax and package-manifest parsing | Passed |
| License type cards and history-filter markup | Passed static content check |
| Existing production-key Trial and Lifetime `.lic` smoke test | Passed |
| Packaged ASAR contents | Passed |

Trial tests cover fixed 24-hour expiry from first activation, repeated import, fresh-Trial rejection, wrong-machine rejection, and significant clock rollback. Permanent tests cover no expiry and the existing Lifetime payload. License Manager tests cover both signed types, export, machine binding, history filtering, duplicate-Trial protection, and prevention of deleting Trial history.

The production-key smoke test generated temporary Trial and Lifetime `.lic` files using the existing administrator key, verified each file with both license cores, and confirmed rejection for a different Machine ID. Temporary history and license files were deleted after the test. No key or license contents were printed or retained. The archive inspection confirmed the updated licensing code is packaged and no private-key file is included.

## Not verified in the running applications

The License Manager GUI was not opened because its existing user profile contains administrator history; no real history or customer information was exposed during this work. The UI options and history filter were checked in source markup, not by visual interaction.

| Requested check | Result |
|---|---|
| Trial/Permanent card appearance and selection in the live GUI | Not visually tested |
| Generate/export using the GUI and inspect native save dialog | Not performed; production-key export was tested through the service |
| A Trial expiring after 24 hours of real elapsed time | Not waited through; simulated-time automated test passed |
| Activation on a physical customer PC or rejection on a second physical PC | Not performed; wrong-fingerprint checks passed in tests |
| Clock changes while Billing Pro is closed, Windows restart, reinstall, or hardware replacement | Not performed |
| Invoice/business-data regression workflows | Not performed; no Billing Pro database was opened or modified |

## Offline licensing limitation

Trial clock checks rely on local encrypted state and the Windows clock. They help detect rollback while the application has persisted a later time, but offline protection cannot reliably detect all clock changes while the application is closed or deletion/restoration of all local state. Hardware fingerprinting and local license checks can deter casual copying but cannot make offline software impossible to bypass.
