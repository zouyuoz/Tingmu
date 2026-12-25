# 聽幕 0.7.2 · YouTube 即時翻譯字幕

聽幕把 YouTube 影片或直播的原音送至 Google Gemini 即時翻譯，將字幕顯示在播放器上。語者分色由本機處理。一般使用不需要 NPU、DGX、Python 或命令列常駐程式。

## 第一次使用

1. 使用桌面版 Chrome 116 以上。此實驗分支主要測試 Windows。取得包含模型的完整專案。若從 GitHub 複製原始碼，先安裝 Git LFS，在專案根目錄執行 `git lfs pull`。請確認 `extension/diar/nemotron.onnx` 約 398 MB、`silero_vad.onnx` 約 2.2 MB。只有幾百位元組表示模型未下載。
2. 開啟 `chrome://extensions/`，開啟「開發人員模式」，選「載入未封裝項目」，指定含有 manifest.json 的 **extension** 資料夾。請保留該資料夾。將聽幕釘選到工具列，重新整理已開啟的 YouTube 分頁。
3. 點工具列的聽幕 →「開始設定」，在獨立設定頁貼上自己從 [Google AI Studio](https://aistudio.google.com/api-keys) 取得的金鑰，按「驗證並儲存」。請先確認自己的專案可用模型、資料處理條款及計費。不要把金鑰貼進詞庫或分享給別人。
4. 在 www.youtube.com 開啟影片或直播並播放有對話的片段。按播放器原生字幕鍵旁的星芒圖示，選目標語言，先用「延遲 0 秒」並關閉「語者辨識」，再打開「即時翻譯」。開始後原音與詞庫會傳給 Google。看完請關閉即時翻譯。
5. 聽到對話並看到譯文後，再依需求開啟分色或延遲。右鍵點工具列的聽幕 →「選項」，可更換或移除金鑰。驗證只測連線，失敗會保留原設定。

### 我的裝置適合哪種設定？

| 需要 | 建議設定 | 如果不順 |
|---|---|---|
| 只想看翻譯、希望降低風扇聲 | 延遲 0 秒、語者辨識關閉 | 只用基本字幕，不載入分色模型 |
| 多人直播，希望依聲音分色 | 開啟語者辨識 Beta，先維持 0 秒 | 預設自動選擇引擎。未安裝輔助程式時使用 WebGPU。暖機時先看白字。持續顯示失敗或效能不足時關閉分色，翻譯仍可用 |
| 想讓字幕更貼近開口時間 | 先試延遲 8 秒，停止再啟動 | 需要額外的影片編解碼與緩衝。畫面卡頓時調回 0 秒重新啟動 |
| 有 Intel AI Boost | 選用 Windows 輔助程式 | [安裝後](#openvino)可自動由 GPU 交接至 NPU，亦可手動指定 |

### 遇到問題

- 找不到圖示時，請先確認在一般影片或直播的播放頁，重新整理頁面並移動滑鼠叫出控制列。也能從 Chrome 工具列操作。
- 擷取失敗時，確認影片正在播放，停止其他分頁擷取工具，點 Chrome 工具列的聽幕 →「啟動字幕」。同時只能翻譯一個分頁。
- 翻譯正常但字幕是白色時，先看「語者辨識」旁的狀態。多人同時說話、短句或語者不明時可能保持白字。要回報問題，可從「關於」匯出最近五分鐘的語者診斷。請附上 Chrome 版本、作業系統、延遲設定和啟動入口，勿提供 API 金鑰。
- 更改詞庫、語言、延遲後，請停止再啟動。更新外掛後，請在 `chrome://extensions/` 重新載入聽幕，再重新整理影片頁。已儲存的金鑰通常可繼續使用。

## YouTube 播放器面板

在播放器右下角的原生字幕鍵旁按聽幕圖示，開關翻譯或調整大小、背景、字重、延遲、語者分色、語言及詞庫。按 Esc 或點外面關閉面板。工具列小卡仍可用，兩個入口共用設定。延遲、語言與詞庫於下次啟動套用。

從播放器以 0 秒啟動時，聽幕只讀取影片音軌。若音軌無法讀取，或延遲模式需要分頁擷取權限，請點 Chrome 工具列的聽幕並啟動字幕。金鑰只在擴充功能的獨立設定頁管理。

## 影音延遲（實驗分支）

在「字幕設定」拖動「延遲」，0 至 10 秒，每格 1 秒。下次啟動字幕時生效。預設 0 秒維持原本即時流程。建議測試 8 秒，正在翻譯時請先停止再啟動。啟動與跳轉後，需等待設定的秒數才會有畫面和聲音。停止後會直接回到 YouTube 當前位置。

正延遲時原始 PCM 立即送 Gemini，另外以本機 Silero VAD 6.3（CPU、ONNX）偵測語音起點。聽幕根據原文與譯文抵達時間估算來源位置，選取附近語音起點，暫存同句更新後排程顯示。較晚的譯文仍會立即顯示。沒有使用 MMS。聲音經 Web Audio DelayNode 延遲，影像用 WebCodecs 壓縮後在原播放器上覆蓋播放，上限 1080p。音訊、影格與暫存文字只存記憶體。

測試時保持影片在前景，先用正常速度、不開子母畫面。播放器時間軸仍顯示原始進度，暫停時之前已緩衝的影音會繼續播完。直播跳轉、廣告、背景分頁節流或受保護影片可能導致重緩衝或停止。無法使用硬體編碼時請改回 0 秒。Silero 模型及授權放在 extension/diar，取自 silero-vad 6.3 的 silero_vad.onnx。從 GitHub 下載請同時取得兩個 Git LFS 模型。

## 語者診斷

播放器和工具列共用 PCM16 封包檢查，每包必須是 1024 位元組的 ArrayBuffer（512 個取樣）。格式不符會整包捨棄，語者診斷以 invalidPackets 計數。startedSteps 記錄每段期間啟動的推論次數。每包增加 32 ms 可處理音訊，每次推論消耗 480 ms，跳過的音訊另扣除。超出可用量至少兩步時顯示「推論頻率異常」並記錄 rateWarning。兩項警告各保留約 5 秒，不會自動重啟。

開啟語者辨識時，播放器與工具列小卡會顯示模型狀態。最近最多 5 步（至少 3 步）的平均耗時超過 480 ms，或單步等待超過 1.5 秒時標示「效能不足」。這只提示狀態，不會自動重啟。運作中代表模型有回傳，不保證每句都能上色。

在 Chrome 工具列開啟聽幕 → 關於 → 匯出語者診斷。最近 5 分鐘保存在背景頁記憶體，重開語者開關仍可匯出，重載擴充功能會清空。不含音訊、字幕、語者 ID、網址或金鑰。下載的 JSON 由使用者自行保管。

每秒與階段切換時記一筆。capture 表示播放器或分頁擷取，silentMs 表示連續全零封包的估計時長，rebind 記錄播放器重接音軌的原因和是否接上。重接後以 nonzeroMs 確認有沒有恢復聲音。time 是 Unix 毫秒，elapsedMs 從每次開啟語者辨識起算。backend 顯示引擎，fallback 記錄原生連線失敗類型。WebGPU 的 stage 依序為 worker、adapter、load、warmup、ready。clockErrorMs 為最近一包抵達時間與估計音訊末端的差值，resultAgeMs 為最近一幀語者結果距現在的毫秒數（含收音、前瞻和運算）。stepMs 是該區間各步往返耗時，含排程與資料處理，並非 GPU 使用率。busyMs 是當前步等待時間，bufferedMs 是暫存音訊長度，droppedMs 是跳過量。inputMs 和 nonzeroMs 分別統計收到的音訊及含非零樣本的封包長度。voicedSteps 是有機率達 0.6 的步數。cues、immediate、repainted、expiredWhite 分別統計新字幕、首次配色、補色與超過 650 ms 仍為白色的字幕。白字也可能是重疊或信心不足。error 僅保留錯誤分類。

## 語者辨識 Beta

小卡的「語者辨識 Beta」預設關閉，翻譯時只顯示白字，不載入 Nemotron 或啟動輔助程式。延遲模式另用 CPU 版 Silero。開啟後會記住偏好。字幕啟動期間可以隨時切換，關閉即恢復白字、終止模型工作執行緒，Gemini 連線會維持。

開啟分色時 Gemini 先出字幕，本機在背景載入 Nemotron 3 Diarization（640 ms）。暖機時暫存最近約 1.5 秒加上設定延遲的分頁原音，準備好即開始分色。分色不需要額外網路服務或金鑰。停止字幕也會終止模型工作執行緒。

<a id="openvino"></a>
### 選用 OpenVINO 分色（Windows x64）

從 0.6 更新後，請在 Chrome 擴充功能頁重新載入聽幕，確認新增的原生應用程式通訊權限，再重新整理 YouTube。開啟「語者辨識」後，在播放器或工具列小卡的「辨識引擎」選擇模式。選單旁顯示實際引擎。

- **自動**預設先讓 OpenVINO GPU 處理，再背景暖機 NPU。NPU 通過試跑和第一個實際音訊視窗後接手，保留語者快取。沒有 GPU 時直接試 NPU，沒有 NPU 或暖機失敗則留在 GPU。無法連線或原生推論失敗時改用 WebGPU。
- **WebGPU** 只使用瀏覽器。**OpenVINO GPU** 和 **OpenVINO NPU** 固定使用指定裝置。手動切換會重新暖機和配色。固定模式失敗時仍可看白字，請改回自動或 WebGPU。

首次安裝需有 uv、Windows .NET Framework 4.x、Intel 裝置驅動和已下載的 Git LFS 模型。在專案根目錄用 PowerShell 執行一次 `powershell -NoProfile -ExecutionPolicy Bypass -File .\native\install.ps1`。日後更新輔助程式前先停止分色再重跑安裝。只使用 WebGPU 可跳過安裝。

安裝程式會複製模型並安裝 Python 3.12 環境至 `%LOCALAPPDATA%\Tingmu`，在目前使用者的 Chrome 註冊 com.tingmu.speakers。請保留 manifest 的公開金鑰以維持相同擴充功能 ID。Chrome 會自動啟停程式，不需要開命令列。輔助程式只接收模式、視窗起始標記及原始單聲道 16 kHz PCM，回傳狀態和語者機率，不接收 Gemini 金鑰或字幕，不保存音訊。要取消註冊，先關閉分色，再執行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\native\unregister.ps1`。確認不再需要後可移除上述 Tingmu 安裝資料夾。

每個語者通道自動分配一色，最多八色。遇到多人重疊、線索不足、引擎不可用時顯示白字。跳轉會重設語者順序。Gemini 沒有提供可靠的原音逐字時間，聽幕用首字到達時間和附近的語音起點估計來源，快速插話或翻譯延遲不穩時仍可能分錯。延遲模式在字幕送出前，使用預估開口後 450 ms 的語者活動投票。只在首次送出後 650 ms 內嘗試補色，不更動原本的文字或閱讀時間。

開發者可參閱[分享前檢查與裝置設定提案](SHARING.md)。

## 自訂小卡外觀

用 VS Code 開啟 extension 資料夾。修改後到 chrome://extensions/ 重新載入聽幕，再開啟小卡檢查。

| 要修改的項目 | 檔案與位置 |
|---|---|
| 視窗寬度、分頁高度、標籤字級、橘色選取線 | [popup.css](extension/popup.css) 最上方的 :root 變數 --card-width、--panel-height、--tab-size、--accent |
| XP 標題列、分頁、內容框、預覽、滑桿列與按鈕 | popup.css 的 header、nav、section、#preview、.slider、button |
| 分頁名稱、排列順序、欄位、滑桿上下限 | [popup.html](extension/popup.html) 的 nav、section、input。改文字時保留 id 和 aria-controls |
| 滑桿握把、刻度、分頁操作 | [popup.js](extension/popup.js) 的 gripStyle、drawGrip、positionThumb、selectTab |
| 預設字重、字級換算 | [appearance.js](extension/appearance.js) |
| YouTube 上的字幕位置與語者顏色 | [overlay.js](extension/overlay.js) 的 layout、palette |
| 金鑰管理頁 | [options.html](extension/options.html) 和 [options.css](extension/options.css) |

右鍵點小卡空白處選「檢查」，可在開發人員工具的 Elements → Styles 即時試改。關閉後不保留，滿意再將數值寫回 CSS。

## 字幕控制

- 字級沿用 YouTube 的 50%、75%、100%、150%、200%、300%、400% 七檔。實際字級依序為基準的 0.5、0.75、1、1.25、1.5、1.75、2 倍。基準為播放器高度除以 22.5。舊設定取最接近的選項，等距時取較小值。
- 背景不透明度為 0%、25%、50%、75%、100%。字重從 300 到 900，每格 100，舊版粗體開啟對應 700、關閉對應 400。字幕使用 YouTube 字型順序，中文可使用本機 Noto Sans TC，缺少對應字型時，相鄰字重可能看起來相同。以上設定即時生效。
- 成員名稱用逗號或換行分人。同一人的別名用 / 連接，例如 Alex, Jamie / Jay / J。聽幕會請模型把 Jay、J 都顯示為 Jamie。只有單一名字也能用，不必填團名。
- 自訂翻譯每行一組，如 `해원 = 海嫄`，最多 40 組，每側最多 40 字。啟動字幕時套用，同一段觀看期間修改詞庫須先停止再啟動。詞庫會提供給模型參考，不保證每次都使用指定譯名。
- 播放器控制列出現時字幕會往上移。一般影片和直播都用即時音訊，不預譯轉錄稿。跳轉會清掉舊字並重新連線。換影片、重新整理或關閉分頁後需要重新啟動。
- 一次支援一個分頁。若擷取失敗，確認其他擴充功能沒有在擷取同一分頁。長時間全靜音會停止。長直播遇到 Gemini 換線時會自動重連，保留最多約兩秒待送音訊，仍可能漏字或短暫失去上下文。

## 隱私與用量

金鑰存在這個 Chrome 使用者設定檔中，使用擴充功能私有的 IndexedDB，沒有另行加密，不同步至其他電腦。金鑰不會放進小卡、YouTube 網頁、WebSocket 網址或字幕訊息。每次連線都會向 Google 申請限用一次的[短效權杖](https://aistudio.google.com/docs/live-api/ephemeral-tokens)。舊版 DGX 上的設定沒有自動下載或刪除。移除本機金鑰不會撤銷 Google 專案的金鑰。

播放器直接啟動即時模式時會傳送影片音軌，工具列或延遲模式會傳送分頁混音。兩者都可能含廣告和背景音樂，並會將詞庫一併送往 Google。聽幕不擷取麥克風、不寫入音訊或字幕檔。用量、費用和資料用途依 [Google 專案方案](https://aistudio.google.com/docs/pricing#gemini-4-live-translate) 而定。停止觀看請按「停止字幕」。

## 驗證範圍

在此目錄執行 `node --test tests/*.cjs`。測試涵蓋字級、權限、設定請求、音訊封包、字串拼接、定稿保留和錯誤處理。

0.5.1 以獨立 Chromium 的未封裝外掛和韓語回放測試。測試用模擬翻譯事件，不會將素材送往 Gemini。詳見 [Phase 4 測試](Phase4.md)。

原音語言自動辨識。「翻譯語言」中的全部語言依 [Google 官方清單](https://aistudio.google.com/docs/live-api/live-translate#supported-languages) 的 BCP-47 代碼排序，以各語言本名顯示。切換後請停止再啟動字幕。
