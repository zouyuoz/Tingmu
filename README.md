# 聽幕 0.6.4 · YouTube 即時翻譯字幕

聽幕在 Chrome 擷取目前選定的 YouTube 分頁音訊，直接連接 Gemini 4 Live Translate。影片保留原音，畫面顯示選定語言的字幕。無需 DGX、SSH、Start.cmd 或本機推論程式。

從 GitHub 下載時，請安裝 Git LFS 後使用 git clone，並在專案目錄執行 git lfs pull 取得語者模型。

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

每秒與階段切換時記一筆。time 是 Unix 毫秒，elapsedMs 從每次開啟語者辨識起算。stage 依序為 worker、adapter、load、warmup、ready。clockErrorMs 為最近一包抵達時間與估計音訊末端的差值，resultAgeMs 為最近一幀語者結果距現在的毫秒數（含收音、前瞻和運算）。stepMs 是該區間各步往返耗時，含排程與資料處理，並非 GPU 使用率。busyMs 是當前步等待時間，bufferedMs 是暫存音訊長度，droppedMs 是跳過量。inputMs 和 nonzeroMs 分別統計收到的音訊及含非零樣本的封包長度。voicedSteps 是有機率達 0.6 的步數。cues、immediate、repainted、expiredWhite 分別統計新字幕、首次配色、補色與超過 650 ms 仍為白色的字幕。白字也可能是重疊或信心不足。error 僅保留錯誤分類。

## 語者辨識 Beta

小卡的「語者辨識 Beta」預設關閉，翻譯時只顯示白字，不載入 Nemotron 或使用語者 WebGPU。延遲模式另用 CPU 版 Silero。開啟後會記住偏好。字幕啟動期間可以隨時切換，關閉即恢復白字、終止模型工作執行緒，Gemini 連線會維持。

開啟分色時 Gemini 先出字幕，Chrome 在背景載入本機 Nemotron 3 Diarization（WebGPU 640 ms）。暖機時暫存最近約 1.5 秒加上設定延遲的分頁原音，準備好即開始分色。分色不需要額外網路服務或金鑰。停止字幕也會終止模型工作執行緒。

每個語者通道自動分配一色，最多八色。遇到多人重疊、線索不足、GPU 不可用時顯示白字。跳轉會重設語者順序。Gemini 沒有提供可靠的原音逐字時間，聽幕用首字到達時間和附近的語音起點估計來源，快速插話或翻譯延遲不穩時仍可能分錯。延遲模式在字幕送出前，使用預估開口後 450 ms 的語者活動投票。只在首次送出後 650 ms 內嘗試補色，不更動原本的文字或閱讀時間。

## 從舊版更新

1. 停止字幕，在 `chrome://extensions/` 找到「聽幕」，按重新載入，確認版本為 0.6.4。重新整理已開啟的 YouTube 分頁。已有金鑰可直接啟動，不用重新設定。
2. 重新整理已開啟的 YouTube 分頁。第一次點工具列的聽幕，按「開始設定」。
3. 在獨立設定頁貼入自己的 Gemini API 金鑰，按「驗證並儲存」。可使用原金鑰或從 [Google AI Studio](https://aistudio.google.com/api-keys) 建立一把。驗證僅測試連線，不傳音訊或自訂詞庫。失敗時原設定不變。
4. 看到「連線成功」即可回到 YouTube 影片或直播，點聽幕，再按「啟動字幕」。之後只需這一步。若要更換或移除金鑰，右鍵點聽幕圖示，選「選項」。

若第一次安裝，請在 `chrome://extensions/` 啟用開發人員模式，按「載入未封裝項目」選 **extension** 資料夾，釘選聽幕，接著從第 2 步開始。請保留整個目錄，包含 diar 內的模型與 ONNX Runtime Web 1.31.1。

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

- 字級滑桿從 25% 到 200%，每格 25%。字幕和預覽以所選比例的平方根縮放，100% 為正常大小，25% 為半高，200% 約為 1.414 倍。
- 背景不透明度為 0%、25%、50%、75%、100%。字重從 300 到 900，每格 100，舊版粗體開啟對應 700、關閉對應 400。字體優先使用系統的 Noto Sans TC，缺少對應字型時，相鄰字重可能看起來相同。以上設定即時生效。
- 成員名稱用逗號或換行分人。同一人的別名用 / 連接，例如 Alex, Jamie / Jay / J。聽幕會請模型把 Jay、J 都顯示為 Jamie。只有單一名字也能用，不必填團名。
- 自訂翻譯每行一組，如 `해원 = 海嫄`，最多 40 組，每側最多 40 字。啟動字幕時套用，同一段觀看期間修改詞庫須先停止再啟動。詞庫會提供給模型參考，不保證每次都使用指定譯名。
- 播放器控制列出現時字幕會往上移。一般影片和直播都用即時音訊，不預譯轉錄稿。跳轉會清掉舊字並重新連線。換影片、重新整理或關閉分頁後需要重新啟動。
- 一次支援一個分頁。若擷取失敗，確認其他擴充功能沒有在擷取同一分頁。長時間全靜音會停止。長直播遇到 Gemini 換線時會自動重連，保留最多約兩秒待送音訊，仍可能漏字或短暫失去上下文。

## 隱私與用量

金鑰存在這個 Chrome 使用者設定檔中，使用擴充功能私有的 IndexedDB，沒有另行加密，不同步至其他電腦。金鑰不會放進小卡、YouTube 網頁、WebSocket 網址或字幕訊息。每次連線都會向 Google 申請限用一次的[短效權杖](https://aistudio.google.com/docs/live-api/ephemeral-tokens)。舊版 DGX 上的設定沒有自動下載或刪除。移除本機金鑰不會撤銷 Google 專案的金鑰。

啟動後，本分頁的混音（含廣告、背景音樂）和詞庫送往 Google。聽幕不擷取麥克風、不寫入音訊或字幕檔。用量、費用和資料用途依 [Google 專案方案](https://aistudio.google.com/docs/pricing#gemini-4-live-translate) 而定。停止觀看請按「停止字幕」。

## 驗證範圍

在此目錄執行 `node --test tests/*.cjs`。測試涵蓋字級、權限、設定請求、音訊封包、字串拼接、定稿保留和錯誤處理。

0.5.1 以獨立 Chromium 的未封裝外掛和韓語回放測試。測試用模擬翻譯事件，不會將素材送往 Gemini。詳見 [Phase 4 測試](Phase4.md)。

原音語言自動辨識。「翻譯語言」中的全部語言依 [Google 官方清單](https://aistudio.google.com/docs/live-api/live-translate#supported-languages) 的 BCP-47 代碼排序，以各語言本名顯示。切換後請停止再啟動字幕。
