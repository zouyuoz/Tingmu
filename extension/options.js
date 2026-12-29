const $ = id => document.getElementById(id);
const stop = () => chrome.runtime.sendMessage({target:'worker', cmd:'stop'});
function feedback(text, error = false) {
  $('message').classList.toggle('error', error);
  $('message').textContent = text;
}
function busy(value) {
  for (const id of ['key','save','remove']) $(id).disabled = value;
}
function display(saved) {
  $('badge').classList.toggle('ready', saved);
  $('badge').textContent = saved ? '已設定' : '尚未設定';
  $('key').placeholder = saved ? '需要更換時，貼上新金鑰' : '貼上 API 金鑰';
  $('remove').hidden = !saved;
  $('save').textContent = saved ? '驗證並更新' : '驗證並儲存';
}
const storageError = '無法存取本機設定，請重新載入聽幕。';
document.querySelector('form').onsubmit = async e => {
  e.preventDefault();
  const key = $('key').value.trim();
  $('key').value = '';
  if (!/^[!-~]{16,512}$/.test(key)) return feedback('請確認貼上的是完整的 API 金鑰。', true);
  busy(true);
  feedback('正在向 Google 驗證翻譯連線…');
  try {
    await gemini.verify(key);
    await stop();
    await keyStore.save(key);
    display(true);
    feedback('連線成功。回到 YouTube，點聽幕的「啟動字幕」即可。');
  } catch (code) {
    feedback((gemini.messages[code] || storageError) + ' 原設定未變更。', true);
  } finally { busy(false); }
};
$('remove').onclick = async () => {
  if (!confirm('要停止字幕並從這個 Chrome 使用者設定檔移除金鑰嗎？')) return;
  busy(true);
  try {
    await stop();
    await keyStore.remove();
    $('key').value = '';
    display(false);
    feedback('已移除本機金鑰。');
  } catch { feedback(storageError, true); }
  finally { busy(false); }
};
keyStore.exists().then(saved => {
  display(saved);
  $('help').open = !saved;
  busy(false);
}).catch(() => feedback(storageError, true));
