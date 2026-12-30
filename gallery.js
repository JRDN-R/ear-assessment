'use strict';

// The IDs are deliberately independent of the file names on the camera.
const media = [
  'p01','p02','p03','p08','p07','p06','p05','p04','v1',
  'p11','p10','p09','p12','v2','p13','p14','p15','p16','p17','p18'
].map(id => ({
  id,
  ear: ['p01','p02','p03','p13','p14'].includes(id) ? 'Left' : 'Right',
  video: id.startsWith('v'),
  duration: id === 'v1' ? 65.283 : id === 'v2' ? 33.383 : 0,
  thumb: 'thumbs/' + id + '.webp',
  src: 'media/' + id + (id.startsWith('v') ? '.mp4' : '.webp')
}));

const $ = selector => document.querySelector(selector);
const grid = $('#grid'), viewer = $('#viewer'), strip = $('#strip');
const stage = $('#stage'), track = $('#track'), zoomBtn = $('#zoom');
const playback = $('.playback'), seek = $('#seek'), toggle = $('#toggle');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s) % 60).padStart(2, '0');
const label = m => m.ear+' ear, '+ (m.video ? 'video, '+clock(Math.round(m.duration)) : 'photo');
let collection = media, current = 0, video, frame, origin, scrollTop, slideAnimation;
let scale = 1, tx = 0, ty = 0, resumeAfterSeek = false;
let tap, gesture, hideTimer;
const fingers = new Map();

function icon(button,name) {
  button.querySelector('use').setAttribute('href','#'+name);
}

function thumbnail(m,i,mini = false) {
  const b = document.createElement('button');
  b.className = (mini ? 'mini' : 'tile') + (m.video ? ' clip' : '');
  b.setAttribute('aria-label',label(m)+', '+(i+1)+' of '+collection.length);
  const photo = new Image();
  photo.alt = '';
  photo.src = m.thumb;
  photo.draggable = false;
  if (!mini && i >= 12) photo.loading = 'lazy';
  b.append(photo);
  if (m.video) {
    b.insertAdjacentHTML('beforeend','<i aria-hidden="true"><svg><use href="#play"/></svg></i>');
    if (!mini) {
      const d = document.createElement('time');
      d.textContent = clock(Math.round(m.duration));
      b.append(d);
    }
  }
  b.onclick = () => mini ? moveTo(i) : openViewer(i,b);
  return b;
}

function filter(ear) {
  collection = media.filter(m => ear === 'All' || m.ear === ear);
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-pressed',String(b.dataset.ear===ear)));
  const videos = collection.filter(m => m.video).length;
  $('#summary').textContent = [(collection.length-videos)+' photos',videos ? videos+' videos' : ''].filter(Boolean).join('  ·  ');
  grid.replaceChildren(...collection.map((m,i)=>thumbnail(m,i)));
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => filter(b.dataset.ear));
filter('All');

function openViewer(index,button) {
  origin = button;
  scrollTop = window.scrollY;
  if('scrollRestoration' in history) history.scrollRestoration='manual';
  history.pushState({gallery:true},'',location.href);
  Object.assign(document.body.style,{position:'fixed',top:-scrollTop+'px',width:'100%'});
  viewer.showModal();
  viewer.classList.add('opening');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(()=> viewer.classList.remove('opening'),260);
  strip.replaceChildren(...collection.map((m,i)=>thumbnail(m,i,true)));
  current = index;
  renderViewer(true);
}

function closeViewer(fromHistory = false) {
  if(!viewer.open) return;
  stopVideo();
  slideAnimation?.cancel();
  fingers.clear();
  tap = gesture = null;
  track.replaceChildren();
  track.style.transform = '';
  strip.replaceChildren();
  viewer.close();
  Object.assign(document.body.style,{position:'',top:'',width:''});
  window.scrollTo(0,scrollTop);
  origin?.focus({preventScroll:true});
  if(!fromHistory && history.state?.gallery) history.back();
}
$('#close').onclick = () => closeViewer();
viewer.oncancel = e => { e.preventDefault(); closeViewer(); };
window.addEventListener('popstate', () => { if(viewer.open) closeViewer(true); });

function stopVideo() {
  if(video) {
    const old = video;
    video = null;
    old.pause();
    old.removeAttribute('src');
    old.load();
  }
  resumeAfterSeek = false;
  playback.hidden = true;
}

