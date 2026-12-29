# Speaker Lab

獨立的 Windows CPU 實驗。使用 [SpeechBrain ECAPA-TDNN](https://huggingface.co/speechbrain/spkrec-ecapa-voxceleb) 的特徵網路與前處理，固定權重，依每人各段 L2 正規化向量的平均值建立參考向量。沒有更新神經網路權重，也沒有更改 Tingmu 擴充功能。

## Windows PowerShell

已安裝時直接跳到音檔準備。新機需先安裝 uv，在 speaker-lab 內執行：

~~~powershell
uv venv --python 3.11
uv pip install torch==2.7.1+cpu torchaudio==2.7.1+cpu --index-url https://download.pytorch.org/whl/cpu
uv pip install -r requirements.txt
.\.venv\Scripts\python.exe lab.py init
~~~

首次 init 會抓取指定版本的 embedding_model.ckpt 並驗證 SHA256。其後使用本機檔案。套件內含 FFmpeg，不需要另裝。local/ 全部排除於 Git，請將私人素材和輸出留在此處。

## 準備音檔

只使用有權處理的素材。每人先準備 5 分鐘清晰談話作參考，另選不同場次約 1 分鐘作盲測。程式沒有固定分鐘數要求。每個檔案只放同一個人，排除其他人插話、唱歌、配樂和明顯回音。可以放多檔，建議以場次命名。保留自然停頓即可。

- local/train/{Lily,Haewon,Sullyoon,BAE,Jiwoo,Kyujin}/ 每人至少一檔
- local/test/ 下有相同六個目錄，另有 Unknown/ 可放其他人的單人說話音檔測試誤認
- 支援 WAV、MP3、M4A、FLAC、OGG、Opus、AAC、WebM、MP4、MKV。自動轉成 16 kHz 單聲道，WebRTC VAD 移除非語音幀，依序累積成 5 秒片段，尾段不足 1 秒捨棄。VAD 無法分離不同人或消除背景音樂。
- 不要將同一場直播切開分到兩組。程式僅能檢出位元完全相同的重複檔案。

~~~powershell
.\.venv\Scripts\python.exe lab.py enroll
.\.venv\Scripts\python.exe lab.py evaluate
.\.venv\Scripts\python.exe lab.py identify "local\test\Lily\直播B.m4a"
~~~

enroll 重新建立 local/profiles.npz。變更訓練素材後重跑。identify 按整檔平均特徵輸出一個名字和六個餘弦相似度，不適用多人對話。evaluate 則逐段評分，在 local/report.json 列出混淆矩陣（列為真實、欄為預測）、缺少的類別和整體片段正確率。長音檔對正確率影響較大。

最高分低於 0.40 或前兩名相差不到 0.08 時回傳 Unknown。這些是未校準的起始值，相似度不是機率。可在 identify 或 evaluate 加上 --minimum 0.45 --margin 0.10。調整時另留一批未看過的錄音做最終測試。

## 自測

~~~powershell
.\.venv\Scripts\python.exe -m unittest -v
~~~

整合測試使用模型庫提供的範例，首次執行會下載。臨時資料夾內以合成變速資料測試流程，不代表真人辨識率。

## YouTube 語者標註

在 chrome://extensions 開啟開發人員模式，按「載入未封裝項目」，選擇 speaker-lab/annotator。開啟 www.youtube.com/watch?v=... 的回放，點「聽幕 · 語者標註」擴充功能圖示。再次點擊可收起。無須啟動字幕翻譯或提供 API 金鑰。

1 Lily、2 Haewon、3 Sullyoon、4 BAE、5 Jiwoo、6 Kyujin、7 Unknown、8 Overlap。面板開啟期間這些數字鍵取代 YouTube 跳轉快捷鍵。輸入文字時不攔截。

- 按住標記。按下開始，放開結束。跳轉會取消目前片段。
- 點按換人。按 2 開始 Haewon，按 1 同時結束上一段並開始 Lily，再按 1 結束。長停頓請自行結束。
- 逐段審核。匯入候選 JSON，按「播放待審」。聽出是誰就按數字，自動播放下一段。R 重播，X 丟棄。片段內換人時先暫停再按該列「切」，兩段都會變成待審。「修」可直接輸入起訖秒數。

標記按影片 ID 暫存在 Chrome 本機。請勿同時開多個分頁編輯同一部影片。定期匯出備份，匯入會取代目前清單。JSON 的 segments 使用 start_ms、end_ms 和 speaker，時間以播放器的影片起點為零。null 表示未確認，Unknown 是已確認的其他人。直播回放若有剪輯或時間軸移動，請重新核對。工具不錄音、不下載影片，也不會自動把 JSON 加入訓練集。

### 自動提議說話時間

在 speaker-lab 目錄對有權使用、與回放時間軸相同的本機影音檔執行（把 abcdefghijk 換成網址 v 參數的 11 位 ID）：

~~~powershell
.\.venv\Scripts\python.exe propose.py "local\replay.m4a" abcdefghijk
~~~

將 local/abcdefghijk.vad.json 匯入面板。若檔案從影片第 90 秒開始，附加 --offset-ms 90000。WebRTC VAD 每 20 ms 判斷，連續 400 ms 非語音時分段，略過不足 300 ms 的語音，每段上限 10 秒。音樂或笑聲也可能觸發。VAD 無法判斷人名。

面板測試請從專案根目錄執行 uv run --with playwright python speaker-lab/check_panel.py，需安裝 Playwright Chromium。測試用暫時的擴充功能權限在模擬播放頁注入面板。

## 離線標註桌面版（Windows）

雙擊 Start-Labeler.cmd。需要上述本機 Python 環境和 Windows 內建音訊輸出，不需要 YouTube、網址、瀏覽器或模型權重。開啟時會自動建立資料夾。

1. 按「錄音資料夾」。單人檔案放入 local/replays/Lily 等六個成員資料夾，多人放入 local/replays/Mixed。用最靠近檔案的父目錄名稱預填成員，不認得就留白。若要保留獨立測試場次，可手動建立 local/replays/test/Lily 或 local/replays/test/Mixed。
2. 按「重新掃描」，選擇錄音並按「分析／繼續」。每次處理一份。WebRTC VAD 以 20 ms 為單位，停頓 400 ms 分段，忽略不足 300 ms 的語音，最長 10 秒。單人錄音立即依資料夾預填並分類，建議抽查，X 可排除音樂或雜音。
3. 多人錄音按空白鍵播放或暫停，R 重播，N 跳到待審。按 1 Lily、2 Haewon、3 Sullyoon、4 BAE、5 Jiwoo、6 Kyujin、7 Unknown、8 Overlap，X 略過。每次操作存檔並播放下一個待審片段。點一列可回聽並改標。拖動游標後按 S 可切成兩段重新標，Z 復原本次操作。
4. 「查看 JSON」開啟 local/annotations/錄音識別碼/segments.json 所在資料夾。時間單位為毫秒，wav 是相對於 local 的路徑。未標記或 Skip 不產生分類檔。成員片段輸出到 local/train/成員/vad_識別碼/（或 test），無須再執行匯出。有效語音不足 1 秒存入 local/excluded/short，Unknown、Overlap 存入 local/excluded/other。
5. 原始錄音保留。分析後請保持原路徑，避免多個視窗同時修改同一份錄音。更改標註會同步替換工具產生的分類檔，請勿自行修改 vad_ 子目錄。每小時原音約需 115 MB PCM 快取，另加分類 WAV 的容量。訓練前確認各成員均有可用片段，勿再將同一場原檔加入 train 或 test。
