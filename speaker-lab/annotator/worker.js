chrome.action.onClicked.addListener(tab => {
  if (tab.url?.startsWith("https://www.youtube.com/")) {
    chrome.scripting.executeScript({target:{tabId:tab.id}, files:["panel.js"]});
  }
});