function updatePlay() {
  const playing = video && !video.paused;
  icon(toggle,playing?'pause':'play');
  toggle.setAttribute('aria-label',playing?'Pause':'Play');
}
function startVideo() {
  const v = video;
  if(!v) return;
  v.play()?.catch(()=>{ if(v===video) updatePlay(); });
}
function toggleVideo() {
  if(!video) return;
  if(video.paused) startVideo(); else video.pause();
}
function setUpVideo(m) {
  const v = document.createElement('video');
  video = v;
  v.playsInline = v.defaultMuted = v.muted = v.autoplay = true;
  v.setAttribute('playsinline','');
  v.setAttribute('muted','');
  v.setAttribute('aria-label',label(m));
  v.poster = m.thumb;
  v.src = m.src;
  playback.hidden = false;
  $('#elapsed').textContent = '0:00';
  $('#total').textContent = clock(Math.round(m.duration));
  seek.max = m.duration;
  seek.value = 0;
  seek.setAttribute('aria-valuetext','0:00');
  v.onplay = v.onpause = v.onended = updatePlay;
  v.onloadedmetadata = () => {
    if(video!==v || !Number.isFinite(v.duration)) return;
    seek.max = v.duration;
    $('#total').textContent = clock(Math.round(v.duration));
  };
  v.ontimeupdate = () => {
    if(video!==v) return;
    const t = clock(v.ended ? Math.round(v.duration) : v.currentTime);
    $('#elapsed').textContent = t;
    seek.setAttribute('aria-valuetext',t);
    if(!resumeAfterSeek) seek.value = v.currentTime;
  };
  v.onerror = () => { if(video===v) showError(m); };
  frame.append(v);
  startVideo();
  updatePlay();
}
toggle.onclick = toggleVideo;
seek.onpointerdown = () => { resumeAfterSeek=!!video && !video.paused; video?.pause(); };
seek.oninput = () => { if(video) video.currentTime = Number(seek.value); };
seek.onchange = seek.onpointerup = seek.onpointercancel = () => {
  if(resumeAfterSeek) startVideo();
  resumeAfterSeek=false;
};
function showError(m) {
  if(!viewer.open || collection[current]!==m) return;
  const link = document.createElement('a');
  link.href = m.src;
  link.textContent = 'Open original '+(m.video?'video':'image');
  link.style.color='white';
  $('.error').replaceChildren(link);
  $('.error').hidden = false;
}

function centerStrip(instant) {
  const active = strip.children[current];
  if(!active) return;
  const left = strip.scrollLeft + active.getBoundingClientRect().left + active.offsetWidth/2 - strip.getBoundingClientRect().left - strip.clientWidth/2;
  strip.scrollTo({left,behavior:instant || reduceMotion.matches ? 'instant' : 'smooth'});
}

function renderViewer(instant) {
  const m = collection[current];
  $('#ear').textContent = m.ear+' ear';
  $('#count').textContent = (current+1)+' of '+collection.length;
  $('#prev').disabled = current===0;
  $('#next').disabled = current===collection.length-1;
  $('.error').hidden = true;
  const slides = [];
  for(let d=-1; d<=1; ++d) {
    const item = collection[current+d];
    if(!item) continue;
    const slide=document.createElement('div');
    slide.className='slide';
    slide.style.transform='translateX('+d*100+'%)';
    if(d) slide.setAttribute('aria-hidden','true');
    const box=document.createElement('div');
    box.className='media';
    box.style.backgroundImage='url("'+item.thumb+'")';
    if (!item.video && !d) {
      const photo=new Image();
      photo.alt=item.ear+' ear, otoscope photo';
      photo.draggable=false;
      photo.onerror=()=>showError(item);
      photo.src=item.src;
      box.append(photo);
    }
    if(!d) frame=box;
    slide.append(box);
    slides.push(slide);
  }
  track.replaceChildren(...slides);
  transformMedia(1,0,0);
  if(m.video) setUpVideo(m);
  for(const [i,b] of Array.from(strip.children).entries()) {
    if(i===current) b.setAttribute('aria-current','true');
    else b.removeAttribute('aria-current');
  }
  centerStrip(instant);
}

function moveTo(index,drag = 0) {
  if(!viewer.open) return;
  const old=current;
  current=clamp(index,0,collection.length-1);
  slideAnimation?.cancel();
  tap=null;
  track.style.transform='';
  if(old!==current) {
    stopVideo();
    renderViewer(false);
  }
  const dx=drag+Math.sign(current-old)*stage.clientWidth;
  if(dx && !reduceMotion.matches) {
    slideAnimation=track.animate([{transform:'translateX('+dx+'px)'},{transform:'translateX(0)'}],
      {duration:230,easing:'cubic-bezier(.22,.72,.19,1)'});
  }
}
$('#prev').onclick=()=>moveTo(current-1);
$('#next').onclick=()=>moveTo(current+1);

