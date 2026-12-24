# Intel AI Boost 跑 Nemotron 3 Diarization

本次實驗用聽幕現有的 Nemotron ONNX 權重，沒有改動擴充功能。測試結果在 [comparison.csv](comparison.csv)。[分享與整合提案](../SHARING.md) 說明未來如何在使用者開啟分色時自動啟動原生程式。

**建議在這台筆電優先試用 640 ms NPU，公開版繼續保留 WebGPU。** 兩種 NPU 設定在一倍速測試都沒有逾時，640 ms 的幀延遲 P95 較低。相同的語者投票不代表相同的機率。等待功率跨組相差 19.37 W，部分等待讀值甚至高於回放，不能據此宣稱某個引擎一定省電。若要決定省電預設，建議固定電源模式、螢幕與其他分頁，交錯順序重複測量並記錄回放前後的基線。

## 為何需要轉換

測試機為 Windows，Intel Arc 140V 與 Intel AI Boost，NPU 驅動 32.0.100.4514。OpenVINO 2026.5.1 偵測到 CPU、GPU、NPU。直接編譯兩個輸入長度均可變的 ONNX 時，驅動編譯器在 Concat 推導長度失敗並終止測試程序。固定輸入長度後可編譯。參考 [OpenVINO NPU 的形狀限制與快取](https://docs.openvino.ai/2025/openvino-workflow/running-inference/inference-devices-and-modes/npu-device.html)。

[bench.py](bench.py) 將歷史向量左補至 528 組，當前視窗右補至 8 或 13 組。31 層注意力均在 Softmax 前遮住無效位置，時序卷積前再把無效位置歸零，以免污染相鄰有效幀。只取有效輸出。模型 SHA-256 與擴充功能檔案相同，沒有重新訓練或量化。OpenVINO 使用 NPU 預設精度，未宣稱全圖 FP32。執行裝置確認為 NPU.0，無 AUTO 或 HETERO。PCM 特徵、快取壓縮和投票仍由 CPU 處理。

首次完整建立與編譯含載入和請求建立，640 ms 約 25.95 秒，1040 ms 約 31.41 秒。多次測量可能受驅動快取影響。正式整合應保留白字先行、進度提示、裝置專屬快取與失敗後的白字回退。不要讓翻譯等待 NPU。

## 長音訊吞吐量

將同一份 72 秒 ko6 音訊連續播放四次，不清空語者快取。無等待，計入前處理、推論和快取，排除編譯。WebGPU 和 OpenVINO GPU 採前兩階段保存的結果，NPU 為這次新增。同一台電腦，不同測試日期。P95 不含尾窗。

| 引擎 | 模式 | 處理 288 秒 | 即時倍速 | 單步 P95 | 超過步距 |
|---|---:|---:|---:|---:|---:|
| Chrome WebGPU | 640 | 138.23 s | 2.08× | 290 ms | 3/599 |
| OpenVINO GPU | 640 | 36.54 s | 7.88× | 78 ms | 0/599 |
| OpenVINO NPU | 640 | 38.43 s | 7.49× | 98 ms | 0/599 |
| Chrome WebGPU | 1040 | 92.20 s | 3.12× | 301 ms | 0/399 |
| OpenVINO GPU | 1040 | 27.56 s | 10.45× | 92 ms | 0/399 |
| OpenVINO NPU | 1040 | 25.85 s | 11.14× | 95 ms | 0/399 |

## 語者判定

[Zeroth 韓語語料](https://www.openslr.org/40/) 同一批音檔的 [SHA-256](audio.sha256) 已核對。每段 3.5 秒語音加 0.5 秒靜音。逐段取活動最多的通道，每份音檔以 Hungarian 一對一配對語者。三個引擎與原 DGX FP32 基準在以下每段選擇相同。

| 模式 | A→B→A | 6 人 | 8 人 | 合計 |
|---|---:|---:|---:|---:|
| 640 ms | 3/3 | 14/18 | 16/24 | 33/45 |
| 1040 ms | 3/3 | 15/18 | 16/24 | 34/45 |

這是剪接語音，無重疊標註，未測 DER、身分識別或 Gemini 字幕配對。1040 ms 僅多對一段，不能推廣到所有節目。288 秒長測中，對比 DGX 每 10 ms、每通道的 0.5 閾值判定，NPU 在 640 和 1040 ms 分別有 447 和 552 個差異，各有 230,400 個判定。兩個 GPU 基準在這項比較為 0。長時間語者快取可能放大數值差異，應另做長直播驗收。

## 一倍速回放與封裝功耗

本次依序跑六組，各一次。[六份測量摘要](measurements) 包含原始時長、能量和延遲統計。Chrome 159.0.8154.113，ONNX Runtime Web 1.31.1，實際使用 Intel xe-2lpg 介面。每組取同一段 ko6 的 2,250 包 PCM16，在每 32 ms 可取得下一包 512 個樣本的條件下，等視窗完整才送出。各引擎先跑五步暖機，清空串流狀態。單步回傳 P95 從最後一包預定時間算，含排程、積壓和推論，排除首尾。幀延遲 P95 從每個 10 ms 原音幀起點算至機率可用，含收音與前瞻，排除尾窗。兩種模式步距為 480 和 720 ms。這些時間不包含 Gemini。

| 模式 | 引擎 | 單步 P95 | 幀延遲 P95 | 超過步距 | 前測等待 | 回放封裝功率 | 封裝能量 |
|---|---|---:|---:|---:|---:|---:|---:|
| 640 | WebGPU | 928 ms | 1420 ms | 34/148 | 25.52 W | 23.32 W | 1687 J |
| 640 | OpenVINO GPU | 278 ms | 819 ms | 0/148 | 21.26 W | 21.18 W | 1526 J |
| 640 | OpenVINO NPU | 136 ms | 761 ms | 0/148 | 15.77 W | 17.19 W | 1239 J |
| 1040 | WebGPU | 582 ms | 1422 ms | 2/98 | 6.15 W | 9.75 W | 705 J |
| 1040 | OpenVINO GPU | 322 ms | 1188 ms | 0/98 | 9.65 W | 20.27 W | 1463 J |
| 1040 | OpenVINO NPU | 169 ms | 1145 ms | 0/98 | 18.35 W | 18.93 W | 1365 J |

使用 Windows PDH 的 Energy Meter / RAPL_Package0_PKG 累計能量，依 [Microsoft EMI](https://learn.microsoft.com/en-us/windows-hardware/drivers/powermeter/energy-meter-interface) 的 pWh 單位，差值乘 3.6 × 10⁻⁹ 換焦耳，除以實測秒數換瓦。另一次同步讀數計算為 12.321 W，與 Power 計數器 12.325 W 相符。測試機插電，電池放電率為零。這是處理器封裝讀數，無法分離 NPU、GPU 或 CPU，亦非整機插座功耗。每次回放前記錄 10 秒等待狀態，背景工作會波動。不要把兩列相減當作引擎本身耗電或電池續航增益。未同時播放 YouTube 或執行 Gemini，未計首次編譯。

## 開發者重跑

在專案根目錄使用含 OpenVINO、NumPy、SciPy、Playwright 的 Python，Chrome 已安裝。透過 Git LFS 取得模型。TINGMU_WAV_DIR 指向放有 aba.wav、ko6.wav、ko8.wav 的資料夾，需 16 kHz、16-bit、單聲道 PCM。語音、逐幀快取與 DGX 歷史結果未納入 Git。只有 Windows 且提供上述計數器的機器可跑功耗腳本。WebGPU 此測試限定 Intel 介面，避免意外使用其他 GPU。

```powershell
python npu-lab/bench.py
foreach ($mode in 640,1040) {
    python npu-lab/power.py GPU $mode
    python npu-lab/power.py NPU $mode
    python npu-lab/web.py $mode
}
```

結果存至 .test-output/npu，同名會覆寫。[compare.py](compare.py) 是原工作區的彙整工具，額外依賴 phase1/results、phase2/results、phase3/results 的對照檔。沒有這些資料時可直接查看上述腳本的耗時和功耗檔案。使用自備音檔時請勿沿用原語者標註。
