# 聽幕影音延遲 Phase 1

獨立基準測試，不會載入或改動使用者的 Chrome 設定檔或正式插件。不需要 Gemini 金鑰。Chrome 以無頭模式播放 [Costa Rica 4K 60fps](https://www.youtube.com/watch?v=LXb3EKWsInQ) 的 YouTube 頁面，從播放器選單選擇 1080p60，再進入全螢幕。測試音訊送到靜音的瀏覽器輸出，並在延遲前後擷取 RMS，沒有測量實體喇叭或面板。測試不儲存影片或原始音訊。

## 重現方式

Windows、Chrome、Python 3.11 以上。在本目錄安裝相依套件後執行以下命令。使用一般 Chrome 安裝及 Windows 英文效能計數器，需能正常在未登入的 YouTube 台灣介面播放且沒有廣告或同意對話框干擾。

```powershell
python -m pip install playwright psutil pywin32
python bench.py 40 base paced
python stats.py
```

每次使用新的 Chrome 程序。base 與 paced 均以 Web Audio 取得原音並接入分析器。base 使用零延遲並直接顯示原畫面。paced 以 DelayNode 延遲八秒，原音分支仍立即可用。影片使用 captureStream 與 MediaStreamTrackProcessor 讀取影格，WebCodecs 硬體 H.264 目標 15 Mbps、每 120 幀插入關鍵幀。以取幀時間排入八秒佇列，提前 90 ms 解碼，使用 requestAnimationFrame 將畫面繪到覆蓋播放器的 Canvas。落後超過 25 ms 才追趕。另提供 track 模式對照不做節奏平滑時的結果，delay 模式改用 requestVideoFrameCallback 取幀。測試只適用於連續播放，不處理跳轉、廣告、暫停或來源切換。

## 如何閱讀數據

- 第 10 至 40 秒計算 Chrome 程序的 CPU 時間增量除以牆鐘時間與邏輯核心數。來源幀率依 totalVideoFrames，延遲輸出為 Canvas 提交率，未量測螢幕實際呈現。兩者是不同時間窗的畫面，不能將差額全歸因於解碼掉幀。
- 私有記憶體為各程序 Private Bytes 合計。工作集 RSS 可能重複計入共享頁面。GPU 共用記憶體採 Chrome 活動所在整張顯示卡的 Windows 計數器，包括其他程式，不能與 RAM 相加。另保留不可靠的程序層 shared 讀值供除錯。
- GPU 依 Windows 引擎編號分別加總測試瀏覽器的利用率，不能將並行引擎百分比相加。驅動若未單列編碼引擎，無法精確區分影音編解碼成本。
- 記憶體與 GPU 各列依序顯示起始、平均、最大、結束。影像延遲統計取自所有已提交的畫面。音訊透過每約 20 ms 的 RMS 包絡互相關估算，搜尋間距 10 ms。兩者皆未包含實際輸出裝置的延遲。
- 本測試未啟用 Gemini、語者模型或正式版的 tabCapture。此處評估延遲播放所需的處理開銷，不代表整套插件的效能。Chrome 內僅測試此頁面，不向其他程式注入。

## 本機結果

Intel Core Ultra 9 288V、Arc 140V、Chrome 159.0.8154.112。最終兩組各 40 秒，以第 10 至 40 秒統計負載。兩組的影片時間約 19 至 49 秒。延遲組已檢查畫布在播放器中心上方，每秒確認來源與覆蓋畫布為 1920×1080。詳細計數器見 summary.txt。

| 指標 | 原播放 | 延遲 8 秒 |
|---|---:|---:|
| 來源 fps | 59.95 | 59.87 |
| 延遲畫面提交 fps | — | 58.40 |
| CPU | 8.51% | 11.96% |
| 私有記憶體 MiB | 1123 | 1244 |
| 顯示卡共用記憶體 MiB | 1160 | 1345 |
| VideoDecode | 9.14% | 55.91% |
| 3D | 1.09% | 6.85% |

影音延遲可行，但沒有完全達到 60 fps。聲音包絡相關係數 0.996，估計延遲 8000 ms。從取幀到提交畫面的中位數 8007 ms，P95 為 8019 ms。這裡沒有量測來源捕獲時間差或嘴型。H.264 佇列峰值 14.74 MiB。程序 GPU 共用記憶體計數器升至 7704 MiB，高於整張卡同時的 1366 MiB，無法採信。需另行長測確認記憶體穩定性。

早期非全螢幕試跑的原播放和延遲組都在影片約 54 秒時來源歸零，原因未確認。最終結果僅涵蓋中斷前的短片段，未測直播。先前畫布高度為零的試跑已排除。正式整合仍需處理來源更換、跳轉、暫停、延遲尾段、播放器控制列、聲音回授與長時間漂移。
