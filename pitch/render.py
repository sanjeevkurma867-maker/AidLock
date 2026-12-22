"""Build a captioned H.264 walkthrough using data from node check-demo.mjs --pitch-data."""
from pathlib import Path
from functools import lru_cache
import json, subprocess, tempfile, sys
from PIL import Image, ImageDraw, ImageFont
from imageio_ffmpeg import get_ffmpeg_exe

root=Path(__file__).resolve().parents[1]
out=root/'pitch-output'
runs=json.loads((out/'runs.json').read_text())
scenes=json.loads((root/'pitch/scenes.json').read_text())
assert len(scenes)==18
W,H=1920,1080
ink='#102F39'
muted='#48636C'
teal='#087066'
mint='#83E3C6'
white='#FFFFFF'
paper='#F3F7F6'
tones=['#80C9FA','#FFD27C','#78E4BD','#BEB2FF']
names=['Available','Reserved','NGO paid','Refunded']

@lru_cache(None)
def font(size,weight):
    path='Menlo' if weight==9 else 'Avenir Next'
    return ImageFont.truetype('/System/Library/Fonts/'+path+'.ttc',size,index=0 if weight==9 else weight)

def text(x,y,value,size,color=ink,weight=5,width=1680):
    value=str(value)
    while draw.textlength(value,font=font(size,weight))>width and size>22:
        size-=1
    if draw.textlength(value,font=font(size,weight))>width:
        raise ValueError(value)
    draw.text((x,y),value,fill=color,font=font(size,weight),anchor='lt')

def box(x,y,w,h,color,r=24):
    draw.rounded_rectangle((x,y,x+w,y+h),radius=r,fill=color)

def short(s):
    return s[:12]+'…'+s[-9:]

def logo():
    draw.polygon([(111,49),(143,60),(140,93),(111,120),(82,93),(79,60)],fill=teal)
    draw.line([(96,87),(111,72),(127,87)],fill=white,width=7)
    text(163,61,'AidLock',47,ink,0)
    text(1268,76,'LOCAL EVM     /     RECORDED DATA     /     TEST WEI',24,muted,2,565)
    box(80,148,1760,3,'#CFDEDA',0)

def ledger(which,n,x,w):
    run=runs[which]
    point=run['timeline'][n]
    values=list(map(int,point['values']))
    assert sum(values)==100
    tx=next(t for t in run['actions'] if t['block']==point['block'])
    assert tx['ok']==point['ok']
    box(x,367,w,462,ink,32)
    label=['RUN A    /    DELIVERY CONFIRMED','RUN B    /    DISPUTE UNRESOLVED'][which]
    text(x+48,412,label,25,mint,0,w-295)
    text(x+w-212,412,'BLOCK  '+str(point['block']),25,white,9,180)
    text(x+46,476,str(sum(values[:2]))+' in escrow',66,white,2)
    pos=x+48
    for amount,tone in zip(values,tones):
        length=int((w-96)*amount/100)
        if length:
            box(pos,587,length-3,20,tone,6)
            pos+=length
    for j,(name,val) in enumerate(zip(names,values)):
        left=x+48+(w-88)*j//4
        text(left,644,name,28,tones[j],2)
        text(left,693,val,43,white,0)
    text(x+48,774,short(tx['hash']),24,'#BFDBD9',9)
    if w>1000:
        text(x+700,774,point['title'],28,white,2,700)
    text(x+w-211,774,'CONFIRMED' if tx['ok'] else 'REVERTED',23,mint if tx['ok'] else tones[1],0)

def rowset(rows):
    for j,(a,b,c) in enumerate(rows):
        y=370+j*155
        box(80,y,1760,135,ink if j==2 else white)
        fg=white if j==2 else ink
        text(121,y+47,a,34,mint if j==2 else teal,0,415)
        text(559,y+45,b,40,fg,2,765)
        text(1356,y+51,c,27,fg if j==2 else muted,9,438)

def txlabel(key,ok=True):
    t=next(v for v in runs[0]['actions'] if v['action']==key and v['ok']==ok)
    return 'Block '+str(t['block'])+'   '+t['hash'][:12]+'…'