function transformMedia(s,x,y,animate=false) {
  scale=clamp(s,1,6);
  const side = Math.min(stage.clientWidth,stage.clientHeight)*scale;
  const mx=Math.max(0,(side-stage.clientWidth)/2), my=Math.max(0,(side-stage.clientHeight)/2);
  tx=clamp(x,-mx,mx);
  ty=clamp(y,-my,my);
  frame.style.transition=animate&&!reduceMotion.matches?'transform .21s ease-out':'none';
  frame.style.transform='translate3d('+tx+'px,'+ty+'px,0) scale('+scale+')';
  icon(zoomBtn,scale>1?'minus':'plus');
  zoomBtn.setAttribute('aria-label',scale>1?'Reset zoom':'Zoom in');
  stage.style.cursor=scale>1?'grab':collection[current].video?'pointer':'zoom-in';
}
function toggleZoom(x=stage.clientWidth/2,y=stage.clientHeight/2) {
  if(scale>1) transformMedia(1,0,0,true);
  else transformMedia(2.5,(stage.clientWidth/2-x)*1.5,(stage.clientHeight/2-y)*1.5,true);
}
zoomBtn.onclick=()=>toggleZoom();

// A single finger changes slides at 1x or pans when zoomed.
// Two fingers keep the point under their midpoint in the same place.
function pinchMeasurement() {
  const [a,b]=fingers.values();
  return {x:(a.x+b.x-stage.clientWidth)/2,y:(a.y+b.y-stage.clientHeight)/2,
    dist:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
}
function anchorFinger(blockTap=false) {
  const [a]=fingers.values();
  gesture={...a,time:performance.now(),tx,ty,blockTap,drag:0,mode:scale>1?'pan':''};
}
stage.onpointerdown=e=>{
  if(e.button!==0 || e.target.closest('.error') || fingers.size>=2) return;
  stage.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(fingers.size===1) anchorFinger();
  else {
    track.style.transform='';
    gesture={...pinchMeasurement(),tx,ty,scale,mode:'pinch'};
    tap=null;
  }
};
stage.onpointermove=e=>{
  if(!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  const g=gesture;
  if(g.mode==='pinch'){
    const p=pinchMeasurement();
    const s=clamp(g.scale*p.dist/g.dist,1,6);
    transformMedia(s,p.x-(g.x-g.tx)*s/g.scale,p.y-(g.y-g.ty)*s/g.scale);
    return;
  }
  const x=e.clientX-g.x, y=e.clientY-g.y;
  if(g.mode==='pan'){
    transformMedia(scale,g.tx+x,g.ty+y);
    return;
  }
  if(!g.mode && Math.hypot(x,y)>7) {
    g.mode=Math.abs(x)>Math.abs(y)?'slide':'vertical';
    slideAnimation?.cancel();
  }
  if(g.mode==='slide') {
    const end=(current===0&&x>0)||(current===collection.length-1&&x<0);
    g.drag=x*(end ? 0.2 : 1);
    track.style.transform='translateX('+g.drag+'px)';
  }
};
function release(e,cancelled=false){
  if(!fingers.delete(e.pointerId)) return;
  if(fingers.size){anchorFinger(true);return;}
  const g=gesture;
  gesture=null;
  const now=performance.now(), dx=e.clientX-g.x, dy=e.clientY-g.y;
  if(cancelled) {moveTo(current,g.drag||0);return;}
  if(g.mode==='slide') {
    const advance=Math.abs(dx)>Math.min(stage.clientWidth*.19,100) ||
      (Math.abs(dx)>26 && Math.abs(dx)/Math.max(now-g.time,1)>.38);
    moveTo(advance?current-Math.sign(dx):current,g.drag);
  } else if(g.mode==='vertical' && dy>100 && Math.abs(dx)<dy*.6) {
    closeViewer();
  } else if(!g.blockTap && Math.hypot(dx,dy)<8 && now-g.time<450) {
    if(video && scale===1) toggleVideo();
    else if((tap && now-tap.time<340 && Math.hypot(tap.x-g.x,tap.y-g.y)<38) || e.pointerType==='mouse') {
      toggleZoom(g.x,g.y);
      tap=null;
    } else tap={time:now,x:g.x,y:g.y};
  }
}
stage.onpointerup=e=>release(e);
stage.onpointercancel=e=>release(e,true);
stage.onlostpointercapture=e=>release(e,true);
viewer.addEventListener('keydown',e=>{
  if(e.target===seek && ['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
  if(e.altKey||e.ctrlKey||e.metaKey) return;
  switch(e.key){
    case 'ArrowLeft':moveTo(current-1);break;
    case 'ArrowRight':moveTo(current+1);break;
    case 'Home':moveTo(0);break;
    case 'End':moveTo(collection.length-1);break;
    case '+':case '=':case '-':case '0':toggleZoom();break;
    case 'k':if(video)toggleVideo();break;
    default:return;
  }
  e.preventDefault();
});
document.addEventListener('visibilitychange',()=>{ if(document.hidden) video?.pause(); });
window.addEventListener('resize',()=>{
  if(viewer.open) {
    transformMedia(scale,tx,ty);
    centerStrip(true);
  }
});
