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
