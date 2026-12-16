(() => {
  'use strict';
  const canvas = document.querySelector('#wave');
  const ctx = canvas.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const bar = document.querySelector('#bar');
  const root = document.documentElement;
  let frame;
  // The two edges of each sheet are independent cubic splines. Interpolating
  // their control points produces the folds and dense caustics at crossings.
  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const scale = Math.min(2.5, devicePixelRatio);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const dark = root.dataset.theme === 'dark';
    const small = w <= 640;
    const span = Math.max(1020,Math.min(1880, w * 1.04));
    const compact = Math.min(1,Math.max(0,(950-w)/310));
    const size = small ? w*1.23 : span;
    const ox = small ? w-size*.865 : (w-size)/2;
    const oy = small ? h*(w<370?.286:.245) : 9+compact*49;
    const height = small ? h*.71 : h*(.94-.13*compact);
    ctx.setTransform(size*scale/1000,0,0,height*scale/500,ox*scale,oy*scale);
    const ink = [1,2,3,4,5].map(i=>root.style.getPropertyValue('--wave-'+i));
    const lines = (a,b,palette,opacity,n,width) => {
      const grad = ctx.createLinearGradient(285,0,1000,0);
      palette.forEach(([stop,c])=>grad.addColorStop(stop,c));
      ctx.strokeStyle=grad;
      ctx.lineWidth=width;
      for(let i=0;i<=n;i++){
        const t=i/n;
        const p=a.map((x,k)=>x*(1-t)+b[k]*t);
        ctx.globalAlpha=opacity*(.65+.35*Math.cos(t*6.28));
        ctx.beginPath();
        ctx.moveTo(p[0],p[1]);
        for(let k=2;k<p.length;k+=6) ctx.bezierCurveTo(...p.slice(k,k+6));
        ctx.stroke();
      }
    };
    const shine = [[0,'#ffffff00'],[.4,'#edffff'],[.8,'#f6ffff'],[1,'#e6faff']];
    const blue = [[0,ink[0]+'00'],[.28,ink[0]],[.55,ink[2]],[.8,ink[3]],[1,ink[4]]];
    const green = [[0,ink[0]+'00'],[.27,ink[0]],[.46,ink[1]],[.66,ink[2]],[1,ink[3]]];
    const back = [-100,353,285,514,440,359,577,300,719,238,765,75,963,201,1074,270,1150,303,1200,315];
    const rear = [-100,405,218,386,389,499,613,330,738,236,843,455,993,253,1062,160,1139,134,1200,140];
    const top = [-100,317,226,478,399,437,560,260,708,98,709,47,861,215,1000,369,1110,321,1200,287];
    const low = [-100,403,313,321,420,290,568,312,739,337,698,449,941,238,1022,168,1110,139,1200,207];
    const front = [-100,433,239,208,395,414,563,387,728,360,820,152,972,178,1089,198,1137,270,1200,267];
    const edge = [-100,375,243,505,380,288,576,325,783,364,876,339,982,248,1056,184,1144,205,1200,234];
    const silk = (a,b,c,opacity) => {
      const wash=ctx.createLinearGradient(430,360,890,180);
      wash.addColorStop(0,c+'00');
      wash.addColorStop(.52,c);
      wash.addColorStop(.81,ink[3]);
      wash.addColorStop(1,ink[4]+'33');
      ctx.globalAlpha=opacity;
      ctx.fillStyle=wash;
      ctx.beginPath();
      ctx.moveTo(a[0],a[1]);
      for(let k=2;k<a.length;k+=6) ctx.bezierCurveTo(...a.slice(k,k+6));
      ctx.lineTo(...b.slice(-2));
      for(let k=b.length-4;k>0;k-=6) ctx.bezierCurveTo(b[k],b[k+1],b[k-2],b[k-1],b[k-4],b[k-3]);
      ctx.fill();
    };
    silk(back,rear,ink[2],.13);
    lines(back,rear,blue,dark?.16:.21,69,1);
    lines(back,rear,shine,dark?.13:.38,31,.8);
    silk(top,low,ink[1],dark?.22:.32);
    lines(top,low,green,dark?.49:.61,100,1.2);
    lines(top,low,shine,dark?.28:.55,49,.68);
    lines(top,top,shine,dark?.48:.8,1,1.7);
    silk(front,edge,ink[2],.23);
    lines(front,edge,blue,dark?.29:.38,60,1.1);
    lines(front,edge,shine,dark?.3:.54,29,.8);
    lines(front,front,shine,.73,1,1.5);
  }
  function scroll() {
    frame=0;
    bar.classList.toggle('scrolled',scrollY>12);
    canvas.style.transform=reduced.matches?'':`translateY(${Math.min(scrollY,540)*.17}px)`;
  }
  new ResizeObserver(draw).observe(canvas);
  addEventListener('rehab:palette',draw);
  addEventListener('scroll',()=>{if(!frame)frame=requestAnimationFrame(scroll)},{passive:true});
  reduced.addEventListener('change',scroll);
  scroll();
})();
