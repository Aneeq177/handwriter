import numpy as np, pickle, random, math, re
from PIL import Image, ImageDraw
L=pickle.load(open('lib.pkl','rb')); G=L['G']; XH_SRC=L['xh_src']; PEN_SRC=L['pen_src']
R=400.0; PT=R/72.0
class Style:
    xh=6.8          # x-height in pt
    pitch=19.0
S=Style()
def px(v): return v*PT

# ---------- class tables (target height in x-heights) ----------
XL=set('acemnorsuvwxz'); ASC={'b':1.55,'d':1.55,'f':1.6,'h':1.5,'k':1.55,'l':1.6,'t':1.35,'i':1.45}
DESC={'g':(1.7,1.0),'p':(1.6,1.05),'q':(1.8,1.0),'y':(1.7,1.0),'j':(2.0,1.7)}  # (total height, top above baseline)
CAPS=set('ABCDEFGHIJKLMNOPQRSTUVWXYZ'); DIG=set('0123456789')
def sref(): return S.xh*PT/XH_SRC

def make_glyph(key,rng,scale=1.0):
    """returns (PIL L image, top_above_px, advance_px, lsb_px)"""
    sr=sref()*scale; xh=S.xh*PT*scale
    g=G[key]; a=g['a']; h,w=a.shape
    if key in XL: s=1.0*xh/h; top=None
    elif key in ASC: s=ASC[key]*xh/h
    elif key in CAPS: s=1.7*xh/h
    elif key in DIG: s=1.55*xh/h
    elif key in DESC: s=DESC[key][0]*xh/h
    elif key in '.': s=sr*0.8
    elif key==',': s=sr*0.55
    elif key==';': s=sr*0.5
    elif key==':': s=sr*0.55
    elif key in '?!': s=1.75*xh/h
    elif key in '()[]{}': s=2.2*xh/h
    elif key=='+': s=0.9*xh/w
    elif key=='-': s=0.75*xh/w
    elif key=='times': s=0.85*xh/w
    elif key=='div': s=0.95*xh/w
    else: s=sr
    if key not in '.,;:+-' and key not in ('times','div') : s=min(max(s,0.7*sr),1.55*sr)
    s*=rng.uniform(0.96,1.04)
    im=Image.fromarray((a*255).astype('uint8')).resize((max(1,int(w*s)),max(1,int(h*s))),Image.LANCZOS)
    H=im.height
    # vertical placement: top_above = distance from baseline up to image top
    if key in DESC: top=DESC[key][1]*xh
    elif key in ',;': top=H-0.45*xh
    elif key in '()[]{}': top=H-0.55*xh
    elif key in ('+',): top=0.5*xh+H/2
    elif key=='-': top=0.45*xh+H/2
    elif key=='times': top=0.5*xh+H/2
    elif key=='div': top=0.5*xh+H/2
    else: top=H
    ang=rng.uniform(-4.5,4.5)
    if abs(ang)>0.3:
        old=im; im=old.rotate(ang,resample=Image.BICUBIC,expand=True)
        top=(top-old.height/2)+im.height/2
    adv=im.width
    return im,top,adv

