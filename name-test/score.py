import hashlib, json, sys
from pathlib import Path
from run import probe, prompt

rows = [json.loads(line) for line in Path(sys.argv[1]).read_text(encoding='utf8').splitlines()]
digest = hashlib.sha256(probe.sample(['names'])[1]).hexdigest()
groups = ['D2','F'] if any(r['group']=='F' for r in rows) else list('ABCDE')
assert len(rows)==3*len(groups)
assert all(row['sha256']==digest and row['prompt']==prompt(row['group']) for row in rows)
print('Group Jiwoo Haewon Lily Kyujin Pikachu ChinesePikachu Erase')
for group in groups:
    trials = [r for r in rows if r['group']==group]
    assert sorted(t['trial'] for t in trials)==[1,2,3]
    texts = [t['text'] for t in trials]
    print(group, *[sum(s.count(word) for s in texts) for word in
                   ['Jiwoo','Haewon','Lily','Kyujin','Pikachu','皮卡丘','擦']])
    for text in texts:
        print(' ',text)
