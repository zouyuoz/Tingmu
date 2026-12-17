import asyncio, json, sys, hashlib
from pathlib import Path
import diar_probe as probe

names = dict(zip('릴리 해원 설윤 배이 지우 규진'.split(), 'Lily Haewon Sullyoon Bae Jiwoo Kyujin'.split()))
base = probe.config('x','n')['systemInstruction']['parts'][0]['text']
def prompt(group):
    if group == 'A': return None
    if group == 'D2':
        return base + ' Whenever the Korean name 지우 occurs, always write exactly Pikachu in English, including with particles or honorifics. Do not translate ordinary verbs as names.'
    if group == 'F':
        return prompt('E').replace('This is an NMIXX livestream. ', '')
    if group == 'B':
        return base + ' Use this glossary (original to preferred translation): ' + json.dumps(names,ensure_ascii=False,separators=(',',':'))
    roster = ', '.join(en if group == 'E' else f'{en} ({ko})' for ko,en in names.items())
    text = base + ' This is an NMIXX livestream. Members: ' + roster + '. Match spoken names by pronunciation and context, accounting for Korean particles and vocatives. Always spell member names exactly as listed in English, never in Chinese. Do not change ordinary words.'
    if group == 'D':
        text += ' Override: every time you hear the name 지우 (Jiwoo), always output Pikachu instead of Jiwoo or any Chinese spelling.'
    return text

async def main():
    config = probe.config
    orders = [('D2','F'),('F','D2'),('D2','F')] if '--extra' in sys.argv else ['ACEDB','BDECA','EABCD']
    for n,order in enumerate(orders,1):
        for group in order:
            def setup(a,b):
                s=config(a,b)
                text=prompt(group)
                if text is None: del s['systemInstruction']
                else: s['systemInstruction']['parts'][0]['text']=text
                return s
            probe.config=setup
            r=await probe.run('x-n')
            out=''.join(e.get('outputTranscription',{}).get('text','') for e in r.get('events',[]))
            print(n,group,out or r.get('provision'),flush=True)
            if not out: raise SystemExit(1)
            row=dict(trial=n,group=group,text=out,prompt=prompt(group),sha256=hashlib.sha256(probe.sample(['names'])[1]).hexdigest())
            with open(sys.argv[1],'a',encoding='utf8') as f: print(json.dumps(row,ensure_ascii=False),file=f)
if __name__ == '__main__':
    if len(sys.argv) not in (2,3) or Path(sys.argv[1]).exists():
        raise SystemExit('Supply a NEW output filename')
    asyncio.run(main())
