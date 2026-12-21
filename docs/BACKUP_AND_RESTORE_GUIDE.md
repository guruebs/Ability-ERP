> **SUPERSEDED by v1.0.0.** For installing, starting, stopping, backing up and restoring Ability ERP on Windows Server 2022 follow **[README_WINDOWS_DEPLOYMENT.md](../README_WINDOWS_DEPLOYMENT.md)** in the project root. Port numbers, service names and scripts in this older document (e.g. port 8001, NSSM, separate cron XML tasks) no longer apply.

# Backup and Restore Guide — Ability Automation ERP

The deployment has **two complementary backup streams**. Both must be captured and rotated. The ERP's own snapshot is a safety net for the application data store (uploaded documents, PDFs, configuration); SQL Server's native backup is the source of truth for the database.

---

## 1. The two backup streams

### 1.1 Application snapshot (ERP responsibility)

- **Endpoint:** `POST /api/backup` with scope `DB_ONLY` or `DB_AND_FILES`.
- **Output:** `D:\ABILITY_ERP_DATA\backups\ability_erp_<scope>_<timestamp>.zip` + a `.sha256` sidecar.
- **Contents:** A dump of the application database plus (optionally) the `D:\ABILITY_ERP_DATA\documents\` tree. The zip is append-safe for rotation.
- **Triggered by:** the daily `AbilityERP_DailyBackupReminder` scheduled job raises a CRITICAL in-app alert if the most recent snapshot is older than 24h. Backups themselves are created on demand via the Settings → Backup UI (manual) or by a `curl -X POST` in a separate scheduled script if you want them fully automatic.
- **Verification:** every write computes SHA-256 and stores it in the sidecar. `GET /api/backup` lists snapshots with sizes and hashes.

### 1.2 SQL Server native backup (DBA responsibility)

- **Daily differential + weekly full** via SQL Server Agent. Example `.bak` layout:
  ```
  D:\SQLBackups\FULL\ABILITY_ERP_FULL_yyyyMMdd.bak
  D:\SQLBackups\DIFF\ABILITY_ERP_DIFF_yyyyMMddHHmm.bak
  D:\SQLBackups\LOG \ABILITY_ERP_LOG_yyyyMMddHHmmss.trn   # optional, if full recovery model
  ```
- **Minimum Agent job SQL:**
  ```sql
  BACKUP DATABASE ABILITY_ERP
      TO DISK = N'D:\SQLBackups\FULL\ABILITY_ERP_FULL.bak'
      WITH INIT, COMPRESSION, CHECKSUM, STATS = 10;
  ```
- **Verification:** append `WITH VERIFY = YES` or run `RESTORE VERIFYONLY FROM DISK = N'...bak'` nightly.

### 1.3 Off-site copy

- Copy both streams to an off-site target every 24h (encrypted at rest). `rclone`, `robocopy /z /mir` with Azure/S3 destinations, or a dedicated backup appliance are all acceptable.
- Never rely on a single on-prem copy — a single-disk failure can destroy both streams.

---

## 2. Restore procedures

### 2.1 "Something odd happened in the last few hours" (point-in-time restore)

Requires the database in **FULL recovery model** with log backups enabled.

```sql
USE master;
RESTORE DATABASE ABILITY_ERP_RESTORE
    FROM DISK = N'D:\SQLBackups\FULL\ABILITY_ERP_FULL_yyyyMMdd.bak'
    WITH NORECOVERY,
         MOVE 'ABILITY_ERP'     TO N'D:\SQLData\ABILITY_ERP_RESTORE.mdf',
         MOVE 'ABILITY_ERP_log' TO N'D:\SQLData\ABILITY_ERP_RESTORE.ldf';

-- Apply each log or differential in order, NORECOVERY until the last one.
RESTORE LOG ABILITY_ERP_RESTORE FROM DISK = N'D:\SQLBackups\LOG\...trn' WITH NORECOVERY;
RESTORE LOG ABILITY_ERP_RESTORE FROM DISK = N'D:\SQLBackups\LOG\...trn' WITH STOPAT = '2026-11-20T14:35:00', RECOVERY;
```

Once the restored DB is validated, point the ERP at it (change `DATABASE_URL` database name, restart the service, run `windows_verify.py`).

### 2.2 Full host rebuild

1. Stop the service: `nssm stop AbilityERP_Backend`.
2. Follow `FINAL_DEPLOYMENT_GUIDE_WINDOWS_SERVER_2022.md` on the replacement host up to the end of §3 (code deploy).
3. Restore SQL Server backups into the new instance.
4. Extract the latest application snapshot zip into `D:\ABILITY_ERP_DATA\RESTORE\` and copy only the `documents/` tree into the new `D:\ABILITY_ERP_DATA\documents\`.
5. Resume at §4.4 (install Windows Service).
6. Run `windows_verify.py`; must return `VERIFICATION PASSED`.

### 2.3 Rollback after a failed upgrade

1. `nssm stop AbilityERP_Backend`.
2. Restore the SQL Server backup taken *before* the upgrade.
3. `git checkout <previous-release-tag>` or redeploy the previous release zip.
4. Start the service.
5. Run `windows_verify.py`.

---

## 3. Rotation & retention

- SQL Server backups: 14 daily diffs + 4 weekly fulls on-prem; 90 days off-site.
- Application snapshots: use `deploy/windows/scripts/backup_rotate.ps1 -KeepCount 14` to prune `D:\ABILITY_ERP_DATA\backups\` to the 14 most recent. Mirror to off-site before pruning.

---

## 4. What to monitor

| Signal | Expected | Action if not |
|---|---|---|
| `ability_erp_*.zip` newer than 24h | yes | check that `POST /api/backup` is being called; inspect `D:\ABILITY_ERP_DATA\logs\cron\*_AbilityERP_DailyBackupReminder.log` |
| Latest `.bak` matches `backupset.backup_finish_date` within the last 24h | yes | SQL Server Agent job failed — inspect job history |
| `RESTORE VERIFYONLY` of latest full backup succeeds | yes | the `.bak` is corrupt; restore the previous one and investigate the storage layer |
| Off-site copy latest file timestamp | within 24h | the sync job failed; investigate credentials / network |

---

## 5. Do NOT do

- Do **not** use `POST /api/admin/factory-reset` as a shortcut to "start clean" — the production guard refuses with HTTP 403 unless `ERP_ALLOW_FACTORY_RESET=true`. If you need a clean environment, build a fresh host.
- Do **not** rely on a single backup stream. Both the SQL Server `.bak` AND the application snapshot must survive any incident.
- Do **not** delete backup files until you have verified the next one succeeded AND an off-site copy exists.
