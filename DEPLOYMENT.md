# AeroShuttle Deployment Guide

## 1. 本機開發與單埠同源正式模式

於專案根目錄執行完整嚴格編譯、型別檢查、正式打包與全部自動化測試：

```powershell
npm.cmd run verify:all
```

### 1.1 一鍵單埠同源正式啟動（Single-Origin Production，推薦跨網域／穿透測試）

編譯 `/shared`、`/server` 與 `/client`（含 PWA），並由後端單一連接埠同時託管靜態前端、`/health` 與 WebSocket：

```powershell
npm.cmd run start:prod
```

- 同源瀏覽器入口：`http://localhost:2567`（自動連接同源 `ws://localhost:2567`）
- 健康檢查端點：`http://localhost:2567/health`

### 1.2 雙伺服器熱重載開發模式（分開兩個終端機）

```powershell
# 終端機 1：權威遊戲伺服器（預設綁定 0.0.0.0:2567 + GET /health）
npm.cmd run dev:server

# 終端機 2：Vite 前端開發預覽（預設 http://localhost:5173）
npm.cmd run dev:client
```

檢查後端健康狀態端點：

```powershell
curl.exe http://localhost:2567/health
```

回傳範例：`{"status":"ok","uptimeSec":12.34,"activeRooms":0,"connectedPlayers":0,"avgTickMs":0.04,"maxTickMs":0.18}`

---

## 2. 跨網實測（5G / 外部 Wi-Fi）：Cloudflare Quick Tunnel 與 Render 雲端部署

### 2.1 Cloudflare Quick Tunnel（免購買網域，本機秒變 HTTPS + WSS）

1. 在專案根目錄先以單埠同源模式啟動遊戲：
   ```powershell
   npm.cmd run start:prod
   ```
2. 另開終端機執行 [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) Quick Tunnel 指向本機 `2567` 埠：
   ```powershell
   cloudflared tunnel --url http://localhost:2567
   ```
3. 將輸出之 `https://<random-subdomain>.trycloudflare.com` 網址傳給 5G 手機或異地朋友直接開啟，前端會自動推導同源 `wss://<random-subdomain>.trycloudflare.com` 進行跨網路低延遲對戰。

### 2.2 Render Blueprint 一鍵雲端部署（`render.yaml`）

根目錄已內建單一免費新加坡節點（`aeroshuttle-3d`、`0.1 CPU / 512 MB RAM`）之 [render.yaml](render.yaml)：

1. 將專案推送至 GitHub / GitLab。
2. 於 Render Dashboard 點選 **New + → Blueprint** 並選取本倉庫，Render 會以 `npm install --include=dev` 安裝建置工具並依序編譯 `/shared`、`/server`、`/client`，再以 `node server/dist/main.js` 啟動。
3. 伺服器於無活躍房間時自動休眠 240 Hz 物理計時器（零閒置 CPU），且於所有球員離開後即時釋放房間記憶體；健康檢查端點 `/health` 回傳 `physicsLoopActive` 與運行指標。
4. 部署完成後直接開啟 `https://<your-service>.onrender.com` 即可遊玩；若額外有獨立網域前端或 Capacitor 原生 App 需跨網域連線，於 Render 環境變數 `ALLOWED_ORIGINS` 填入逗號分隔白名單（例如 `https://play.example.com,capacitor://localhost,https://localhost`）。

---

## 3. Docker 一鍵容器化啟動

確認已安裝 Docker Desktop / Docker Engine 後，於根目錄執行：

```bash
cp .env.example .env
docker compose up --build -d
```

- 前端入口：`http://localhost:8080`
- 後端 WebSocket：`ws://localhost:2567`
- 後端健康探針：`http://localhost:2567/health`

停止並清理容器：

```bash
docker compose down
```

---

## 3. 雲端正式上線 HTTPS / WSS 環境變數清單

若將前後端部署至雲端（反向代理 Nginx / Cloudflare / Cloud Run / Fly.io 等）：

