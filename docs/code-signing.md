# Code signing & hashing — Alamut (Dashti Technologies LLC)

## What this covers

1. **Version resource (build time):** `alamut-api` and `alamut-cli` embed
   `CompanyName=Dashti Technologies LLC`, product name, file description,
   copyright, and file/product version via `winres` in `build.rs`.
   Unsigned EXEs with empty CompanyName/FileVersion are a top SmartScreen /
   Defender heuristic trigger, so keep the resource populated.
2. **Authenticode signing (release time):** sign EXEs with the company
   code-signing certificate (SHA256 + RFC3161 timestamp) and verify the
   signature before publishing.
3. **SHA256 sidecars (always):** publish `<file>.sha256` (`"<hash>  <name>"`,
   `sha256sum`-compatible) plus a `SHA256SUMS.txt` manifest next to the
   release. Users and AV vendors can then confirm a flagged file is the
   genuine build.

The repository deliberately contains no PowerShell scripts; use the commands
below directly.

## One-time setup

1. Buy or renew an **OV or EV code-signing certificate** for
   **Dashti Technologies LLC** (EV gives instant SmartScreen reputation; OV
   builds it over time). Export as PFX or install it in `CurrentUser\My` on the
   build machine.
2. Install the **Windows SDK** or VS Build Tools so `signtool.exe` exists, or
   call it by full path from
   `C:\Program Files (x86)\Windows Kits\10\bin\<version>\x64\signtool.exe`.
3. Keep the PFX path and password in environment variables, never in the repo:
   `ALAMUT_PFX_PATH`, `ALAMUT_PFX_PASSWORD`.

## Sign a release build

Certificate installed in the store (subject match, newest valid wins):

```bat
signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /a /n "Dashti Technologies LLC" release\staging\alamut-api.exe
signtool verify /pa /v release\staging\alamut-api.exe
```

PFX file (CI):

```bat
signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f "%ALAMUT_PFX_PATH%" /p "%ALAMUT_PFX_PASSWORD%" release\staging\alamut-api.exe
signtool verify /pa /v release\staging\alamut-api.exe
```

Sign every published executable, including `alamut-cli.exe` and the thermal
helper `alamut-hwmon.exe`.

## Hashes and manifests

```bat
certutil -hashfile release\staging\alamut-api.exe SHA256
```

Write the output as `alamut-api.exe.sha256` in `"<hash>  <name>"` form
(two spaces), and list every artifact in `SHA256SUMS.txt`. Verify later with:

```bat
certutil -hashfile release\staging\alamut-api.exe SHA256
```

and compare against the sidecar or manifest.

## Current machine status (verified 2026-09-30)

- Windows SDK 10.0.26100.0 present: `signtool.exe` and `rc.exe` under
  `C:\Program Files (x86)\Windows Kits\10\bin\`.
- Cert store contains `CN=Dashti Technologies LLC (Armin Dashti)` (expires
  2036-09-01) — **self-signed** (issuer = subject). Signing works and the
  timestamp applies, but the chain is not publicly trusted, so SmartScreen and
  Defender still treat the binary as an unknown publisher.
- For real AV/SmartScreen benefit, import a **public CA-issued OV or EV
  code-signing certificate** into `CurrentUser\My` or point
  `ALAMUT_PFX_PATH` at its PFX.

## Honest AV expectations

- Signing, metadata, and a timestamp **reduce** false positives but **cannot
  guarantee** zero AV flags; reputation builds with signed prevalence.
- The `.sha256` sidecar does not stop AV by itself; it lets users, support, and
  AV vendors verify that a flagged file is the genuine published build.
- If Defender flags a build: confirm the hash matches `SHA256SUMS.txt`, check
  the signature shows `Dashti Technologies LLC`, then submit the signed sample
  to the vendor as a false positive with version and hash.
- Defender Controlled Folder Access can block the thermal helper's memory
  access even when the file is clean. Allow just that executable with
  `alamut.bat defender` from an elevated prompt; this is separate from
  malware detection.
