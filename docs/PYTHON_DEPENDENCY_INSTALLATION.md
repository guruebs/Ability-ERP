# Python 3.14.10 — Dependency Installation Guide (Windows Server 2022)

This guide installs **Python 3.14.10 (64-bit)**, **Microsoft ODBC Driver 18** and **pyodbc 5.5.0** in the correct order so the FastAPI backend can connect to SQL Server 2022.

**Order matters.** Install the ODBC driver BEFORE `pip install pyodbc`. Reversing the order silently installs pyodbc without an ODBC backend — `pyodbc.drivers()` returns `[]` and the ERP fails at first SQL query.

---

## 1. Install Python 3.14.10 (64-bit)

1. Download **python-3.14.10-amd64.exe** from <https://www.python.org/downloads/windows/>.
2. Run the installer **as Administrator**:
   - Tick *Add python.exe to PATH*.
   - Tick *Install launcher for all users (recommended)*.
   - Click *Customize installation* → keep all defaults → next → *Install Python for all users* → **Install**.
3. Open a new PowerShell and verify:
   ```powershell
   py -3.14 --version        # Python 3.14.10
   py -3.14 -c "import sys; print(sys.maxsize > 2**32)"    # True = 64-bit
   ```

---

## 2. Install Microsoft Visual C++ 2015-2022 Redistributable (x64)

Required by both pyodbc and the ODBC Driver 18 MSI.

```powershell
# Download vc_redist.x64.exe from Microsoft
.\vc_redist.x64.exe /install /quiet /norestart
```

---

## 3. Install Microsoft ODBC Driver 18 for SQL Server

```powershell
# Download msodbcsql.msi from Microsoft's "Download ODBC Driver for SQL Server" page
msiexec /i msodbcsql.msi IACCEPTMSODBCSQLLICENSETERMS=YES /qn
```

Verify:
```powershell
Get-OdbcDriver -Platform 64-bit | Where-Object Name -Like '*Driver 18*' |
    Select-Object Name, Attribute
```
Expected output includes `Microsoft ODBC Driver 18 for SQL Server`.

---

## 4. Create the application virtualenv and install the backend wheels

```powershell
cd D:\ABILITY_ERP
py -3.14 -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r backend\requirements.txt
```

Verify pyodbc sees the ODBC driver:
```powershell
python -c "import pyodbc; print(pyodbc.version); print([d for d in pyodbc.drivers() if '18' in d])"
# Expected:
#   5.5.0
#   ['Microsoft ODBC Driver 18 for SQL Server']
```

---

## 5. What's in requirements.txt?

`backend/requirements.txt` is the output of `pip freeze` from an authoritative install. Key pins relevant to Windows + MSSQL:

| Package | Version | Role |
|---|---|---|
| fastapi | 0.110.1 | HTTP framework |
| uvicorn | 0.25.0 | ASGI server |
| SQLAlchemy | 2.1.9 | ORM + MSSQL dialect |
| **pyodbc** | **5.5.0** | MSSQL driver binding |
| pydantic | 2.14.3 | Validation |
| passlib | 1.7.4 | Password hashing |
| python-jose | 3.5.0 | JWT |
| python-multipart | 0.0.34 | File upload |
| Pillow | 13.0.0 | Logo + QR image generation |

The full file lists the transitive dependencies with their locked versions.

---

## 6. Common failure modes

| Symptom | Likely cause | Fix |
|---|---|---|
| `pyodbc.InterfaceError: ('IM002', '[IM002] [Microsoft][ODBC Driver Manager] Data source name not found')` | ODBC Driver 18 not installed or installed for 32-bit only | Re-run step 3 with the 64-bit MSI |
| `pip` fails installing pyodbc with "Microsoft Visual C++ 14.0 is required" | VC++ redistributable missing | Install step 2 |
| `py -3.14` prints 3.11 or 3.12 | PATH picks up an older Python | In PowerShell: `& "C:\Program Files\Python314\python.exe" --version` |
| ERP fails on first connect with `('08001', ...SSL Provider: The certificate chain was issued by an authority that is not trusted')` | SQL Server has a self-signed TLS certificate | Either install a trusted certificate, or temporarily set `TrustServerCertificate=yes` in `DATABASE_URL` |
