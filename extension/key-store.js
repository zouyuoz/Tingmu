// Only extension-origin pages use this IndexedDB. No credentials in
// chrome.storage, messages, YouTube's origin, or synced preferences.
const keyStore = (() => {
  function access(mode, run) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('tingmu-local', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('settings');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('settings', mode);
        const request = run(tx.objectStore('settings'));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
        db.close();
      };
    });
  }
  return {
    exists: async () => !!await access('readonly', store => store.count('gemini')),
    read: () => access('readonly', store => store.get('gemini')),
    save: key => access('readwrite', store => store.put(key, 'gemini')),
    remove: () => access('readwrite', store => store.delete('gemini'))
  };
})();