| 服務 | 變數名稱 | 說明與範例 |
| --- | --- | --- |
| **Server** | `PORT` | HTTP `/health` 與 WebSocket 監聽連接埠，預設 `2567` |
| **Server** | `NODE_ENV` | 設為 `production` |
| **Server** | `ALLOWED_ORIGINS` | 逗號分隔之 CORS 與 WebSocket Origin 白名單（如 `https://play.aeroshuttle.example,capacitor://localhost,https://localhost`） |
| **Client** | `VITE_WS_URL` | 建置期注入之後端端點（如 `wss://ws.aeroshuttle.example`）。若前端與反向代理共用同一網域且採 HTTPS，留空即會自動推導 `wss://<window.location.host>` |

---

## 4. 同區網 Wi-Fi 手機瀏覽器實測步驟（LAN `--host`）

無須先部署雲端即可在同一個 Wi-Fi 區網下用手機實測電腦與手機跨平台對戰：

1. **查出本機區網 IP**：於電腦執行 `ipconfig`（Windows）或 `ifconfig`（macOS/Linux），例如得到 `192.168.1.42`。
2. **啟動伺服器與區網前端**：
   ```powershell
   # 終端機 1：權威遊戲伺服器（預設綁定 0.0.0.0:2567）
   npm.cmd run dev:server

   # 終端機 2：以 --host 開放區網存取
   npm.cmd run dev:lan
   ```
3. **手機開啟網頁**：手機連上同一個 Wi-Fi，瀏覽器輸入 `http://192.168.1.42:5173`，並將手機橫置。
4. **填寫區網伺服器位址**：於大廳點開 `伺服器位址`（展開輸入欄），將連線位址設為 `ws://192.168.1.42:2567` 後建立或輸入房號加入；電腦與手機即可即時跨平台對戰。
5. **PWA 安裝實測**：在支援 HTTPS（或透過 Chrome 遠端除錯端口轉發 `localhost:5173`）時，點擊瀏覽器「加入主畫面 / 安裝應用程式」，即可測試無網路下開啟離線 AI 與沙盒。

---

## 5. 雲端正式上線 HTTPS + WSS 檢查清單

1. **TLS / WSS 終端**：Nginx / Caddy / Cloudflare 前置必須同時代理 HTTPS (`443`) 與 WebSocket Upgrade（`Upgrade: websocket`、`Connection: upgrade`），確保 `VITE_WS_URL` 為 `wss://`（否則行動端 HTTPS 頁面會被瀏覽器以 Mixed Content 阻擋）。
2. **Capacitor Origin 白名單**：若原生 App 要連線雲端伺服器，伺服器端 `ALLOWED_ORIGINS` 必須納入 `capacitor://localhost`（iOS）與 `https://localhost`（Android `androidScheme: 'https'`）。
3. **Service Worker 策略確認**：`vite build` 產生之 `dist/sw.js` 對 `/health`、`/ws` 與跨網域請求強制使用 `NetworkOnly`，僅快取前端靜態殼層，避免即時房間狀態被快取。
4. **健康監控探針**：雲端平台存活探針指向 `GET /health`（回傳 `200 OK` 與 Tick 耗時指標）。

---

## 6. Capacitor 原生 App 封裝指令（Android `.apk` / `.aab` 與 iOS Xcode）

請確保已安裝對應平台 SDK（Android Studio / JDK 17+，或 macOS + Xcode + CocoaPods），於 `client/` 或根目錄執行：

### 6.1 初始化原生平台目錄（首次執行）

```powershell
# 先編譯建置前端 dist/
npm.cmd run build --workspace=@aeroshuttle/client

# 新增 Android 與 iOS 平台專案（二擇一或皆新增）
npx --workspace=@aeroshuttle/client cap add android
npx --workspace=@aeroshuttle/client cap add ios
```

### 6.2 同步前端建置與打包發佈

```powershell
# 每次修改 /client 程式碼或調整 VITE_WS_URL=wss://... 後，編譯並同步至原生專案：
npm.cmd run cap:sync

# 開啟 Android Studio 建置除錯 .apk 或簽章正式 .aab（Build > Generate Signed Bundle / APK）
npm.cmd run cap:android

# 或於 macOS 開啟 Xcode 進行真機除錯 / Archive 上架：
npm.cmd run cap:ios
```

### 6.3 Android Gradle 指令（免開 IDE 直接產出 APK）

```bash
cd client/android
./gradlew assembleDebug       # 產出 app/build/outputs/apk/debug/app-debug.apk
./gradlew bundleRelease       # 產出 Google Play 上架用 app-release.aab（需先配置 keystore）
```