# ---------- synthesized glyphs (units of x-height; y up from baseline) ----------
def synth(strokes,rng,dots=(),scale=1.0,pen=None):
    xh=S.xh*PT*scale; pen=pen or PEN_SRC*sref()*scale*0.95
    pts=[p for st in strokes for p in st]+[d[:2] for d in dots]
    xs=[p[0] for p in pts]; ys=[p[1] for p in pts]
    pad=pen*2+2
    x0=min(xs)*xh-pad; x1=max(xs)*xh+pad; y0=min(ys)*xh-pad; y1=max(ys)*xh+pad
    SS=4; W=int((x1-x0)*SS)+1; Hh=int((y1-y0)*SS)+1
    img=Image.new('L',(W,Hh),0); d=ImageDraw.Draw(img)
    def P(p): return ((p[0]*xh-x0)*SS, (y1-p[1]*xh)*SS)
    for st in strokes:
        q=[(p[0]+rng.uniform(-.03,.03),p[1]+rng.uniform(-.03,.03)) for p in st]
        # smooth via Catmull-Rom-ish subdivision
        pts2=[]
        for i in range(len(q)-1):
            p0=q[max(i-1,0)];p1=q[i];p2=q[i+1];p3=q[min(i+2,len(q)-1)]
            for t in np.linspace(0,1,12,endpoint=False):
                t2=t*t;t3=t2*t
                pts2.append(tuple(0.5*((2*p1[k])+(-p0[k]+p2[k])*t+(2*p0[k]-5*p1[k]+4*p2[k]-p3[k])*t2+(-p0[k]+3*p1[k]-3*p2[k]+p3[k])*t3) for k in (0,1)))
        pts2.append(q[-1])
        pp=[P(p) for p in pts2]
        d.line(pp,fill=255,width=int(pen*SS),joint='curve')
        r=pen*SS/2
        for e in (pp[0],pp[-1]): d.ellipse((e[0]-r,e[1]-r,e[0]+r,e[1]+r),fill=255)
    for dx,dy,dr in dots:
        c=P((dx,dy)); r=dr*xh*SS
        d.ellipse((c[0]-r,c[1]-r,c[0]+r,c[1]+r),fill=255)
    im=img.resize((W//SS,Hh//SS),Image.LANCZOS)
    top=y1  # distance from baseline to top of image
    return im,top,im.width-int(pad)  # advance trims right pad
def S_(name,rng,scale=1.0):
    if name=="'": return synth([[(0.10,1.75),(0.0,1.25)]],rng,scale=scale)
    if name=='<': return synth([[(0.7,1.0),(0.05,0.55),(0.7,0.1)]],rng,scale=scale)
    if name=='>': return synth([[(0.05,1.0),(0.7,0.55),(0.05,0.1)]],rng,scale=scale)
    if name=='=': return synth([[(0.0,0.72),(0.85,0.74)],[(0.02,0.32),(0.86,0.30)]],rng,scale=scale)
    if name=='≤': return synth([[(0.75,1.1),(0.05,0.65),(0.75,0.2)],[(0.05,-0.12),(0.75,-0.1)]],rng,scale=scale)
    if name=='≥': return synth([[(0.05,1.1),(0.75,0.65),(0.05,0.2)],[(0.05,-0.12),(0.75,-0.1)]],rng,scale=scale)
    if name=='≰': return synth([[(0.75,1.1),(0.05,0.65),(0.75,0.2)],[(0.05,-0.12),(0.75,-0.1)],[(0.55,1.25),(0.2,-0.3)]],rng,scale=scale)
    if name=='·': return synth([],rng,dots=[(0.1,0.5,0.1)],scale=scale)
    if name=='∴': return synth([],rng,dots=[(0.3,0.95,0.09),(0.05,0.35,0.09),(0.55,0.35,0.09)],scale=scale)
    if name=='∈': return synth([[(0.62,1.0),(0.2,0.9),(0.05,0.55),(0.2,0.2),(0.62,0.08)],[(0.05,0.55),(0.58,0.55)]],rng,scale=scale)
    if name=='χ': return synth([[(0.05,1.0),(0.35,0.4),(0.62,-0.45)],[(0.62,1.0),(0.3,0.3),(0.02,-0.45)]],rng,scale=scale)
    if name=='∑': return synth([[(0.85,1.55),(0.05,1.55),(0.5,0.55),(0.05,-0.3),(0.9,-0.3)],[(0.85,1.55),(0.86,1.3)]],rng,scale=scale*1.35)
    raise KeyError(name)
SYN={"'","<",">","=","≤","≥","≰","·","∴","∈","χ","∑"}

# ---------- parsing ----------
def parse(s):
    items=[];i=0
    def grab(i):
        if s[i]=='{':
            j=s.index('}',i); return s[i+1:j],j+1
        return s[i],i+1
    while i<len(s):
        c=s[i]
        if c in '_^':
            body,i=grab(i+1); lvl=-1 if c=='_' else 1
            for it in parse(body): 
                if it[0] in('g','sp'): items.append((it[0],it[1],lvl))
            continue
        if c=='@':
            body,i=grab(i+1); items.append(('below',body)); continue
        if c=='\\' and s[i+1]=='U': items.append(('us',)); i+=2; continue
        if c=='\\' and s[i+1]=='E': items.append(('ue',)); i+=2; continue
        if c==' ': items.append(('sp',' ',0)); i+=1; continue
        key={'×':'times','÷':'div'}.get(c,c)
        items.append(('g',key,0)); i+=1
    return items

def build_pieces(items,rng):
    """convert parsed items to pieces with images; returns list of pieces"""
    out=[]
    for it in items:
        if it[0]=='sp': out.append(dict(kind='sp',adv=S.xh*PT*0.85*rng.uniform(.9,1.15))); continue
        if it[0] in('us','ue'): out.append(dict(kind=it[0],adv=0)); continue
        if it[0]=='below':
            sub=[make_piece(('g',k,0),rng,0.62) for k in [x[1] for x in parse(it[1]) if x[0]=='g']]
            out.append(dict(kind='below',sub=sub,adv=0)); continue
        out.append(make_piece(it,rng))
    return out
def make_piece(it,rng,scaleo=1.0):
    kind,key,lvl=it
    sc=scaleo*(0.62 if lvl else 1.0)
    if key in SYN: im,top,adv=S_(key,rng,sc)
    else: im,top,adv=make_glyph(key,rng,sc)
    xh=S.xh*PT
    dy={0:0,-1:-0.45*xh,1:0.95*xh}[lvl]
    gap=xh*rng.uniform(0.10,0.30)
    if key in '.,;:!?)]}\'': gap*=0.5
    if key in "([{": gap*=0.5
    if key in ('<','>','=','≤','≥','≰','∈'): gap=xh*0.3
    lead=0
    if key in ('<','>','=','≤','≥','≰','∈','+','-','times','div','∴') : lead=xh*0.15
    return dict(kind='g',im=im,top=top+dy,adv=adv+gap,lead=lead,key=key)

def width(pcs): return sum(p['adv']+p.get('lead',0) for p in pcs)

def wrap(pcs,maxw):
    # split into words at 'sp'
    words=[];cur=[]
    for p in pcs:
        if p['kind']=='sp':
            if cur: words.append(cur); cur=[]
            words.append([p])
        else: cur.append(p)
    if cur: words.append(cur)
    lines=[];line=[];w=0
    for wd in words:
        ww=width(wd)
        if wd[0]['kind']=='sp':
            if line: line.append(wd[0]); w+=wd[0]['adv']
            continue
        if line and w+ww>maxw:
            while line and line[-1]['kind']=='sp': line.pop()
            lines.append(line); line=[];w=0
        line+=wd; w+=ww
    if line: lines.append(line)
    return lines

def blit(canvas,im,x,y):
    x=int(round(x));y=int(round(y)); a=np.array(im).astype(np.float32)/255
    h,w=a.shape; H,W=canvas.shape
    xs0=max(x,0);ys0=max(y,0);xs1=min(x+w,W);ys1=min(y+h,H)
    if xs1<=xs0 or ys1<=ys0: return
    sub=a[ys0-y:ys1-y,xs0-x:xs1-x]
    c=canvas[ys0:ys1,xs0:xs1]; canvas[ys0:ys1,xs0:xs1]=1-(1-c)*(1-sub)

def draw_line(canvas,pcs,x0_pt,base_pt,rng,center=False,maxw_pt=None):
    x=px(x0_pt); base=px(base_pt)
    if center: x=px(x0_pt)-width(pcs)/2
    slope=rng.normal(0,0.0028); xstart=x; ustart=None
    ph=rng.uniform(0,6.28); wamp=px(rng.uniform(0.3,0.7)); wlen=rng.uniform(250,450)
    word_dy=rng.normal(0,px(0.6))
    for p in pcs:
        k=p['kind']
        if k=='sp':
            x+=p['adv']*rng.uniform(0.85,1.3)
            word_dy=0.5*word_dy+rng.normal(0,px(0.75))   # each word sits a little up/down vs neighbour
            continue
        if k=='us': ustart=x; continue
        if k=='ue':
            yy=base+px(S.xh*0.55)+slope*(x-xstart)
            draw_underline(canvas,ustart,x,yy,rng); ustart=None; continue
        if k=='below': continue
        x+=p.get('lead',0)
        dy=slope*(x-xstart)+wamp*math.sin((x-xstart)/wlen*6.28+ph)+word_dy+rng.normal(0,px(0.42))
        blit(canvas,p['im'],x+rng.normal(0,px(0.15)),base+dy-p['top'])
        x+=p['adv']
    return

def draw_underline(canvas,x0,x1,y,rng):
    pen=PEN_SRC*sref()*0.8
    SSd=3; W=int(x1-x0)+20; H=int(pen*6)+10
    img=Image.new('L',(W*SSd,H*SSd),0); d=ImageDraw.Draw(img)
    pts=[((10+t*(W-20))*SSd,(H/2+math.sin(t*3.1+rng.uniform(0,1))*pen*0.6+t*pen*0.3)*SSd) for t in np.linspace(0,1,30)]
    d.line(pts,fill=255,width=int(pen*SSd),joint='curve')
    blit(canvas,img.resize((W,H),Image.LANCZOS),x0-10,y-H/2)

def make_line_pcs(text,rng): return build_pieces(parse(text),rng)

def sum_below_line(canvas,text,x_pt,base_pt,rng):
    """display line starting with ∑ and @{...} limits then rest"""
    pcs=make_line_pcs(text,rng)
    x=px(x_pt);base=px(base_pt);xs=x
    i=0
    while i<len(pcs):
        p=pcs[i]
        if p['kind']=='g' and p['key']=='∑' and i+1<len(pcs) and pcs[i+1]['kind']=='below':
            lim=pcs[i+1]['sub']; lw=sum(q['adv'] for q in lim); sw=p['im'].width
            tot=max(sw,lw)
            blit(canvas,p['im'],x+(tot-sw)/2,base-p['top'])
            lx=x+(tot-lw)/2
            for q in lim:
                blit(canvas,q['im'],lx,base+px(S.xh*1.55)-q['top']); lx+=q['adv']
            x+=tot+px(S.xh*0.25); i+=2; continue
        if p['kind']=='sp': x+=p['adv']
        elif p['kind']=='g':
            x+=p.get('lead',0); blit(canvas,p['im'],x,base-p['top']); x+=p['adv']
        i+=1
