function parseMembers(raw) {
  const seen = new Set();
  return raw.split(/[,，、\r\n]+/).map(s => s.trim()).filter(Boolean).map(entry => {
    const names = entry.split(/[/／]/).map(s => s.trim());
    for (const name of names) {
      if (!name || name.length > 40 || name.includes('<|')) throw Error('請檢查成員名稱與別名，每個限 40 字。');
      const key = name.normalize('NFKC').toLowerCase();
      if (seen.has(key)) throw Error('成員名稱或別名重複，請只填一次。');
      seen.add(key);
    }
    return names;
  });
}
function parseTerms(raw) {
  const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length > 40) throw Error('最多 40 組。');
  const pairs = lines.map((line, i) => {
    const pair = line.split(/[=＝]/).map(s => s.trim());
    if (pair.length !== 2 || pair.some(s => !s || s.length > 40 || s.includes('<|')))
      throw Error('第 ' + (i+1) + ' 行請填「原文 = 譯名」，各限 40 字。');
    return pair;
  });
  const terms = Object.fromEntries(pairs);
  if (Object.keys(terms).length !== lines.length) throw Error('原文有重複，請保留一個譯名。');
  return terms;
}