def detail(key):
    if key[0] in 'ab' and key[1:].isdigit():
        ledger(int(key[0]=='b'),int(key[1:]),80,1760)
    elif key.startswith('both'):
        n=int(key[-1])
        ledger(0,min(n,5),80,865)
        ledger(1,n,975,865)
    elif key in ('opening','voucher','closing'):
        box(80,370,797,452,teal,36)
        text(137,430,'FLOOD RELIEF     /     FOOD KIT',29,mint,0)
        text(124,510,'V07',155,white,0)
        text(137,731,'1 kit    /    10 test wei',39,white,2)
        for k in range(16):
            box(754,390+26*k,4,13,mint,1)
        for k in range(13):
            box(796+4*k,525,1+k%3,138,white,0)
        copy={
          'opening':['Two centres','One shared voucher','Who should receive the funds?'],
          'voucher':['1 valid claim','2 reviewer approvals','1 delivery confirmation'],
          'closing':['10 paid with confirmation','0 paid without it','Both runs ended with zero held']
        }
        for j,item in enumerate(copy[key]):
            box(924,370+155*j,916,140,white)
            text(962,414+155*j,'0'+str(j+1),33,teal,0)
            text(1056,416+155*j,item,41,ink,2,742)
    elif key=='permission':
        rowset([('ISSUER','Protect voucher V07',txlabel('Issue to holder')),('RECIPIENT','Allow NGO A',txlabel('Allow A')),('RECIPIENT','Allow NGO B',txlabel('Allow B'))])
    elif key=='seal':
        import hashlib
        def digest(n):
            return '0x'+hashlib.sha256(f'AidLock | Flood relief | V07 | kits={n}'.encode()).hexdigest()
        assert digest(1)==runs[0]['receipt']
        rowset([('ORIGINAL','1 kit · V07',short(digest(1))),('ALTERED COPY','2 kits · V07',short(digest(2))),('SHA-256','Receipt mismatch',txlabel('Seal A'))])
    elif key=='votes':
        rowset([('REVIEWER 01','Approved',txlabel('Wallet review A · R1')),('REVIEWER 02','Approved',txlabel('Wallet review A · R2')),('SEALED RECEIPT','Same batch · 10 test wei',short(runs[0]['receipt']))])
    elif key=='dispute':
        rowset([('BENEFICIARY','Delivery disputed',txlabel('Dispute delivery')),('NGO A','Withdrawal attempted',txlabel('Pay A',False)),('RESULT','Transaction reverted','10 still reserved')])
    elif key=='verify':
        paid=next(t for t in runs[0]['transfers'] if t['kind']=='Paid')
        assert paid['amountWei']=='10'
        rowset([('ON CHAIN','10 test wei paid',short(paid['transaction'])),('ALTERED REPORT','11 test wei claimed','Difference +1'),('VERIFIER','Report rejected','Original unchanged')])
    else:
        raise ValueError(key)

def stamp(seconds):
    ms=int(seconds*1000)
    return f'00:{ms//60000:02d}:{ms//1000%60:02d},{ms%1000:03d}'

def caption(s):
    lines=['']
    for word in s.split():
        part=(lines[-1]+' '+word).strip()
        if draw.textlength(part,font=font(39,5))>1660:
            lines.append(word)
        else:
            lines[-1]=part
    assert len(lines)<=2,lines
    for n,line in enumerate(lines):
        draw.text((960,958+(n-(len(lines)-1)/2)*54),line,fill=white,font=font(39,5),anchor='mm')

with tempfile.TemporaryDirectory() as tmp:
    subtitles=[]
    for i,(topic,title,key,*words) in enumerate(scenes):
        assert len(words)==2
        im=Image.new('RGB',(W,H),paper)
        draw=ImageDraw.Draw(im)
        logo()
        text(82,197,topic,28,teal,0)
        text(1650,196,f'{i+1:02d}  /  18',28,muted,9)
        text(78,253,title,70,ink,0,1750)
        detail(key)
        box(0,870,W,210,ink,0)
        for j,phrase in enumerate(words):
            frame=i*2+j
            box(0,870,W,210,ink,0)
            caption(phrase)
            box(0,1068,int(W*(frame+1)/36),12,mint,0)
            im.save(Path(tmp)/f'{frame:02d}.png')
            subtitles.append(f'{frame+1}\n{stamp(frame*7.5)} --> {stamp((frame+1)*7.5)}\n{phrase}\n')
    (out/'AidLock.srt').write_text('\n'.join(subtitles))
    ff=get_ffmpeg_exe()
    movie=out/'AidLock-draft.mp4'
    subprocess.run([ff,'-v','error','-y','-framerate','2/15','-i',tmp+'/%02d.png',
        '-vf','fps=24','-pix_fmt','yuv420p','-c:v','libx264','-threads','4','-preset','veryfast',
        '-crf','16','-movflags','+faststart',str(movie)],check=True)
    print(movie)
    if len(sys.argv)>1:
        subprocess.run([ff,'-v','error','-y','-i',str(movie),'-i',sys.argv[1],
            '-map','0:v','-map','1:a:0','-c:v','copy','-c:a','aac','-af','apad',
            '-shortest','-movflags','+faststart',str(out/'AidLock-narrated.mp4')],check=True)
