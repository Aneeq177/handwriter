import numpy as np, pickle
from PIL import Image
from scipy import ndimage as ndi
a=np.array(Image.open('sample300.png').convert('L')).astype(float)
alpha=np.clip((245-a)/(245-60),0,1)
mask=alpha>0.25
S=3.0
bands={
 'U1':(25,88,list('ABCDEFGHIJ')),
 'L1':(88,150,list('abcdefghij')),
 'U2':(185,248,list('KLMNOPQRST')),
 'L2':(248,320,list('klmnopqrst')),
 'U3':(335,412,list('UVWXYZ')),
 'L3':(412,480,list('uvwxyz')),
 'D':(540,640,list('0123456789')),
 'P':(765,845,['.','?',',',';','!','(',')','[',']','{','}',':','+','-','times','div']),
}
G={}
for name,(y0,y1,exp) in bands.items():
    Y0,Y1=int(y0*S),int(y1*S)
    m=mask[Y0:Y1]
    lab,n=ndi.label(ndi.binary_dilation(m,iterations=2),structure=np.ones((3,3)))
    objs=ndi.find_objects(lab)
    comps=[]
    for i,o in enumerate(objs):
        h=o[0].stop-o[0].start
        if name=='L3' and h<40: continue   # stray pen dots
        comps.append((o[1].start,o[1].stop,i+1))
    comps.sort()
    groups=[]
    for s,e,i in comps:
        if groups and s<=groups[-1][1]+4:
            groups[-1][1]=max(groups[-1][1],e); groups[-1][2].append(i)
        else: groups.append([s,e,[i]])
    assert len(groups)==len(exp),(name,len(groups))
    for k,g in enumerate(groups):
        x0,x1=g[0],g[1]
        keep=np.isin(lab[:,x0:x1],g[2])
        if exp[k]=='-':   # drop speck above the dash
            l2,n2=ndi.label(keep); sizes=ndi.sum(keep,l2,range(1,n2+1)); keep=(l2==1+int(np.argmax(sizes)))
        sub=alpha[Y0:Y1,x0:x1]*ndi.binary_dilation(keep,iterations=3)
        ys=np.where(sub.max(1)>0.05)[0]
        yy0,yy1=ys.min(),ys.max()+1
        G[exp[k]]=dict(a=sub[yy0:yy1].copy(),y0=Y0+yy0,y1=Y0+yy1,band=name)
# band baselines
nodesc={'U1':'ABCDEFGHI','L1':'abcdehi','U2':'KLMNOPRST','L2':'klmnorst','U3':'UVWXYZ','L3':'uvwxz','D':'01234568'}
base={}
for b,keys in nodesc.items():
    base[b]=float(np.median([G[k]['y1'] for k in keys]))
for k,v in G.items():
    v['base']=base.get(v['band'],v['y1'])
# x-height reference (source px): median height of x-height letters
xh_src=float(np.median([G[k]['y1']-G[k]['y0'] for k in 'acemnorsuvwxz']))
# pen width (source px)
pl=G['+']['a']>0.5
dt=ndi.distance_transform_edt(np.pad(pl,5))
sk=dt[dt>0]
pen_src=float(2*np.percentile(sk,85))
print('xh_src',xh_src,'pen_src',pen_src,'ratio',pen_src/xh_src)
print({b:round(v) for b,v in base.items()})
for k in 'gjpqy':
    v=G[k];print(k,'up',v['base']-v['y0'],'down',v['y1']-v['base'])
pickle.dump(dict(G=G,xh_src=xh_src,pen_src=pen_src),open('lib.pkl','wb'))
