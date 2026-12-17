# BiteWay Trusted HTTPS Over Local Wi-Fi (`192.168.18.182`)

BiteWay now supports both the standard **HTTP** local workflow (`npm run dev`) and the **trusted HTTPS** LAN workflow (`npm run dev:https`), enabling `window.isSecureContext === true` and real browser GPS (`navigator.geolocation`) across Windows and mobile devices on the same Wi-Fi network.

## Generated Certificate & SAN Details
- **Certificate:** `certs/biteway-lan.pem`
- **Private Key:** `certs/biteway-lan-key.pem`
- **Local Root CA:** `certs/biteway-rootCA.crt`
- **Included SANs:** `192.168.18.182`, `localhost`, `127.0.0.1`, `::1`

---

## 1. Trust the Root CA on Windows (One-Time Setup)
Run this in PowerShell so Windows Chrome / Edge trust `https://192.168.18.182:3000` and `https://192.168.18.182:4000` cleanly without security warnings:

```powershell
& "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\FiloSottile.mkcert_Microsoft.Winget.Source_8wekyb3d8bbwe\mkcert.exe" -install
```

When the Windows **Security Warning** dialog asks *"Do you want to install this certificate?"*, click **Yes**.

Verify trust status:
```powershell
Get-ChildItem Cert:\CurrentUser\Root | Where-Object { $_.Subject -like "*mkcert*" }
```

### Allow LAN Ports 3000 & 4000 Through Windows Firewall (If Prompted or Blocked)
Run in an **Administrator** PowerShell if phones on Wi-Fi time out connecting:
```powershell
New-NetFirewallRule -DisplayName "BiteWay HTTPS Frontend (3000)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private,Domain
New-NetFirewallRule -DisplayName "BiteWay HTTPS Backend (4000)" -Direction Inbound -Protocol TCP -LocalPort 4000 -Action Allow -Profile Private,Domain
```

---

## 2. Trust the Root CA on Your Mobile Phone (Same Wi-Fi)
Copy `certs/biteway-rootCA.crt` to your phone (USB, Quick Share, email, or AirDrop):

### Android (Chrome)
1. Open **Settings -> Security & privacy -> More security settings -> Encryption & credentials -> Install a certificate -> CA certificate**.
2. Tap **Install anyway** and select `biteway-rootCA.crt`.
3. Restart Chrome and open `https://192.168.18.182:3000`.

### iPhone / iPad (Safari)
1. Open `biteway-rootCA.crt` on iOS to download the profile (**Settings -> Profile Downloaded -> Install**).
2. Enable full trust: **Settings -> General -> About -> Certificate Trust Settings** -> toggle ON **mkcert ...**.
3. Open `https://192.168.18.182:3000` in Safari.

---

## 3. Startup Commands (PowerShell)

### Start Both HTTPS Servers Together
```powershell
.\start-https-dev.ps1
```

### Or Start Individually in Two PowerShell Terminals
**Terminal 1 — Backend (`https://192.168.18.182:4000`):**
```powershell
cd C:\Users\DELL\Downloads\BiteWay_Reviewed_Ready\BiteWay_Ready\backend
npm run dev:https
```

**Terminal 2 — Frontend (`https://192.168.18.182:3000`):**
```powershell
cd C:\Users\DELL\Downloads\BiteWay_Reviewed_Ready\BiteWay_Ready\frontend
$env:NEXT_PUBLIC_API_BASE_URL = "https://192.168.18.182:4000"
$env:NEXT_PUBLIC_API_URL = "https://192.168.18.182:4000"
npm run dev:https
```

### Standard HTTP Workflow (Still Preserved)
```powershell
cd C:\Users\DELL\Downloads\BiteWay_Reviewed_Ready\BiteWay_Ready\backend; npm run dev
cd C:\Users\DELL\Downloads\BiteWay_Reviewed_Ready\BiteWay_Ready\frontend; npm run dev
```

---

## Final URLs
- **Frontend:** `https://192.168.18.182:3000`
- **Backend API & Socket.IO:** `https://192.168.18.182:4000`
