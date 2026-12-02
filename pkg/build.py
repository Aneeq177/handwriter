import sys; sys.path.insert(0,'.')
import numpy as np
import hw
from PIL import Image
hw.S.xh=6.6
PAGE_W,PAGE_H=612,792
L,RGT=72,540
# block types: ('p',text,gap_before,x,width) paragraph ; ('eq',text,gap,x) single display line ; ('sum',text,gap,x)
PAGES={
1:dict(start=205,pitch=21,blocks=[
 ('p','\\UProof:\\E',0),
 ('p','Base case: n = 1 With a single vertex, the number of edges must be 0, which equals 1 - 1.',0),
 ('p','This proves the base case.',0),
 ('p','Inductive Step: Inductive Hypothesis (I.H )Assume that a tree of k vertices has k - 1 edges for k ≥ 1.',0),
 ('p','We need to show that that a tree k + 1 vertices has (k + 1) - 1 edges for k ≥ 1.',0),
 ('p','Let T be a tree with n + 1 vertices.',8),
 ('p',"Since, every tree has a leaf, let v be a leaf of T.",8),
 ('p',"If we remove vertex v from T and the edge incident with v, then we obtain a tree with n vertices. Let this graph be T'. T' must be a connected since the vertex we removed was connected by a single edge. Also T' will not contain any circuits since T contained no circuits before removing v. Therefore T' is a tree.",8),
 ('p',"By the I.H. T' has k - 1 edges.",8),
 ('p',"Therefore, T has k - 1 + 1 = (k + 1) - 1 edges.",8),
 ('p','This proves the inductive step.',0),
 ('p','By Principles of Mathematical Induction, a tree with n vertices has n - 1 edges.',0),
]),
2:dict(start=222,pitch=17.5,blocks=[
 ('p','\\UProblem 2:\\E',0),
 ('p','v = 6 and deg(v) = 4.',0),
 ('p','By the handshaking theorem,',3),
 ('sum','∑@{v ∈ V} deg(v) = 2e',6,215),
 ('eq','< given >',0,238),
 ('eq','∴ 6 × 4 = 2e',0,205),
 ('eq','< algebra >',0,238),
 ('eq','∴ e = 12',0,205),
 ('p',"By Euler's Formula, we have",4),
 ('eq','r = e - v + 2',3,235),
 ('eq','< given >',0,238),
 ('eq','= 12 - 6 + 2',0,235),
 ('eq','< arithmetic >',0,228),
 ('eq','= 8',0,235),
 ('p','Therefore, the graph splits the plane into 8 regions.',3),
 ('p','\\UProblem 3:\\E',6),
 ('p','Let G be a connected planar simple graph with e edges and v vertices with v ≥ 3 and no circuits of length three. Let G have r spaces. Since each edge contributes to the degree of exactly two regions (either two different regions, or the same region).',0),
 ('p','Therefore, we have ∑_r deg(r) = 2e.',3),
 ('p','Since G has v vertices with v ≥ 3 and no circuits of length three, the degree of each region is at least 4.',3),
 ('p','Therefore, we have ∑_r deg(r) ≥ 4r.',3),
 ('p','Therefore, 2e ≥ 4r.',3),
 ('p',"By Euler's formula, 2e ≥ 4(e - v + 2). Therefore, e ≤ 2v - 4.",3),
]),
3:dict(start=272,pitch=21,blocks=[
 ('p','\\UProblem 4:\\E',0),
 ('p','Since K_{3,3} is a bipartite graph, it does not contain a circuit of length three. Using the result of problem 3, if a planar connected graphs has e edges, and v vertices, v ≥ 3, and no circuits of length 3, then e ≤ 2v - 4.',0),
 ('p','For K_{3,3}, e = 9, and v = 6. Therefore we have 9 ≰ 2 · 6 - 4. Therefore, K_{3,3} is not planar.',6),
 ('p','\\UProblem 5:\\E',22),
 ('p','Let graph G = (V, E) have chromatic number χ(G). Suppose, by deleting some vertex v ∈ V the chromatic number of G decreases by 2, i.e. χ(G - v) = χ(G) - 2.',0),
 ('p','Consider a valid coloring of G - v. Since, the chromatic number of G - v is χ(G) - 2.',8),
 ('p','Now to color G, we can use the coloring of G - v, and find a valid coloring for v. We used χ(G) - 2 colors to color G - v, so we need at most one extra color for v. Therefore, we can color G with χ(G) - 1 colors. Therefore, χ(G) ≤ χ(G) - 1, which is a contradiction. Therefore, deleting a vertex from a graph decreases the chromatic number by at most 1.',8),
]),
4:dict(start=252,pitch=21,blocks=[
 ('p','\\UProof:\\E',0),
 ('p','Base case: n ≤ 6.',0),
 ('p','Any planar graph with six or less vertices can be colored using six or fewer colors.',0),
 ('p','This proves the base case.',8),
 ('p','Inductive Step: Inductive Hypothesis (I.H) Assume that planar graph with k vertices can be colored using six or fewer colors.',8),
 ('p','We need to show that a planar graph G with k + 1 vertices can be colored using six or fewer colors.',8),
 ('p','By the result given above, G has a vertex with degree at most 5. Let this vertex be v.',8),
 ('p',"Remove v and the edges incident with it from G. Let this new graph be G'. G' has k vertices. By the I.H. we can color G' with six or less colors.",8),
 ('p','Now to color G we need to assign a color to v. Since v has 5 or fewer neighbors, we can assign v a color not used by any of its five or fewer neighbors.',8),
 ('p','This proves the inductive step.',8),
 ('p','By induction, every planar graph G can be colored using six or few colors.',8),
]),
5:dict(start=212,pitch=21,blocks=[
 ('p','From the give note, we know that the chromatic number of K_n is n. Without loss of generality, we can let the removed edge be {v_1, v_2}. So v_1 and v_2 is no longer adjacent which means that we can use same color to color v_1 and v_2. Thus the chromatic number is reduced by 1 which is n - 1.',0),
]),
}
def render(pn,spec,seed):
    rng=np.random.default_rng(seed)
    cv=np.zeros((int(hw.px(PAGE_H)),int(hw.px(PAGE_W))),np.float32)
    y=spec['start']; pitch=spec['pitch']; first=True
    for b in spec['blocks']:
        kind,text,gap=b[0],b[1],b[2]
        y+=gap if not first else 0; first=False
        if kind=='p':
            pcs=hw.make_line_pcs(text,rng)
            for ln in hw.wrap(pcs,hw.px(RGT-L)):
                x=L+rng.uniform(-0.8,0.8)
                hw.draw_line(cv,ln,x,y,rng); y+=pitch
        elif kind=='eq':
            pcs=hw.make_line_pcs(text,rng); hw.draw_line(cv,pcs,b[3],y,rng); y+=pitch-1
        elif kind=='sum':
            y+=10
            hw.sum_below_line(cv,text,b[3],y,rng); y+=pitch+12
    print('page',pn,'last baseline',round(y-pitch,1))
    return cv
if __name__=='__main__':
    from pypdf import PdfReader,PdfWriter
    from reportlab.pdfgen import canvas
    from reportlab.lib.utils import ImageReader
    import io
    rd=PdfReader(sys.argv[1] if len(sys.argv)>1 else 'blank.pdf'); wr=PdfWriter()
    for i,page in enumerate(rd.pages,1):
        cv=render(i,PAGES[i],200+i)
        rgba=np.zeros(cv.shape+(4,),np.uint8); rgba[...,0]=15;rgba[...,1]=15;rgba[...,2]=25
        rgba[...,3]=(np.clip(cv,0,1)*255).astype(np.uint8)
        im=Image.fromarray(rgba,'RGBA'); im.save(f'ov{i}.png')
        buf=io.BytesIO(); c=canvas.Canvas(buf,pagesize=(PAGE_W,PAGE_H))
        c.drawImage(ImageReader(im),0,0,PAGE_W,PAGE_H,mask='auto'); c.save(); buf.seek(0)
        page.merge_page(PdfReader(buf).pages[0]); wr.add_page(page)
    wr.write('output.pdf'); print('done')
