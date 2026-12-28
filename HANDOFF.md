# 聽幕 Tingmu 交接

## 接手起點

- 專案是 Chrome Manifest V3 擴充功能，主要在 Windows 開發與驗證。用 Gemini 將 YouTube 影片和直播的語音翻成字幕，可用本機 Nemotron 依語者分色。使用者主要觀看韓語內容，也會看其他語言，來源語言自動辨識，目標語言由使用者選擇，預設繁體中文。
- 目前版本 0.8.0，工作分支 `experiment/av-delay`。工作區內的 repo 是 `outputs/yt-caption`，遠端為 `zouyuoz/Tingmu`。接手時先看分支、狀態和最近提交。應保留工作目錄現有的使用者改動。每個里程碑檢查 staged diff、測試、提交、推送，核對遠端分支 SHA。
- 主要載入目錄是 `extension/`。Chrome 的擴充功能管理頁載入未封裝項目，程式更新後重載擴充功能並重新整理 YouTube。模型與部分資產由 Git LFS 管理，完整安裝和選用的 Windows 輔助程式見 [README](README.md)。

## 功能與資料流

| 路徑 | 檔案與行為 |
|---|---|
| 設定介面 | `extension/player.js` 是 YouTube 右下角控制，`popup.html`、`popup.js` 是 Chrome 工具列小卡，共用 `chrome.storage.local`。金鑰從獨立設定頁管理，存於擴充功能私有 IndexedDB。 |
| 啟動與擷取 | `worker.js` 管理單一分頁工作階段。播放器以零秒延遲啟動使用影片元素 `captureStream()`。`overlay.js` 將訊號經 `pcm.js` 送到背景處理頁。Chrome 工具列與延遲模式使用 `tabCapture`。網頁內按鈕本身無法授予 Chrome 分頁擷取權限。 |
| 翻譯 | `audio.js` 匯集單聲道 16 kHz PCM16，直連 `gemini.js` 的 Gemini 4 Live Translate。每包原始擷取 32 ms，512 個取樣。字幕用譯文轉錄，詞庫與成員名稱／別名由使用者設定，提示由 `terms.js` 和 `gemini.js` 動態組合。日常運作靠瀏覽器與 Google API。 |
| 語者分色 | `speakers.js` 管理 Nemotron 串流和語者時間軸。唯一模型使用 640 ms 設定，推論每步前進 480 ms。內建語者快取支援最多八個 ID，配色只依辨識的 ID。WebGPU 跑 ONNX，Windows 可透過 Native Messaging 跑 OpenVINO GPU 或 Intel NPU。 |
| 語者硬體 | `extension/diar/infer.js` 是 WebGPU 工作程序，`extension/native.js` 經 service worker 轉接 `native/host.py`。自動模式可先讓 GPU 上場，再交接到暖機完成的 NPU。輔助程式安裝一次後由 Chrome 啟動。關閉分色會釋放模型。 |
| 影音延遲 | 選用 0–10 秒，典型測試設定 8 秒。 `delayed-video.js` 緩衝畫面，`audio.js` 延遲原音，`playout.js` 使用 Silero VAD、原文與譯文時序排字幕。MMS Forced Alignment 僅有研究，現行流程使用 Silero。 |
| 字幕顯示 | `appearance.js` 讀取字級、背景、字重與位置。 `captions.js` 管理字幕修正、閱讀時間和保留句數，`overlay.js` 渲染。中央使用原本的雙行字幕，左右最多堆疊五句，正常退場淡出一秒。舊版 `rightScroll:true` 自動對應右側，之後以 `captionPosition` 優先。 |

## 近期除錯

- 實際廣告紀錄曾顯示播放器還在發聲，直接擷取卻持續輸出全零。0.7.8 在播放器的零秒模式中於廣告開始釋放擷取並暫停 Gemini，正片回來後重建音軌、AudioContext 和 AudioWorklet。首包非零音訊才重連 Google。Nemotron 保留已載入的模型，重設串流語者狀態。
- 0.7.7 修正一般分頁擷取的時間漂移。0.8.0 的實際播放器診斷曾出現每秒約 666 ms PCM，NPU 仍正常回傳，語者時間軸持續落後實際播放進度，峰值為 30.7 秒。校準修正允許更快追上牆鐘，並把時間修正分布於整個推論步驟。用診斷中每秒封包數和模擬語者機率重播，偏差峰值由約 29.7 秒降為 0.50 秒。真實多人直播和稀疏擷取的底層原因仍待追蹤。
- 無字幕看播放器設定的「音訊診斷」，對照廣告、來源、非零封包和 Gemini 譯文。白字看工具列小卡「關於」匯出的語者診斷。優先對照 `inputMs`、`nonzeroMs`、`clockErrorMs`、`resultAgeMs`、`voicedSteps`、`immediate`、`repainted`。用戶匯出的 JSON 含統計資料，勿把使用者診斷和金鑰加入提交。

## 驗證

- 在 repo 根目錄執行 `node --test tests/*.cjs`。這包括字幕佇列、語者配色時間、PCM 與 Gemini 行為的回歸測試。
- Python 和 Playwright Chromium 可跑 `tests/player.py` 與 `tests/popup-switch.py`。前者依賴本機測試素材 `av-lab/local/116.pcm`，驗證播放器擷取、廣告恢復及字幕版面。後者驗證小卡設定與語者引擎開關。兩者將 Gemini 換成測試替身。另有 `tests/delay-browser.py`、`tests/native-switch.py` 等可按改動範圍使用。
- [av-lab](av-lab/README.md) 有延遲與對齊實驗，[npu-lab](npu-lab/README.md) 有 CPU、GPU、NPU、WebGPU 測試和硬體比較。[SHARING.md](SHARING.md) 記錄對外分享和安裝設計。
